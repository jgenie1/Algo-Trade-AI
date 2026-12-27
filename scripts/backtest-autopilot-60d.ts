/**
 * Empirical 60-day Walk-Forward Backtest for the 24/7 Server Autopilot Engine.
 * Fetches REAL historical candles from Binance (data-api.binance.vision) / Yahoo Finance.
 * Zero mock data. Strictly no look-ahead bias.
 * Aligned with the hardened serverAutopilotEngine rules:
 * - Min conviction >= 0.72
 * - Strict risk-budget cap (1% risk per trade, max 60% notional, max 20% margin)
 * - Conservative intra-bar SL/TP check (SL first when both touched on same candle)
 *
 * Run via:
 *   npm run backtest:60d
 *   npx tsx scripts/backtest-autopilot-60d.ts --all
 */

import { getStrategyLearningProfile, type TradeTelemetryEvent } from '../src/services/aiClosedLoopLearningService';
import { evaluatePositionStops, type ServerPosition } from '../src/services/serverAutopilotEngine';
import { fetchServerMarketCandles, type ServerCandle } from '../src/services/serverMarketData';
import { calculateVolatilityPositionSize, evaluateStrategySignal } from '../src/services/strategyEngine';

const WATCHLIST = ['BTC', 'ETH', 'SOL', 'EURUSD', 'USDJPY', 'XAUUSD'];
const CRYPTO_SET = new Set(['BTC', 'ETH', 'SOL', 'BNB', 'XRP', 'ADA', 'DOGE', 'LINK', 'AVAX']);
const STARTING_EQUITY = 10000;
const RISK_PCT = 1.0;
const MIN_CONVICTION = 0.72;
const ROUNDTRIP_FEE_PCT = 0.0005;

function computeEma(values: number[], period: number): number {
  if (values.length === 0) return 0;
  const k = 2 / (period + 1);
  let ema = values[0];
  for (let i = 1; i < values.length; i++) {
    ema = values[i] * k + ema * (1 - k);
  }
  return ema;
}

interface PairBacktestResult {
  pair: string;
  source: string;
  candles15m: number;
  trades: number;
  wins: number;
  losses: number;
  winRatePct: number;
  grossProfit: number;
  grossLoss: number;
  profitFactor: number;
  netPnlUsd: number;
  maxDrawdownPct: number;
  verdict: 'RENTABLE' | 'NEUTRE' | 'À DÉSACTIVER';
}

async function loadPairData(pair: string) {
  const isCrypto = CRYPTO_SET.has(pair);
  const [c15Res, c60Res] = await Promise.all([
    fetchServerMarketCandles({ pair, timeframe: '15', limit: 1000, range: isCrypto ? undefined : '60d' }),
    fetchServerMarketCandles({ pair, timeframe: '60', limit: 1000, range: isCrypto ? undefined : '60d' }),
  ]);
  if (!c15Res || c15Res.candles.length < 120) return null;
  return { c15Res, c60Res };
}

function backtestPair(
  pair: string,
  strategy: string,
  c15Res: { source: string; candles: ServerCandle[] },
  c60Res: { candles: ServerCandle[] } | null
): PairBacktestResult {
  const isCrypto = CRYPTO_SET.has(pair);
  const bars15: ServerCandle[] = c15Res.candles;
  const bars60: ServerCandle[] = c60Res?.candles || [];

  let equity = STARTING_EQUITY;
  let peakEquity = STARTING_EQUITY;
  let maxDrawdownPct = 0;
  let openPos: ServerPosition | null = null;
  let wins = 0;
  let losses = 0;
  let grossProfit = 0;
  let grossLoss = 0;
  const telemetry: TradeTelemetryEvent[] = [];

  const leverage = isCrypto ? 3 : 10;

  for (let i = 80; i < bars15.length; i++) {
    const bar = bars15[i];
    const nowMs = bar.time * 1000;

    if (openPos) {
      const isBuy = openPos.side === 'BUY';
      const adversePx = isBuy ? bar.low : bar.high;
      const favorablePx = isBuy ? bar.high : bar.low;

      // Conservative worst-case: check existing stop BEFORE ratcheting
      const advCheck = evaluatePositionStops(openPos, adversePx);
      let closed = false;
      let exitPx = bar.close;
      let closeReason = '';

      if (advCheck.shouldClose) {
        closed = true;
        exitPx = openPos.stopLoss;
        closeReason = advCheck.closeReason || 'Stop Loss atteint';
      } else {
        const favCheck = evaluatePositionStops(openPos, favorablePx);
        openPos.stopLoss = favCheck.updatedStopLoss;
        openPos.breakevenMoved = favCheck.breakevenMoved;
        openPos.trailingActive = favCheck.trailingActive;
        if (favCheck.shouldClose) {
          closed = true;
          exitPx = openPos.takeProfit;
          closeReason = favCheck.closeReason || 'Take Profit atteint';
        }
      }

      if (closed) {
        const pctMove = ((exitPx - openPos.entryPrice) * (isBuy ? 1 : -1)) / openPos.entryPrice;
        const feePct = pair.includes('XAU') ? 0.0002 : isCrypto ? ROUNDTRIP_FEE_PCT : 0.00008;
        const grossPnl = openPos.marginUsd * pctMove * openPos.leverage;
        const feeUsd = openPos.marginUsd * openPos.leverage * feePct;
        const netPnl = grossPnl - feeUsd;
        const netPnlPct = (netPnl / openPos.marginUsd) * 100;

        equity += netPnl;
        peakEquity = Math.max(peakEquity, equity);
        const dd = peakEquity > 0 ? ((peakEquity - equity) / peakEquity) * 100 : 0;
        maxDrawdownPct = Math.max(maxDrawdownPct, dd);

        if (netPnl > 0) {
          wins++;
          grossProfit += netPnl;
        } else {
          losses++;
          grossLoss += Math.abs(netPnl);
        }

        const lowerReason = closeReason.toLowerCase();
        telemetry.unshift({
          id: `bt_${i}`,
          strategyName: strategy,
          symbol: pair,
          type:
            netPnl > 0
              ? 'WIN'
              : lowerReason.includes('stop') || lowerReason.includes('breakeven') || lowerReason.includes('trailing')
                ? 'STOP_LOSS_HIT'
                : 'LOSS',
          pnlUsd: netPnl,
          pnlPercentage: netPnlPct,
          timestamp: nowMs,
        });
        if (telemetry.length > 100) telemetry.pop();
        openPos = null;
      }
      continue;
    }

    const learningProfile = getStrategyLearningProfile(strategy, pair, telemetry, nowMs);
    if (learningProfile.isOnCooldown) continue;

    const window15 = bars15.slice(Math.max(0, i - 119), i + 1);
    const sig = evaluateStrategySignal(strategy, window15, pair, { learningProfile });
    if (sig.signal === 'NEUTRAL' || sig.conviction < MIN_CONVICTION) continue;

    if (bars60.length >= 25) {
      const h1Slice = bars60.filter((h) => h.time <= bar.time).slice(-60);
      if (h1Slice.length >= 25) {
        const h1Closes = h1Slice.map((h) => h.close);
        const h1Last = h1Closes[h1Closes.length - 1];
        const ema20 = computeEma(h1Closes, 20);
        const ema50 = computeEma(h1Closes, 50);
        if (sig.signal === 'BUY' && h1Last < ema50 && ema20 < ema50) continue;
        if (sig.signal === 'SELL' && h1Last > ema50 && ema20 > ema50) continue;
      }
    }

    const assetClass: 'CRYPTO' | 'FOREX' | 'COMMODITY' = pair.includes('XAU') ? 'COMMODITY' : isCrypto ? 'CRYPTO' : 'FOREX';
    const maxNotional = equity * 0.60;
    const maxMargin = equity * 0.20;
    const stopPct = sig.entryPrice > 0 ? Math.abs(sig.entryPrice - sig.stopLoss) / sig.entryPrice : 0.015;
    const riskBudgetUsd = equity * (RISK_PCT / 100) * learningProfile.sizeMultiplier;
    const unitSize = calculateVolatilityPositionSize({
      accountCapital: equity,
      riskPercentage: RISK_PCT / 100,
      entryPrice: sig.entryPrice,
      stopLossPrice: sig.stopLoss,
      assetClass,
      atr: sig.atr,
    });
    const baseNotional = assetClass === 'FOREX' ? unitSize * 100_000 : unitSize * sig.entryPrice;
    const riskCappedNotional = stopPct > 0 ? riskBudgetUsd / stopPct : maxNotional;
    const targetNotional = Math.min(maxNotional, Math.max(25, Math.min(baseNotional * learningProfile.sizeMultiplier, riskCappedNotional)));
    const marginUsd = Math.max(25, Math.min(maxMargin, Number((targetNotional / leverage).toFixed(2))));

    openPos = {
      id: `btpos_${i}`,
      pair,
      side: sig.signal,
      entryPrice: sig.entryPrice,
      currentPrice: sig.entryPrice,
      initialStopLoss: sig.stopLoss,
      stopLoss: sig.stopLoss,
      takeProfit: sig.takeProfit,
      atr: sig.atr || sig.entryPrice * 0.01,
      breakevenMoved: false,
      trailingActive: false,
      marginUsd,
      quantity: (marginUsd * leverage) / sig.entryPrice,
      leverage,
      venue: 'DEMO',
      strategy,
      reason: sig.reason || '',
      intelBias: 'NEUTRAL',
      openedAt: nowMs,
      unrealizedPnlUsd: 0,
      unrealizedPnlPct: 0,
    };
  }

  const trades = wins + losses;
  const winRatePct = trades > 0 ? (wins / trades) * 100 : 0;
  const profitFactor = grossLoss > 0 ? grossProfit / grossLoss : grossProfit > 0 ? 99.9 : 0;
  const netPnlUsd = equity - STARTING_EQUITY;

  let verdict: PairBacktestResult['verdict'] = 'NEUTRE';
  if (trades >= 3 && netPnlUsd > 0 && profitFactor >= 1.2) verdict = 'RENTABLE';
  else if (trades >= 3 && (netPnlUsd < 0 || profitFactor < 0.9)) verdict = 'À DÉSACTIVER';

  return {
    pair,
    source: c15Res.source,
    candles15m: bars15.length,
    trades,
    wins,
    losses,
    winRatePct: Number(winRatePct.toFixed(1)),
    grossProfit: Number(grossProfit.toFixed(2)),
    grossLoss: Number(grossLoss.toFixed(2)),
    profitFactor: Number(profitFactor.toFixed(2)),
    netPnlUsd: Number(netPnlUsd.toFixed(2)),
    maxDrawdownPct: Number(maxDrawdownPct.toFixed(2)),
    verdict,
  };
}

async function main() {
  const args = process.argv.slice(2);
  const runAll = args.includes('--all');
  const stratArg = args.find((a) => a.startsWith('--strategy='));
  const strategies = runAll
    ? ['EMA Cross', 'MACD Divergence', 'AI Autopilot (Machine à Cash)']
    : [stratArg ? stratArg.slice('--strategy='.length) : 'EMA Cross'];

  console.log('===============================================================================');
  console.log('📊 BACKTEST EMPIRIQUE RÉEL (15m + H1 + BE +1R + Trailing +1.5R + Risk Cap 1%)');
  console.log(`Capital/paire : $${STARTING_EQUITY} | Risque : ${RISK_PCT}% | Conv min : ${MIN_CONVICTION}`);
  console.log('===============================================================================\n');

  const cache = new Map<string, { c15Res: { source: string; candles: ServerCandle[] }; c60Res: { candles: ServerCandle[] } | null }>();
  for (const pair of WATCHLIST) {
    const loaded = await loadPairData(pair);
    if (loaded) cache.set(pair, loaded);
    else console.log(`⚠️  ${pair.padEnd(8)} : données historiques insuffisantes`);
  }

  for (const strategy of strategies) {
    console.log(`\n▶ STRATÉGIE : ${strategy}`);
    const results: PairBacktestResult[] = [];
    for (const pair of WATCHLIST) {
      const data = cache.get(pair);
      if (!data) continue;
      const res = backtestPair(pair, strategy, data.c15Res, data.c60Res);
      results.push(res);
      console.log(
        `${res.pair.padEnd(7)} | ${res.source.padEnd(7)} | ${String(res.candles15m).padStart(4)} bougies | ` +
          `${String(res.trades).padStart(3)} trades (${res.wins}W/${res.losses}L) | WR ${res.winRatePct.toFixed(1).padStart(5)}% | ` +
          `PF ${res.profitFactor.toFixed(2).padStart(5)} | PnL ${(res.netPnlUsd >= 0 ? '+' : '') + res.netPnlUsd.toFixed(2)}$ | ` +
          `DD ${res.maxDrawdownPct.toFixed(2)}% | ${res.verdict}`
      );
    }

    const totalTrades = results.reduce((s, r) => s + r.trades, 0);
    const totalWins = results.reduce((s, r) => s + r.wins, 0);
    const totalGrossProfit = results.reduce((s, r) => s + r.grossProfit, 0);
    const totalGrossLoss = results.reduce((s, r) => s + r.grossLoss, 0);
    const totalNet = results.reduce((s, r) => s + r.netPnlUsd, 0);
    const totalPf = totalGrossLoss > 0 ? totalGrossProfit / totalGrossLoss : 0;

    console.log('-------------------------------------------------------------------------------');
    console.log(
      `TOTAL   | ${totalTrades} trades (${totalWins}W/${totalTrades - totalWins}L) | ` +
        `WR ${totalTrades > 0 ? ((totalWins / totalTrades) * 100).toFixed(1) : '0.0'}% | ` +
        `PF ${totalPf.toFixed(2)} | PnL ${(totalNet >= 0 ? '+' : '') + totalNet.toFixed(2)}$`
    );
  }
}

main().catch((err) => {
  console.error('Backtest error:', err);
  process.exit(1);
});
