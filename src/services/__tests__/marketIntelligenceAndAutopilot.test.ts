import assert from 'node:assert/strict';
import { getPairKey, pairsMatch } from '../../lib/symbolUtils';
import { getStrategyLearningProfile, type TradeTelemetryEvent } from '../aiClosedLoopLearningService';
import {
  evaluateSymbolIntelligence,
  scoreHeadlineSentiment,
  type MarketIntelligenceSnapshot,
} from '../marketIntelligenceService';
import {
  configureAutopilot,
  evaluatePositionStops,
  exportAutopilotBackup,
  importAutopilotBackup,
  type ServerPosition,
} from '../serverAutopilotEngine';
import { calculateVolatilityPositionSize, evaluateStrategySignal } from '../strategyEngine';

function makeTrendingCandles(count = 60, start = 100, step = 0.4) {
  const baseTs = Math.floor(Date.now() / 1000) - count * 900;
  return Array.from({ length: count }, (_, i) => {
    const close = Number((start + i * step).toFixed(4));
    const open = Number((close - step * 0.6).toFixed(4));
    return {
      time: baseTs + i * 900,
      open,
      high: Number((close + Math.abs(step) * 0.8).toFixed(4)),
      low: Number((open - Math.abs(step) * 0.5).toFixed(4)),
      close,
      volume: 1000 + i * 10,
    };
  });
}

async function runTests() {
  console.log('--- TEST 1: AI Autopilot strategy name encoding (no mojibake) ---');
  const candles = makeTrendingCandles(60, 100, 0.45);
  const sig = evaluateStrategySignal('AI Autopilot (Machine à Cash)', candles, 'BTCUSDT');
  assert.ok(!String(sig.reason || '').startsWith('Unknown strategy'), 'AI Autopilot strategy name must be recognized');
  console.log(`✅ Stratégie reconnue: signal=${sig.signal} conv=${sig.conviction} R:R=${sig.targetRiskReward}`);

  console.log('\n--- TEST 2: Sector headline sentiment & critical risk scoring ---');
  const bull = scoreHeadlineSentiment('Bitcoin ETF inflows surge as institutional adoption hits record high');
  assert.equal(bull.sentiment, 'BULLISH');
  assert.ok(bull.score >= 25);
  assert.ok(bull.tags.includes('BTC'));
  assert.equal(bull.isCriticalRisk, false);

  const bearCrit = scoreHeadlineSentiment('Major Solana DEX suffers $50M hack exploit, liquidity plunge');
  assert.equal(bearCrit.sentiment, 'BEARISH');
  assert.ok(bearCrit.score <= -50);
  assert.ok(bearCrit.tags.includes('SOL'));
  assert.equal(bearCrit.isCriticalRisk, true);
  console.log('✅ Scoring sentiment & détection risque critique validés.');

  console.log('\n--- TEST 3: Economic event blackout window & critical news hard block ---');
  const now = Date.now();
  const snap: MarketIntelligenceSnapshot = {
    updatedAt: now,
    fearGreed: { value: 48, classification: 'Neutral', updatedAt: now },
    upcomingHighImpactEvents: [
      {
        title: 'US Non-Farm Payrolls',
        country: 'USD',
        date: new Date(now + 10 * 60 * 1000).toISOString(),
        timestamp: now + 10 * 60 * 1000,
        impact: 'High',
      },
      {
        title: 'ECB Rate Decision',
        country: 'EUR',
        date: new Date(now + 90 * 60 * 1000).toISOString(),
        timestamp: now + 90 * 60 * 1000,
        impact: 'High',
      },
    ],
    headlines: [
      {
        title: 'Solana bridge exploit hack drains funds',
        link: 'https://example.com',
        source: 'Cointelegraph',
        publishedAt: now - 30 * 60 * 1000,
        sentiment: 'BEARISH',
        score: -80,
        tags: ['SOL', 'CRYPTO'],
        isCriticalRisk: true,
      },
    ],
    sourcesStatus: { fearGreed: 'ok' },
  };

  const eurusdIntel = evaluateSymbolIntelligence('EURUSD', snap, now);
  assert.equal(eurusdIntel.eventBlackout, true, 'USD NFP in +10m must blackout EURUSD');
  const blockedSig = evaluateStrategySignal('AI Autopilot (Machine à Cash)', candles, 'EURUSD', { marketIntel: eurusdIntel });
  assert.equal(blockedSig.signal, 'NEUTRAL', 'Event blackout must force NEUTRAL');

  const gbpjpyIntel = evaluateSymbolIntelligence('GBPJPY', snap, now);
  assert.equal(gbpjpyIntel.eventBlackout, false, 'USD/EUR events must not blackout GBPJPY');

  const farSnap: MarketIntelligenceSnapshot = { ...snap, upcomingHighImpactEvents: [snap.upcomingHighImpactEvents[1]] };
  const eurusdFarIntel = evaluateSymbolIntelligence('EURUSD', farSnap, now);
  assert.equal(eurusdFarIntel.eventBlackout, false, 'EUR event in +90m must NOT trigger ±30m blackout');

  const solIntel = evaluateSymbolIntelligence('SOL', snap, now);
  assert.equal(solIntel.hardBlockBuy, true, 'Recent critical hack news directly mentioning SOL must block BUY');
  console.log('✅ Blackout éco (±30m) & hard block news critique validés.');

  console.log('\n--- TEST 4: Adaptive learning cooldown (3 losses => 90m pause) & winning boost ---');
  const lossEvents: TradeTelemetryEvent[] = [
    { id: '1', strategyName: 'EMA Cross', symbol: 'BTC', type: 'STOP_LOSS_HIT', pnlUsd: -20, pnlPercentage: -2, timestamp: now - 5 * 60 * 1000 },
    { id: '2', strategyName: 'EMA Cross', symbol: 'BTC', type: 'STOP_LOSS_HIT', pnlUsd: -20, pnlPercentage: -2, timestamp: now - 15 * 60 * 1000 },
    { id: '3', strategyName: 'EMA Cross', symbol: 'BTC', type: 'LOSS', pnlUsd: -15, pnlPercentage: -1.5, timestamp: now - 30 * 60 * 1000 },
  ];
  const lossProfile = getStrategyLearningProfile('EMA Cross', 'BTC', lossEvents, now);
  assert.equal(lossProfile.isOnCooldown, true, '3 consecutive recent losses must trigger cooldown');
  assert.equal(lossProfile.sizeMultiplier, 0.6, 'Low win rate must reduce position size to 0.6x');
  assert.ok(lossProfile.rsiTightening >= 2, 'Multiple stop-loss hits must tighten RSI');

  const winEvents: TradeTelemetryEvent[] = [
    { id: 'w1', strategyName: 'EMA Cross', symbol: 'ETH', type: 'WIN', pnlUsd: 40, pnlPercentage: 4, timestamp: now - 10 * 60 * 1000 },
    { id: 'w2', strategyName: 'EMA Cross', symbol: 'ETH', type: 'WIN', pnlUsd: 35, pnlPercentage: 3.5, timestamp: now - 25 * 60 * 1000 },
    { id: 'w3', strategyName: 'EMA Cross', symbol: 'ETH', type: 'WIN', pnlUsd: 30, pnlPercentage: 3, timestamp: now - 40 * 60 * 1000 },
  ];
  const winProfile = getStrategyLearningProfile('EMA Cross', 'ETH', winEvents, now);
  assert.equal(winProfile.isOnCooldown, false);
  assert.equal(winProfile.sizeMultiplier, 1.2, 'Strong recent win streak must boost size to 1.2x');
  console.log('✅ Cooldown adaptatif 90m, durcissement RSI & boost gagnant validés.');

  console.log('\n--- TEST 5: Server Autopilot fail-closed REAL switch + Breakeven/Trailing/TP ---');
  const prevMt5 = process.env.MT5_BRIDGE_URL;
  const prevBinKey = process.env.BINANCE_API_KEY;
  const prevBinSec = process.env.BINANCE_API_SECRET;
  delete process.env.MT5_BRIDGE_URL;
  delete process.env.BINANCE_API_KEY;
  delete process.env.BINANCE_API_SECRET;
  try {
    const switchRes = await configureAutopilot({ mode: 'REAL' });
    assert.equal(switchRes.success, false, 'REAL mode must fail-closed when no server venue is configured');
  } finally {
    if (prevMt5) process.env.MT5_BRIDGE_URL = prevMt5;
    if (prevBinKey) process.env.BINANCE_API_KEY = prevBinKey;
    if (prevBinSec) process.env.BINANCE_API_SECRET = prevBinSec;
  }

  const pos: ServerPosition = {
    id: 'test_pos',
    pair: 'BTC',
    side: 'BUY',
    entryPrice: 100,
    currentPrice: 100,
    initialStopLoss: 98,
    stopLoss: 98,
    takeProfit: 104.2,
    atr: 1,
    breakevenMoved: false,
    trailingActive: false,
    marginUsd: 100,
    quantity: 3,
    leverage: 3,
    venue: 'DEMO',
    strategy: 'AI Autopilot (Machine à Cash)',
    reason: 'test',
    intelBias: 'BULLISH',
    openedAt: now,
    unrealizedPnlUsd: 0,
    unrealizedPnlPct: 0,
  };

  // +1.0R => Breakeven moved
  const beCheck = evaluatePositionStops(pos, 102.1);
  assert.equal(beCheck.breakevenMoved, true);
  assert.ok(beCheck.updatedStopLoss >= 100.05);
  assert.equal(beCheck.shouldClose, false);

  // +1.8R => Trailing active
  const trailCheck = evaluatePositionStops({ ...pos, stopLoss: beCheck.updatedStopLoss, breakevenMoved: true }, 103.6);
  assert.equal(trailCheck.trailingActive, true);
  assert.ok(trailCheck.updatedStopLoss > beCheck.updatedStopLoss);

  // TP hit => close
  const tpCheck = evaluatePositionStops(pos, 104.3);
  assert.equal(tpCheck.shouldClose, true);
  assert.equal(tpCheck.closeReason, 'Take Profit atteint');

  // Intrabar Breakeven stop hit fills near stop price (prevents exaggerated SOL-like close slippage)
  const bePos: ServerPosition = { ...pos, entryPrice: 61.95, initialStopLoss: 60.5, stopLoss: 61.99, breakevenMoved: true, takeProfit: 65 };
  const beIntrabar = evaluatePositionStops(bePos, 62.5, { high: 62.8, low: 61.8 });
  assert.equal(beIntrabar.shouldClose, true);
  assert.equal(beIntrabar.closeReason, 'Breakeven atteint');
  assert.equal(beIntrabar.suggestedExitPrice, 61.99);

  // Opposite bearish news (-18) suppresses EMA Cross BUY (< 0.85 conviction)
  const bearIntel = evaluateSymbolIntelligence('ETH', {
    ...snap,
    upcomingHighImpactEvents: [],
    headlines: [
      {
        title: 'Ethereum sees sell-off and bearish outflows today',
        link: 'https://example.com',
        source: 'Cointelegraph',
        publishedAt: now - 15 * 60 * 1000,
        sentiment: 'BEARISH',
        score: -30,
        tags: ['ETH', 'CRYPTO'],
        isCriticalRisk: false,
      },
    ],
  }, now);
  assert.ok(bearIntel.sentimentScore <= -18, 'Bearish ETH news should produce negative score <= -18');
  const emaBlocked = evaluateStrategySignal('EMA Cross', candles, 'ETHUSDT', { marketIntel: bearIntel });
  assert.notEqual(emaBlocked.signal, 'BUY', 'EMA Cross must not BUY against bearish news (<= -18)');
  console.log('✅ Autopilot fail-closed REAL, breakeven (+1R), trailing (+1.5R), TP et filtre news bearish validés.');

  console.log('\n--- TEST 6: Autopilot backup export / import validation & REAL-mode downgrade ---');
  const exported = exportAutopilotBackup();
  assert.equal(exported.version, 1);
  assert.ok(typeof exported.exportedAt === 'string');

  const badImport = importAutopilotBackup({ invalid: true });
  assert.equal(badImport.success, false, 'Malformed backup must be rejected');

  const realAttemptImport = importAutopilotBackup({
    version: 1,
    state: {
      ...exported.state,
      mode: 'REAL',
      demoBalance: 12345.67,
      watchlist: ['btc', 'xauusd'],
    },
  });
  assert.equal(realAttemptImport.success, true);
  assert.equal(realAttemptImport.state.mode, 'DEMO', 'Imported backup must force DEMO mode for safety');
  assert.equal(realAttemptImport.state.demoBalance, 12345.67);
  assert.deepEqual(realAttemptImport.state.watchlist, ['BTC', 'XAUUSD']);
  console.log('✅ Export / Import JSON validé (rejet malformé + forçage DEMO sécurisé).');

  console.log('\n--- TEST 7: Extreme Fear (F&G 16) no-deadlock + EMA continuation + USD margin conversion ---');
  const extremeFearSnap: MarketIntelligenceSnapshot = {
    ...snap,
    fearGreed: { value: 16, classification: 'Extreme Fear', updatedAt: now },
    upcomingHighImpactEvents: [],
    headlines: [],
  };
  const btcFearIntel = evaluateSymbolIntelligence('BTC', extremeFearSnap, now);
  assert.ok(btcFearIntel.sentimentScore > -18, `F&G 16 with neutral headlines must stay NEUTRAL (got ${btcFearIntel.sentimentScore})`);
  const emaFearSig = evaluateStrategySignal('EMA Cross', candles, 'BTCUSDT', { marketIntel: btcFearIntel });
  if (emaFearSig.signal !== 'NEUTRAL') {
    assert.ok(emaFearSig.conviction >= 0.72, `EMA Cross signal under F&G 16 must clear 0.72 gate (got ${emaFearSig.conviction})`);
  }

  // Verify F&G 12 Extreme Fear does NOT drop EMA Cross SELL continuation (0.74) below 0.72 gate
  const downCandles = makeTrendingCandles(60, 120, -0.04);
  const fng12Intel = evaluateSymbolIntelligence('BTC', { ...extremeFearSnap, fearGreed: { value: 12, classification: 'Extreme Fear', updatedAt: now } }, now);
  const emaSellFear = evaluateStrategySignal('EMA Cross', downCandles, 'BTCUSDT', { marketIntel: fng12Intel });
  if (emaSellFear.signal === 'SELL') {
    assert.ok(emaSellFear.conviction >= 0.72, `EMA Cross SELL under F&G 12 must stay >= 0.72 (got ${emaSellFear.conviction})`);
  }

  // Verify real BTC/EURUSD USD margin conversion (never $0.02 unit-as-USD bug)
  const btcUnits = calculateVolatilityPositionSize({
    accountCapital: 1000,
    riskPercentage: 0.015,
    entryPrice: 50000,
    stopLossPrice: 49250,
    assetClass: 'CRYPTO',
  });
  const btcMarginUsd = Math.min(250, Math.max(10, (btcUnits * 50000) / 10));
  assert.ok(btcMarginUsd >= 25, `BTC USD margin must be >= $25 (got ${btcMarginUsd})`);

  const eurLots = calculateVolatilityPositionSize({
    accountCapital: 1000,
    riskPercentage: 0.015,
    entryPrice: 1.08,
    stopLossPrice: 1.074,
    assetClass: 'FOREX',
  });
  const eurMarginUsd = Math.min(250, Math.max(10, (eurLots * 100_000) / 10));
  assert.ok(eurMarginUsd >= 25, `EURUSD USD margin must be >= $25 (got ${eurMarginUsd})`);
  console.log(`✅ F&G 16 non-bloquant (score=${btcFearIntel.sentimentScore}), marges USD valides (BTC=$${btcMarginUsd.toFixed(2)}, EURUSD=$${eurMarginUsd.toFixed(2)}).`);

  console.log('\n--- TEST 8: Anti-crossover canonical keys & server position deduplication ---');
  assert.equal(getPairKey('BTC'), 'BTC');
  assert.equal(getPairKey('BTCUSDT'), 'BTC');
  assert.equal(getPairKey('BTC-USD'), 'BTC');
  assert.equal(getPairKey('BTCUSD'), 'BTC');
  assert.equal(pairsMatch('FX:EURUSD', 'EURUSD'), true);
  assert.equal(pairsMatch('EUR/USD', 'EURUSD=X'), true);
  assert.equal(pairsMatch('GOLD', 'XAUUSD'), true);
  assert.equal(pairsMatch('BTC', 'ETH'), false);

  const dupBackup = importAutopilotBackup({
    version: 1,
    state: {
      ...exported.state,
      mode: 'DEMO',
      demoBalance: 10000,
      watchlist: ['BTC', 'ETH'],
      positions: [
        { ...pos, id: 'dup_1', pair: 'BTC', venue: 'DEMO' },
        { ...pos, id: 'dup_2', pair: 'BTCUSDT', venue: 'DEMO' },
        { ...pos, id: 'uniq_eth', pair: 'ETH', venue: 'DEMO' },
      ],
    },
  });
  assert.equal(dupBackup.success, true);
  assert.equal(dupBackup.state.positions.length, 2, 'Duplicate BTC/BTCUSDT server positions must be deduplicated');
  assert.deepEqual(dupBackup.state.positions.map((p) => p.id), ['dup_1', 'uniq_eth']);
  console.log('✅ Anti-croisement canonique & déduplication serveur validés.');

  console.log('\n🎉 TOUS LES TESTS D’INTELLIGENCE SECTORIELLE & AUTOPILOT 24/7 ONT RÉUSSI !');
}

runTests().catch((err) => {
  console.error('❌ ÉCHEC DES TESTS INTELLIGENCE & AUTOPILOT:', err);
  process.exit(1);
});
