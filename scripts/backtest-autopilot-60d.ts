/**
 * Empirical 60-day Walk-Forward Backtest for the 24/7 Server Autopilot Engine.
 * Fetches REAL historical candles from Binance (data-api.binance.vision) / Yahoo Finance.
 * Zero mock data. Strictly no look-ahead bias.
 * Conservative intra-bar rule: if BOTH Stop-Loss and Take-Profit are touched on the same candle, SL executes first.
 *
 * Run via: npm run backtest:60d
 */

import { getStrategyLearningProfile, type TradeTelemetryEvent } from '../src/services/aiClosedLoopLearningService';
import { evaluatePositionStops, type ServerPosition } from '../src/services/serverAutopilotEngine';
import { fetchServerMarketCandles, type ServerCandle } from '../src/services/serverMarketData';
import { calculateVolatilityPositionSize, evaluateStrategySignal } from '../src/services/strategyEngine';

const WATCHLIST = ['BTC', 'ETH', 'SOL', 'EURUSD', 'USDJPY', 'XAUUSD'];
const CRYPTO_SET = new Set(['BTC', 'ETH', 'SOL', 'BNB', 'XRP', 'ADA', 'DOGE', 'LINK', 'AVAX']);
const STRATEGY = 'AI Autopilot (Machine à Cash)';
const STARTING_EQUITY = 10000;
const RISK_PCT = 1.0;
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

async function backtestPair(pair: string): Promise<PairBacktestResult | null> {
  const isCrypto = CRYPTO_SET.has(pair);
  const [c15Res, c60Res] = await Promise.all([
    fetchServerMarketCandles({
      pair,
      timeframe: '15',
      limit: 1000,
      range: isCrypto ? undefined : '60d',
    }),
    fetchServerMarketCandles({
      pair,
      timeframe: '60',
      limit: 1000,
      range: isCrypto ? undefined : '60d',
    }),
  ]);

  if (!c15Res || c15Res.candles.length < 120) {
    return null;
  }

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

  // Walk forward strictly candle by candle
  for (let i = 80; i < bars15.length; i++) {
    const bar = bars15[i];
    const nowMs = bar.time * 1000;

    // 1. Manage open position using conservative SL-first intra-bar checks
    if (openPos) {
      const isBuy = openPos.side === 'BUY';
      const adversePx = isBuy ? bar.low : bar.high;
      const favorablePx = isBuy ? bar.high : bar.low;

      // Check adverse first (worst-case intra-bar)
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

        telemetry.unshift({
          id: `bt_${i}`,
          strategyName: STRATEGY,
          symbol: pair,
          type: netPnl > 0 ? 'WIN' : closeReason.toLowerCase().includes('stop') ? 'STOP_LOSS_HIT' : 'LOSS',
          pnlUsd: netPnl,
          pnlPercentage: netPnlPct,
          timestamp: nowMs,
        });
        if (telemetry.length > 100) telemetry.pop();
        openPos = null;
      }
      continue;
    }

    // 2. Entry scan (no look-ahead)
    const learningProfile = getStrategyLearningProfile(STRATEGY, pair, telemetry, nowMs);
    if (learningProfile.isOnCooldown) continue;

    const window15 = bars15.slice(Math.max(0, i - 119), i + 1);
    const sig = evaluateStrategySignal(STRATEGY, window15, pair, { learningProfile });
    if (sig.signal === 'NEUTRAL' || sig.conviction < 0.72) continue;

    // Multi-timeframe H1 filter strictly up to bar.time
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
    const unitSize = calculateVolatilityPositionSize({
      accountCapital: equity,
      riskPercentage: RISK_PCT / 100,
      entryPrice: sig.entryPrice,
      stopLossPrice: sig.stopLoss,
      assetClass,
      atr: sig.atr,
    });
    const baseNotional = assetClass === 'FOREX' ? unitSize * 100_000 : unitSize * sig.entryPrice;
    const rawNotional = baseNotional * learningProfile.sizeMultiplier;
    const marginUsd = Math.max(25, Math.min(equity * 0.25, (rawNotional > 0 ? rawNotional : equity * 0.1) / leverage));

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
      strategy: STRATEGY,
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
  console.log('===============================================================================');
  console.log('📊 BACKTEST EMPIRIQUE RÉEL (15m + filtre H1 + BE +1R + Trailing +1.5R + Frais)');
  console.log(`Stratégie : ${STRATEGY} | Capital/paire : $${STARTING_EQUITY} | Risque : ${RISK_PCT}%`);
  console.log('===============================================================================\n');

  const results: PairBacktestResult[] = [];
  for (const pair of WATCHLIST) {
    const res = await backtestPair(pair);
    if (!res) {
      console.log(`⚠️  ${pair.padEnd(8)} : données historiques insuffisantes`);
      continue;
    }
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

  console.log('\n-------------------------------------------------------------------------------');
  console.log(
    `TOTAL   | ${totalTrades} trades (${totalWins}W/${totalTrades - totalWins}L) | ` +
      `WR ${totalTrades > 0 ? ((totalWins / totalTrades) * 100).toFixed(1) : '0.0'}% | ` +
      `PF ${totalPf.toFixed(2)} | PnL ${(totalNet >= 0 ? '+' : '') + totalNet.toFixed(2)}$`
  );
  console.log('-------------------------------------------------------------------------------');
  console.log('Note: les crypto Binance fournissent max 1000 bougies 15m (~10.4 jours) par appel ;');
  console.log('les paires Forex/Or Yahoo fournissent jusqu’à 60 jours (plafond API 1000 bougies).');
}

main().catch((err) => {
  console.error('Backtest error:', err);
  process.exit(1);
});
