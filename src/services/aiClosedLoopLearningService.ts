/**
 * Service d'Auto-apprentissage IA en Boucle Fermée (Closed-Loop Telemetry & Strategy Auto-Tuning)
 * Collecte les résultats d'exécution des trades (gains, pertes, rejets de slippage, déclenchements Stop-Loss)
 * et calcule des ajustements auto-correcteurs pour la génération et le calibrage des stratégies IA.
 */

export interface TradeTelemetryEvent {
  id: string;
  botId?: string;
  strategyName: string;
  symbol: string;
  type: 'WIN' | 'LOSS' | 'STOP_LOSS_HIT' | 'SLIPPAGE_ERROR' | 'LOW_BALANCE_REJECT';
  pnlUsd: number;
  pnlPercentage: number;
  slippagePctUsed?: number;
  timestamp: number;
}

export interface LearningTelemetrySummary {
  totalTradesRecorded: number;
  winCount: number;
  lossCount: number;
  stopLossCount: number;
  slippageErrorCount: number;
  winRatePct: number;
  averagePnlPct: number;
  suggestedRsiAdjustment: number; // e.g. +3 or -2
  suggestedStopLossAdjustment: number; // e.g. -0.5% (tighten)
  suggestedSlippageTolerance: number; // e.g. 1.5%
  recommendedPromptTuning: string;
  bestPerformingSymbols?: { symbol: string; winRatePct: number; averagePnlPct: number; trades: number }[];
  weakestSymbols?: { symbol: string; winRatePct: number; averagePnlPct: number; trades: number }[];
}

export interface StrategyLearningProfile {
  sizeMultiplier: number;
  rsiTightening: number;
  isOnCooldown: boolean;
  cooldownReason?: string;
  consecutiveLosses: number;
  recentWinRatePct: number;
  recentTrades: number;
}

const STORAGE_KEY = 'ai_closed_loop_telemetry_events';
const DECAY_WINDOW_MS = 24 * 60 * 60 * 1000;
const COOLDOWN_WINDOW_MS = 90 * 60 * 1000;
let inMemoryTelemetry: TradeTelemetryEvent[] = [];

export function getRecordedTelemetryEvents(): TradeTelemetryEvent[] {
  if (typeof window === 'undefined') return inMemoryTelemetry;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : inMemoryTelemetry;
  } catch {
    return inMemoryTelemetry;
  }
}

export function recordTradeTelemetry(event: Omit<TradeTelemetryEvent, 'id' | 'timestamp'>): TradeTelemetryEvent {
  const fullEvent: TradeTelemetryEvent = {
    ...event,
    id: 'tel_' + Math.random().toString(36).substring(2, 9),
    timestamp: Date.now()
  };

  inMemoryTelemetry = [fullEvent, ...inMemoryTelemetry].slice(0, 100);

  if (typeof window !== 'undefined') {
    try {
      const existing = getRecordedTelemetryEvents();
      const updated = [fullEvent, ...existing].slice(0, 100);
      localStorage.setItem(STORAGE_KEY, JSON.stringify(updated));
    } catch {}
  }

  return fullEvent;
}

export function clearTelemetryHistory(): void {
  inMemoryTelemetry = [];
  if (typeof window !== 'undefined') {
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {}
  }
}

/**
 * Analyse l'historique de télémétrie et calcule les ajustements auto-correcteurs.
 */
export function getLearningTelemetrySummary(customEvents?: TradeTelemetryEvent[]): LearningTelemetrySummary {
  const events = customEvents ?? getRecordedTelemetryEvents();

  if (events.length === 0) {
    return {
      totalTradesRecorded: 0,
      winCount: 0,
      lossCount: 0,
      stopLossCount: 0,
      slippageErrorCount: 0,
      winRatePct: 0,
      averagePnlPct: 0,
      suggestedRsiAdjustment: 0,
      suggestedStopLossAdjustment: 0,
      suggestedSlippageTolerance: 1.0,
      recommendedPromptTuning: 'Le modèle IA fonctionne sur les paramètres de base optimisés (RSI 30/70, Stop Loss 3%).'
    };
  }

  const winCount = events.filter(e => e.type === 'WIN').length;
  const lossCount = events.filter(e => e.type === 'LOSS').length;
  const stopLossCount = events.filter(e => e.type === 'STOP_LOSS_HIT').length;
  const slippageErrorCount = events.filter(e => e.type === 'SLIPPAGE_ERROR').length;

  const total = events.length;
  const winRatePct = (winCount / total) * 100;
  const totalPnlPct = events.reduce((acc, curr) => acc + curr.pnlPercentage, 0);
  const averagePnlPct = totalPnlPct / total;

  let rsiAdj = 0;
  let stopLossAdj = 0;
  let slippageTol = 1.0;
  let promptTuning = '';

  // Calculate self-correcting parameter offsets based on execution telemetry
  if (stopLossCount > 2) {
    stopLossAdj = -0.5; // Tighten stop loss by 0.5%
    rsiAdj += 2; // Make entry criteria more conservative
  }

  if (slippageErrorCount > 1) {
    slippageTol = 2.0; // Increase slippage tolerance to 2.0%
  }

  if (winRatePct < 50) {
    promptTuning = `Taux de réussite récent (${winRatePct.toFixed(1)}%). L'IA a resserré le filtrage RSI (+${rsiAdj} pts) et réduit le Stop Loss de ${Math.abs(stopLossAdj)}% pour maximiser le ratio Risk/Reward.`;
  } else {
    promptTuning = `Performance solide (${winRatePct.toFixed(1)}% de victoires, PnL moyen ${averagePnlPct >= 0 ? '+' : ''}${averagePnlPct.toFixed(2)}%). Auto-calibration active.`;
  }

  // Per-symbol win/loss scoring over recent 24h window (prevents permanent lockouts from old losses)
  const now = Date.now();
  const recentEvents = events.filter(e => (now - e.timestamp) <= DECAY_WINDOW_MS);
  const bySymbol = new Map<string, { wins: number; total: number; pnlSum: number }>();
  for (const ev of recentEvents) {
    const key = ev.symbol.toUpperCase();
    const entry = bySymbol.get(key) || { wins: 0, total: 0, pnlSum: 0 };
    entry.total += 1;
    if (ev.type === 'WIN') entry.wins += 1;
    entry.pnlSum += ev.pnlPercentage || 0;
    bySymbol.set(key, entry);
  }
  const symbolStats = Array.from(bySymbol.entries()).map(([symbol, s]) => ({
    symbol,
    winRatePct: Math.round((s.wins / s.total) * 1000) / 10,
    averagePnlPct: Math.round((s.pnlSum / s.total) * 100) / 100,
    trades: s.total,
  }));
  const bestPerformingSymbols = symbolStats
    .filter(s => s.trades >= 2 && s.winRatePct >= 60)
    .sort((a, b) => b.averagePnlPct - a.averagePnlPct)
    .slice(0, 5);
  const weakestSymbols = symbolStats
    .filter(s => s.trades >= 2 && s.winRatePct < 45)
    .sort((a, b) => a.averagePnlPct - b.averagePnlPct)
    .slice(0, 5);

  return {
    totalTradesRecorded: total,
    winCount,
    lossCount,
    stopLossCount,
    slippageErrorCount,
    winRatePct: Math.round(winRatePct * 10) / 10,
    averagePnlPct: Math.round(averagePnlPct * 100) / 100,
    suggestedRsiAdjustment: rsiAdj,
    suggestedStopLossAdjustment: stopLossAdj,
    suggestedSlippageTolerance: slippageTol,
    recommendedPromptTuning: promptTuning,
    bestPerformingSymbols,
    weakestSymbols
  };
}

/**
 * Calcule un multiplicateur adaptatif (0.65x à 1.15x) basé sur les gains et pertes récents (< 24h)
 * d'un symbole donné, afin de renforcer les setups gagnants et réduire le risque sur les paires en perte.
 */
export function getSymbolAdaptiveMultiplier(symbol: string): number {
  const key = symbol.toUpperCase();
  const cutoff = Date.now() - DECAY_WINDOW_MS;
  const recent = getRecordedTelemetryEvents().filter(
    e => e.symbol.toUpperCase() === key && e.timestamp >= cutoff
  );
  if (recent.length < 3) return 1.0;
  const wins = recent.filter(e => e.type === 'WIN').length;
  const winRate = wins / recent.length;
  if (winRate >= 0.65) return 1.15;
  if (winRate < 0.4) return 0.65;
  return 1.0;
}

/**
 * Calcule le profil d'apprentissage adaptatif complet (taille, durcissement RSI et pause cooldown 90 min)
 * pour un couple stratégie / symbole sur les dernières 24h.
 */
export function getStrategyLearningProfile(
  strategyName: string,
  symbol: string,
  customEvents?: TradeTelemetryEvent[],
  nowMs: number = Date.now()
): StrategyLearningProfile {
  const key = symbol.toUpperCase().replace(/^FX:/, '').replace(/^SOL:/, '').replace(/\//g, '');
  const cutoff = nowMs - DECAY_WINDOW_MS;
  const sourceEvents = customEvents ?? getRecordedTelemetryEvents();

  const recentForSymbol = sourceEvents
    .filter(e => {
      const eSym = e.symbol.toUpperCase().replace(/^FX:/, '').replace(/^SOL:/, '').replace(/\//g, '');
      const isTradeOutcome = e.type === 'WIN' || e.type === 'LOSS' || e.type === 'STOP_LOSS_HIT';
      return isTradeOutcome && eSym === key && e.timestamp >= cutoff && e.timestamp <= nowMs + 60_000;
    })
    .sort((a, b) => b.timestamp - a.timestamp);

  // Filter strategy-matched stop loss hits across recent 24h (or fallback to symbol-wide)
  const stopLossHits = recentForSymbol.filter(
    e => e.type === 'STOP_LOSS_HIT' && (!strategyName || !e.strategyName || e.strategyName === strategyName)
  ).length;
  const rsiTightening = stopLossHits >= 4 ? 4 : stopLossHits >= 2 ? 2 : 0;

  // Count consecutive losses from most recent event backward
  let consecutiveLosses = 0;
  for (const ev of recentForSymbol) {
    if (ev.type === 'LOSS' || ev.type === 'STOP_LOSS_HIT') {
      consecutiveLosses += 1;
    } else {
      break;
    }
  }

  const mostRecentLossTs = recentForSymbol[0]?.timestamp ?? 0;
  const isOnCooldown = consecutiveLosses >= 3 && mostRecentLossTs > 0 && (nowMs - mostRecentLossTs) < COOLDOWN_WINDOW_MS;
  const cooldownReason = isOnCooldown
    ? `${consecutiveLosses} pertes consécutives récentes sur ${key} (pause adaptative 90 min)`
    : undefined;

  const recentTrades = recentForSymbol.length;
  const wins = recentForSymbol.filter(e => e.type === 'WIN').length;
  const recentWinRatePct = recentTrades > 0 ? Math.round((wins / recentTrades) * 1000) / 10 : 0;

  let sizeMultiplier = 1.0;
  if (recentTrades >= 3) {
    const winRate = wins / recentTrades;
    if (winRate >= 0.65) sizeMultiplier = 1.2;
    else if (winRate < 0.4) sizeMultiplier = 0.6;
  }

  return {
    sizeMultiplier,
    rsiTightening: Math.min(6, rsiTightening),
    isOnCooldown,
    cooldownReason,
    consecutiveLosses,
    recentWinRatePct,
    recentTrades,
  };
}
