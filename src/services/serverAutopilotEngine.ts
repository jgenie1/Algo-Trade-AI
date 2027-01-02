/**
 * 24/7 Server-Side Autopilot Engine
 * Runs continuously inside Node.js (Hostinger / VPS) even when the browser tab is closed.
 *
 * - DEMO mode: automatic paper trading on live Binance/Yahoo candles with realistic fees (0.05%).
 * - REAL mode: strictly fail-closed execution via MT5 Bridge (MT5_BRIDGE_URL) and/or Binance Spot
 *   (BINANCE_API_KEY + BINANCE_API_SECRET + BINANCE_REGION). Spot never opens short positions.
 * - Multi-timeframe confirmation (15m signal + 1h EMA 20/50 trend filter).
 * - Live sector intelligence (ForexFactory high-impact blackout, Fear & Greed, RSS news sentiment).
 * - Closed-loop learning persisted to disk (adaptive sizing, RSI tightening, 90m loss cooldown).
 * - Active risk management: auto-breakeven at +1.0R, ATR trailing stop at +1.5R, daily circuit breaker.
 */

import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  getLearningTelemetrySummary,
  getStrategyLearningProfile,
  type LearningTelemetrySummary,
  type TradeTelemetryEvent,
} from './aiClosedLoopLearningService';
import {
  evaluateSymbolIntelligence,
  getMarketIntelligenceSnapshot,
} from './marketIntelligenceService';
import { getMT5Bridge } from './mt5Service';
import { normalizeBinanceSpotSymbol, normalizeMt5Symbol } from './realExecutionRouter';
import { fetchServerMarketCandles, normalizeMarketPair } from './serverMarketData';
import {
  calculateVolatilityPositionSize,
  evaluateStrategySignal,
  type StrategyName,
  VALID_STRATEGIES,
} from './strategyEngine';

export type AutopilotVenue = 'DEMO' | 'MT5' | 'BINANCE';

export interface ServerPosition {
  id: string;
  pair: string;
  side: 'BUY' | 'SELL';
  entryPrice: number;
  currentPrice: number;
  initialStopLoss: number;
  stopLoss: number;
  takeProfit: number;
  atr: number;
  breakevenMoved: boolean;
  trailingActive: boolean;
  marginUsd: number;
  quantity: number;
  leverage: number;
  venue: AutopilotVenue;
  mt5Ticket?: number;
  binanceOrderId?: string;
  strategy: string;
  reason: string;
  intelBias: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  openedAt: number;
  unrealizedPnlUsd: number;
  unrealizedPnlPct: number;
}

export interface ServerClosedTrade {
  id: string;
  pair: string;
  side: 'BUY' | 'SELL';
  entryPrice: number;
  exitPrice: number;
  marginUsd: number;
  quantity: number;
  leverage: number;
  venue: AutopilotVenue;
  strategy: string;
  openReason: string;
  closeReason: string;
  pnlUsd: number;
  pnlPct: number;
  openedAt: number;
  closedAt: number;
  mode: 'DEMO' | 'REAL';
}

export interface ServerAutopilotLog {
  id: string;
  timestamp: number;
  level: 'info' | 'trade' | 'warn' | 'error';
  message: string;
}

export interface ServerAutopilotStats {
  totalTrades: number;
  wins: number;
  losses: number;
  winRatePct: number;
  totalPnlUsd: number;
  dailyPnlUsd: number;
  dailyDate: string;
  cyclesCompleted: number;
  lastScanAt: number;
  nextScanAt: number;
  lastCircuitAlertDate?: string;
}

export interface ServerAutopilotState {
  enabled: boolean;
  mode: 'DEMO' | 'REAL';
  strategy: StrategyName;
  watchlist: string[];
  demoBalance: number;
  riskPerTradePct: number;
  maxConcurrentPositions: number;
  dailyLossLimitPct: number;
  positions: ServerPosition[];
  closedTrades: ServerClosedTrade[];
  telemetry: TradeTelemetryEvent[];
  logs: ServerAutopilotLog[];
  stats: ServerAutopilotStats;
}

export interface ServerVenueReadiness {
  mt5Configured: boolean;
  mt5Live: boolean;
  mt5Balance: number;
  binanceServerConfigured: boolean;
  binanceRegion: 'GLOBAL' | 'US' | 'TESTNET';
  telegramConfigured: boolean;
  discordConfigured: boolean;
  persistence: {
    stateLocation: 'custom' | 'home' | 'local' | 'tmp';
    cloudSyncConfigured: boolean;
    lastCloudSyncAt: number;
  };
}

export interface ServerAutopilotBackup {
  exportedAt: string;
  version: 1;
  state: ServerAutopilotState;
}

const SCAN_INTERVAL_MS = 60_000;
const INITIAL_BOOT_DELAY_MS = 8_000;
const DEMO_ROUNDTRIP_FEE_PCT = 0.0005;
const CRYPTO_SET = new Set(['BTC', 'ETH', 'SOL', 'BNB', 'XRP', 'ADA', 'DOGE', 'LINK', 'AVAX']);
const DEFAULT_WATCHLIST = ['BTC', 'ETH', 'SOL', 'EURUSD'];

function getUtcDateKey(ms: number = Date.now()): string {
  return new Date(ms).toISOString().slice(0, 10);
}

function createDefaultState(): ServerAutopilotState {
  return {
    enabled: true,
    mode: 'DEMO',
    strategy: 'EMA Cross',
    watchlist: [...DEFAULT_WATCHLIST],
    demoBalance: 10000,
    riskPerTradePct: 1.0,
    maxConcurrentPositions: 3,
    dailyLossLimitPct: 4.0,
    positions: [],
    closedTrades: [],
    telemetry: [],
    logs: [],
    stats: {
      totalTrades: 0,
      wins: 0,
      losses: 0,
      winRatePct: 0,
      totalPnlUsd: 0,
      dailyPnlUsd: 0,
      dailyDate: getUtcDateKey(),
      cyclesCompleted: 0,
      lastScanAt: 0,
      nextScanAt: Date.now() + INITIAL_BOOT_DELAY_MS,
    },
  };
}

let resolvedStatePath: string | null = null;
let resolvedStateLocation: 'custom' | 'home' | 'local' | 'tmp' = 'local';
function tryWritableStatePath(candidatePath: string): boolean {
  try {
    const dir = path.dirname(candidatePath);
    fs.mkdirSync(dir, { recursive: true });
    const probe = path.join(dir, `.write-probe-${process.pid}`);
    fs.writeFileSync(probe, 'ok');
    fs.unlinkSync(probe);
    return true;
  } catch {
    return false;
  }
}

function getStateFilePath(): string {
  if (resolvedStatePath) return resolvedStatePath;

  const customPath = (process.env.AUTOPILOT_STATE_PATH || '').trim();
  if (customPath && tryWritableStatePath(customPath)) {
    resolvedStatePath = path.resolve(customPath);
    resolvedStateLocation = 'custom';
    return resolvedStatePath;
  }

  // In production (Hostinger / VPS), persist outside cwd so Git redeploys don't wipe state
  if (process.env.NODE_ENV === 'production') {
    const homeDir = os.homedir();
    if (homeDir) {
      const homePath = path.join(homeDir, '.algotrade-ai', 'autopilot-state.json');
      if (tryWritableStatePath(homePath)) {
        resolvedStatePath = homePath;
        resolvedStateLocation = 'home';
        return resolvedStatePath;
      }
    }
  }

  const primaryPath = path.join(process.cwd(), 'data', 'autopilot-state.json');
  if (tryWritableStatePath(primaryPath)) {
    resolvedStatePath = primaryPath;
    resolvedStateLocation = 'local';
    return resolvedStatePath;
  }

  resolvedStatePath = path.join(os.tmpdir(), 'algotrade-autopilot-state.json');
  resolvedStateLocation = 'tmp';
  return resolvedStatePath;
}

function getCloudSyncConfig(): { url: string; token: string; configured: boolean } {
  const url = (process.env.AUTOPILOT_CLOUD_SYNC_URL || '').trim();
  const token = (process.env.AUTOPILOT_CLOUD_SYNC_TOKEN || '').trim();
  return { url, token, configured: Boolean(url && /^https?:\/\//i.test(url)) };
}

function getServerNotificationConfig() {
  const tgToken = (process.env.TELEGRAM_BOT_TOKEN || '').trim();
  const tgChatId = (process.env.TELEGRAM_CHAT_ID || '').trim();
  const discordWebhook = (process.env.DISCORD_WEBHOOK_URL || '').trim();
  return {
    tgToken,
    tgChatId,
    telegramConfigured: Boolean(tgToken && tgChatId),
    discordWebhook,
    discordConfigured: Boolean(discordWebhook),
  };
}

/**
 * Dispatches real-time server-side Telegram / Discord alerts (non-blocking, timeout 4s).
 */
export async function notifyServerAlert(
  title: string,
  details: string,
  color: number = 0xc2ff0c
): Promise<{ telegram: boolean; discord: boolean }> {
  const cfg = getServerNotificationConfig();
  let telegramOk = false;
  let discordOk = false;

  const tasks: Promise<void>[] = [];

  if (cfg.telegramConfigured) {
    tasks.push(
      (async () => {
        try {
          const text = `<b>${title}</b>\n${details}`;
          const res = await fetch(`https://api.telegram.org/bot${cfg.tgToken}/sendMessage`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              chat_id: cfg.tgChatId,
              text,
              parse_mode: 'HTML',
              disable_web_page_preview: true,
            }),
            signal: AbortSignal.timeout(4000),
          });
          telegramOk = res.ok;
        } catch {
          telegramOk = false;
        }
      })()
    );
  }

  if (cfg.discordConfigured) {
    tasks.push(
      (async () => {
        try {
          const res = await fetch(cfg.discordWebhook, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              embeds: [
                {
                  title,
                  description: details,
                  color,
                  timestamp: new Date().toISOString(),
                  footer: { text: 'AlgoTrade AI • Moteur Serveur 24/7' },
                },
              ],
            }),
            signal: AbortSignal.timeout(4000),
          });
          discordOk = res.ok;
        } catch {
          discordOk = false;
        }
      })()
    );
  }

  if (tasks.length > 0) {
    await Promise.allSettled(tasks);
  }
  return { telegram: telegramOk, discord: discordOk };
}

const g = globalThis as unknown as {
  __algotradeAutopilotState?: ServerAutopilotState;
  __algotradeAutopilotTimer?: ReturnType<typeof setInterval>;
  __algotradeAutopilotBootTimeout?: ReturnType<typeof setTimeout>;
  __algotradeAutopilotRunning?: boolean;
  __algotradeAutopilotCloudHydrated?: boolean;
  __algotradeAutopilotLastCloudSyncAt?: number;
};

async function syncStateToCloud(state: ServerAutopilotState, forceImmediate = false): Promise<void> {
  const cfg = getCloudSyncConfig();
  if (!cfg.configured) return;
  const now = Date.now();
  const lastSync = g.__algotradeAutopilotLastCloudSyncAt || 0;
  if (!forceImmediate && now - lastSync < 30_000) return;
  g.__algotradeAutopilotLastCloudSyncAt = now;

  try {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (cfg.token) headers['Authorization'] = `Bearer ${cfg.token}`;
    await fetch(cfg.url, {
      method: 'PUT',
      headers,
      body: JSON.stringify({ exportedAt: new Date(now).toISOString(), version: 1, state }),
      signal: AbortSignal.timeout(4000),
    });
  } catch {
    // Non-blocking best-effort cloud backup
  }
}

export async function hydrateAutopilotFromCloudOnce(): Promise<boolean> {
  if (g.__algotradeAutopilotCloudHydrated) return false;
  g.__algotradeAutopilotCloudHydrated = true;

  const cfg = getCloudSyncConfig();
  if (!cfg.configured) return false;

  const current = loadState();
  if (current.stats.cyclesCompleted > 0 || current.closedTrades.length > 0) {
    return false;
  }

  try {
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (cfg.token) headers['Authorization'] = `Bearer ${cfg.token}`;
    const res = await fetch(cfg.url, {
      method: 'GET',
      headers,
      cache: 'no-store',
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return false;
    const raw = await res.json();
    const restored = importAutopilotBackup(raw);
    if (restored.success) {
      g.__algotradeAutopilotLastCloudSyncAt = Date.now();
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

function dedupeServerPositions(positions: ServerPosition[]): ServerPosition[] {
  const seen = new Set<string>();
  const out: ServerPosition[] = [];
  for (const p of positions) {
    if (!p || typeof p.id !== 'string' || typeof p.pair !== 'string') continue;
    const modeKey = p.venue === 'DEMO' ? 'DEMO' : 'REAL';
    const key = `${modeKey}:${normalizeMarketPair(p.pair)}`;
    if (seen.has(key) || seen.has(`id:${p.id}`)) continue;
    seen.add(key);
    seen.add(`id:${p.id}`);
    out.push(p);
  }
  return out;
}

function loadState(): ServerAutopilotState {
  if (g.__algotradeAutopilotState) {
    return g.__algotradeAutopilotState;
  }

  const filePath = getStateFilePath();
  try {
    if (fs.existsSync(filePath)) {
      const raw = fs.readFileSync(filePath, 'utf8');
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        const def = createDefaultState();
        const merged: ServerAutopilotState = {
          ...def,
          ...parsed,
          watchlist: Array.isArray(parsed.watchlist) && parsed.watchlist.length > 0 ? parsed.watchlist : def.watchlist,
          positions: Array.isArray(parsed.positions) ? dedupeServerPositions(parsed.positions) : [],
          closedTrades: Array.isArray(parsed.closedTrades) ? parsed.closedTrades : [],
          telemetry: Array.isArray(parsed.telemetry) ? parsed.telemetry : [],
          logs: Array.isArray(parsed.logs) ? parsed.logs : [],
          stats: { ...def.stats, ...(parsed.stats || {}) },
        };
        g.__algotradeAutopilotState = merged;
        return merged;
      }
    }
  } catch {
    // Fallback cleanly to default state
  }

  const fresh = createDefaultState();
  g.__algotradeAutopilotState = fresh;
  return fresh;
}

function saveState(state: ServerAutopilotState, forceCloudSync = false): void {
  g.__algotradeAutopilotState = state;
  const filePath = getStateFilePath();
  const tmpPath = `${filePath}.${process.pid}.tmp`;
  try {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(tmpPath, JSON.stringify(state, null, 2), 'utf8');
    fs.renameSync(tmpPath, filePath);
  } catch {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {}
  }
  syncStateToCloud(state, forceCloudSync).catch(() => {});
}

function pushLog(state: ServerAutopilotState, level: ServerAutopilotLog['level'], message: string): void {
  state.logs.unshift({
    id: `log_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    timestamp: Date.now(),
    level,
    message,
  });
  if (state.logs.length > 120) {
    state.logs = state.logs.slice(0, 120);
  }
}

function getServerBinanceConfig(): { apiKey: string; apiSecret: string; region: 'GLOBAL' | 'US' | 'TESTNET'; baseUrl: string } | null {
  const apiKey = (process.env.BINANCE_API_KEY || '').trim();
  const apiSecret = (process.env.BINANCE_API_SECRET || '').trim();
  if (apiKey.length < 16 || apiSecret.length < 16) return null;

  const rawRegion = (process.env.BINANCE_REGION || 'GLOBAL').trim().toUpperCase();
  const region: 'GLOBAL' | 'US' | 'TESTNET' =
    rawRegion === 'US' ? 'US' : rawRegion === 'TESTNET' ? 'TESTNET' : 'GLOBAL';
  const baseUrl =
    region === 'US'
      ? 'https://api.binance.us/api/v3'
      : region === 'TESTNET'
        ? 'https://testnet.binance.vision/api/v3'
        : 'https://api.binance.com/api/v3';

  return { apiKey, apiSecret, region, baseUrl };
}

async function executeServerBinanceOrder(params: {
  symbol: string;
  side: 'BUY' | 'SELL';
  quoteOrderQty?: number;
  quantity?: number;
}): Promise<{ success: boolean; orderId?: string; executedQty?: number; avgPrice?: number; error?: string }> {
  const cfg = getServerBinanceConfig();
  if (!cfg) {
    return { success: false, error: 'BINANCE_API_KEY / BINANCE_API_SECRET non configurés côté serveur.' };
  }

  try {
    let serverTime = Date.now();
    try {
      const tRes = await fetch(`${cfg.baseUrl}/time`, { cache: 'no-store', signal: AbortSignal.timeout(4000) });
      if (tRes.ok) {
        const tData = await tRes.json();
        if (tData?.serverTime) serverTime = Number(tData.serverTime);
      }
    } catch {}

    const orderParams: Record<string, string> = {
      symbol: params.symbol,
      side: params.side,
      type: 'MARKET',
      timestamp: String(serverTime),
      recvWindow: '60000',
    };
    if (params.quoteOrderQty && params.quoteOrderQty > 0) {
      orderParams.quoteOrderQty = params.quoteOrderQty.toFixed(2);
    } else if (params.quantity && params.quantity > 0) {
      orderParams.quantity = params.quantity.toFixed(6);
    } else {
      return { success: false, error: 'Montant ou quantité Binance invalide.' };
    }

    const qs = new URLSearchParams(orderParams).toString();
    const signature = crypto.createHmac('sha256', cfg.apiSecret).update(qs).digest('hex');

    const res = await fetch(`${cfg.baseUrl}/order?${qs}&signature=${signature}`, {
      method: 'POST',
      headers: { 'X-MBX-APIKEY': cfg.apiKey, 'Content-Type': 'application/json' },
      cache: 'no-store',
      signal: AbortSignal.timeout(8000),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return { success: false, error: data?.msg || `Binance HTTP ${res.status}` };
    }

    const execQty = parseFloat(data.executedQty || '0');
    const cumQuote = parseFloat(data.cummulativeQuoteQty || '0');
    return {
      success: true,
      orderId: String(data.orderId),
      executedQty: execQty,
      avgPrice: execQty > 0 && cumQuote > 0 ? cumQuote / execQty : undefined,
    };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Erreur réseau Binance serveur.' };
  }
}

export async function getServerVenueReadiness(): Promise<ServerVenueReadiness> {
  const mt5Configured = Boolean((process.env.MT5_BRIDGE_URL || '').trim());
  const binCfg = getServerBinanceConfig();
  let mt5Live = false;
  let mt5Balance = 0;

  if (mt5Configured) {
    try {
      const bridge = getMT5Bridge();
      const acc = await bridge.getAccountInfo();
      mt5Live = Boolean(acc.connected && !acc.isSimulated);
      mt5Balance = mt5Live ? Number(acc.balance || 0) : 0;
    } catch {
      mt5Live = false;
    }
  }

  const notifCfg = getServerNotificationConfig();
  const cloudCfg = getCloudSyncConfig();
  // Ensure state path is resolved so stateLocation reflects the active storage tier
  getStateFilePath();
  return {
    mt5Configured,
    mt5Live,
    mt5Balance,
    binanceServerConfigured: Boolean(binCfg),
    binanceRegion: binCfg?.region || ((process.env.BINANCE_REGION || 'GLOBAL').toUpperCase() === 'US' ? 'US' : (process.env.BINANCE_REGION || 'GLOBAL').toUpperCase() === 'TESTNET' ? 'TESTNET' : 'GLOBAL'),
    telegramConfigured: notifCfg.telegramConfigured,
    discordConfigured: notifCfg.discordConfigured,
    persistence: {
      stateLocation: resolvedStateLocation,
      cloudSyncConfigured: cloudCfg.configured,
      lastCloudSyncAt: g.__algotradeAutopilotLastCloudSyncAt || 0,
    },
  };
}

function isCryptoPair(pair: string): boolean {
  return CRYPTO_SET.has(normalizeMarketPair(pair));
}

function computeEma(closes: number[], period: number): number {
  if (closes.length === 0) return 0;
  const k = 2 / (period + 1);
  let ema = closes[0];
  for (let i = 1; i < closes.length; i++) {
    ema = closes[i] * k + ema * (1 - k);
  }
  return ema;
}

function recomputeStats(state: ServerAutopilotState): void {
  const totalTrades = state.closedTrades.length;
  const wins = state.closedTrades.filter(t => t.pnlUsd > 0).length;
  const losses = totalTrades - wins;
  state.stats.totalTrades = totalTrades;
  state.stats.wins = wins;
  state.stats.losses = losses;
  state.stats.winRatePct = totalTrades > 0 ? Math.round((wins / totalTrades) * 1000) / 10 : 0;
  state.stats.totalPnlUsd = Number(state.closedTrades.reduce((acc, t) => acc + t.pnlUsd, 0).toFixed(2));
}

function recordClosedTradeAndTelemetry(
  state: ServerAutopilotState,
  pos: ServerPosition,
  exitPrice: number,
  closeReason: string,
  pnlUsd: number,
  pnlPct: number
): void {
  const now = Date.now();
  const mode: 'DEMO' | 'REAL' = pos.venue === 'DEMO' ? 'DEMO' : 'REAL';

  state.closedTrades.unshift({
    id: `cl_${pos.id}`,
    pair: pos.pair,
    side: pos.side,
    entryPrice: pos.entryPrice,
    exitPrice,
    marginUsd: pos.marginUsd,
    quantity: pos.quantity,
    leverage: pos.leverage,
    venue: pos.venue,
    strategy: pos.strategy,
    openReason: pos.reason,
    closeReason,
    pnlUsd: Number(pnlUsd.toFixed(2)),
    pnlPct: Number(pnlPct.toFixed(2)),
    openedAt: pos.openedAt,
    closedAt: now,
    mode,
  });
  if (state.closedTrades.length > 200) {
    state.closedTrades = state.closedTrades.slice(0, 200);
  }

  const lowerReason = closeReason.toLowerCase();
  const telemetryType: TradeTelemetryEvent['type'] =
    pnlUsd > 0
      ? 'WIN'
      : lowerReason.includes('stop') || lowerReason.includes('breakeven') || lowerReason.includes('trailing')
        ? 'STOP_LOSS_HIT'
        : 'LOSS';
  state.telemetry.unshift({
    id: `stel_${now}_${Math.random().toString(36).slice(2, 6)}`,
    botId: 'server-autopilot-24x7',
    strategyName: pos.strategy,
    symbol: pos.pair,
    type: telemetryType,
    pnlUsd: Number(pnlUsd.toFixed(2)),
    pnlPercentage: Number(pnlPct.toFixed(2)),
    timestamp: now,
  });
  if (state.telemetry.length > 200) {
    state.telemetry = state.telemetry.slice(0, 200);
  }

  if (state.stats.dailyDate !== getUtcDateKey(now)) {
    state.stats.dailyDate = getUtcDateKey(now);
    state.stats.dailyPnlUsd = 0;
  }
  state.stats.dailyPnlUsd = Number((state.stats.dailyPnlUsd + pnlUsd).toFixed(2));
  recomputeStats(state);
}

/**
 * Pure helper to apply Auto-Breakeven (+1.0R) and ATR Trailing Stop (+1.5R) to a position.
 * Exported for deterministic unit testing.
 */
export function evaluatePositionStops(
  pos: ServerPosition,
  currentPrice: number,
  intrabar?: { high?: number; low?: number }
): {
  updatedStopLoss: number;
  breakevenMoved: boolean;
  trailingActive: boolean;
  shouldClose: boolean;
  closeReason?: string;
  suggestedExitPrice?: number;
  unrealizedPnlUsd: number;
  unrealizedPnlPct: number;
} {
  const isBuy = pos.side === 'BUY';
  const dir = isBuy ? 1 : -1;
  const priceDiff = (currentPrice - pos.entryPrice) * dir;
  const pctMove = pos.entryPrice > 0 ? (priceDiff / pos.entryPrice) : 0;
  const unrealizedPnlUsd = Number((pos.marginUsd * pctMove * pos.leverage).toFixed(2));
  const unrealizedPnlPct = Number((pctMove * 100 * pos.leverage).toFixed(2));

  const favorablePrice = isBuy
    ? Math.max(currentPrice, intrabar?.high ?? currentPrice)
    : Math.min(currentPrice, intrabar?.low ?? currentPrice);
  const adversePrice = isBuy
    ? Math.min(currentPrice, intrabar?.low ?? currentPrice)
    : Math.max(currentPrice, intrabar?.high ?? currentPrice);

  const initialRisk = Math.abs(pos.entryPrice - pos.initialStopLoss);
  const currentR = initialRisk > 0 ? ((favorablePrice - pos.entryPrice) * dir) / initialRisk : 0;

  let updatedStopLoss = pos.stopLoss;
  let breakevenMoved = pos.breakevenMoved;
  let trailingActive = pos.trailingActive;

  // 1. Check SL / Trailing / TP triggers against EXISTING stop BEFORE ratcheting on the same bar
  if (isBuy) {
    if (adversePrice <= updatedStopLoss) {
      // Fill at stop price unless currentPrice is strictly gapped worse on a close-only snapshot
      const fillPrice = currentPrice <= updatedStopLoss && (intrabar?.low === undefined || currentPrice < updatedStopLoss)
        ? Math.max(currentPrice, updatedStopLoss * 0.995)
        : updatedStopLoss;
      return {
        updatedStopLoss,
        breakevenMoved,
        trailingActive,
        shouldClose: true,
        closeReason: trailingActive ? 'Trailing Stop déclenché' : breakevenMoved ? 'Breakeven atteint' : 'Stop Loss atteint',
        suggestedExitPrice: Number(fillPrice.toFixed(6)),
        unrealizedPnlUsd,
        unrealizedPnlPct,
      };
    }
    if (favorablePrice >= pos.takeProfit) {
      return {
        updatedStopLoss,
        breakevenMoved,
        trailingActive,
        shouldClose: true,
        closeReason: 'Take Profit atteint',
        suggestedExitPrice: pos.takeProfit,
        unrealizedPnlUsd,
        unrealizedPnlPct,
      };
    }
  } else {
    if (adversePrice >= updatedStopLoss) {
      const fillPrice = currentPrice >= updatedStopLoss && (intrabar?.high === undefined || currentPrice > updatedStopLoss)
        ? Math.min(currentPrice, updatedStopLoss * 1.005)
        : updatedStopLoss;
      return {
        updatedStopLoss,
        breakevenMoved,
        trailingActive,
        shouldClose: true,
        closeReason: trailingActive ? 'Trailing Stop déclenché' : breakevenMoved ? 'Breakeven atteint' : 'Stop Loss atteint',
        suggestedExitPrice: Number(fillPrice.toFixed(6)),
        unrealizedPnlUsd,
        unrealizedPnlPct,
      };
    }
    if (favorablePrice <= pos.takeProfit) {
      return {
        updatedStopLoss,
        breakevenMoved,
        trailingActive,
        shouldClose: true,
        closeReason: 'Take Profit atteint',
        suggestedExitPrice: pos.takeProfit,
        unrealizedPnlUsd,
        unrealizedPnlPct,
      };
    }
  }

  // 2. Auto-Breakeven at +1.0R (asset-appropriate buffer covering realistic spread/fees)
  const isForexBe = ['EUR', 'GBP', 'JPY', 'AUD', 'CAD', 'CHF', 'NZD'].some(c => pos.pair.toUpperCase().includes(c)) && !pos.pair.toUpperCase().includes('XAU') && !pos.pair.toUpperCase().includes('XAG');
  const beBufferPct = isForexBe ? 0.00015 : (pos.pair.toUpperCase().includes('XAU') || pos.pair.toUpperCase().includes('GOLD') ? 0.0003 : 0.0006);
  if (!breakevenMoved && currentR >= 1.0) {
    const bePrice = isBuy ? pos.entryPrice * (1 + beBufferPct) : pos.entryPrice * (1 - beBufferPct);
    if ((isBuy && bePrice > updatedStopLoss) || (!isBuy && bePrice < updatedStopLoss)) {
      updatedStopLoss = Number(bePrice.toFixed(6));
      breakevenMoved = true;
    }
  }

  // 3. ATR Trailing Stop at +1.5R (never moves backwards)
  if (currentR >= 1.5 && pos.atr > 0) {
    const trailDist = Math.max(pos.atr * 0.85, pos.entryPrice * 0.0015);
    const candidateSl = isBuy ? favorablePrice - trailDist : favorablePrice + trailDist;
    if ((isBuy && candidateSl > updatedStopLoss) || (!isBuy && candidateSl < updatedStopLoss)) {
      updatedStopLoss = Number(candidateSl.toFixed(6));
      trailingActive = true;
      breakevenMoved = true;
    }
  }

  return {
    updatedStopLoss,
    breakevenMoved,
    trailingActive,
    shouldClose: false,
    unrealizedPnlUsd,
    unrealizedPnlPct,
  };
}

async function closePositionInternal(
  state: ServerAutopilotState,
  pos: ServerPosition,
  exitPrice: number,
  reason: string
): Promise<{ success: boolean; error?: string }> {
  const isBuy = pos.side === 'BUY';
  const pctMove = pos.entryPrice > 0 ? ((exitPrice - pos.entryPrice) * (isBuy ? 1 : -1)) / pos.entryPrice : 0;

  if (pos.venue === 'DEMO') {
    const upperPair = pos.pair.toUpperCase();
    const isFxFee = ['EUR', 'GBP', 'JPY', 'AUD', 'CAD', 'CHF', 'NZD'].some(c => upperPair.includes(c)) && !upperPair.includes('XAU') && !upperPair.includes('XAG');
    const feePct = isFxFee ? 0.00008 : (upperPair.includes('XAU') || upperPair.includes('GOLD') ? 0.0002 : DEMO_ROUNDTRIP_FEE_PCT);
    const grossPnl = pos.marginUsd * pctMove * pos.leverage;
    const feeUsd = pos.marginUsd * pos.leverage * feePct;
    const netPnl = grossPnl - feeUsd;
    const netPnlPct = pos.marginUsd > 0 ? (netPnl / pos.marginUsd) * 100 : 0;
    state.demoBalance = Math.max(0, Number((state.demoBalance + pos.marginUsd + netPnl).toFixed(2)));
    state.positions = state.positions.filter(p => p.id !== pos.id);
    recordClosedTradeAndTelemetry(state, pos, exitPrice, reason, netPnl, netPnlPct);
    pushLog(
      state,
      netPnl >= 0 ? 'trade' : 'warn',
      `[DEMO CLÔTURE] ${pos.side} ${pos.pair} @ ${exitPrice.toFixed(pos.entryPrice > 10 ? 2 : 5)} | ${reason} | PnL: ${netPnl >= 0 ? '+' : ''}$${netPnl.toFixed(2)} (${netPnlPct >= 0 ? '+' : ''}${netPnlPct.toFixed(2)}%)`
    );
    notifyServerAlert(
      `${netPnl >= 0 ? '✅' : '🛑'} Clôture DÉMO ${pos.side} ${pos.pair}`,
      `Motif: ${reason}\nSortie: ${exitPrice.toFixed(pos.entryPrice > 10 ? 2 : 5)}\nPnL: ${netPnl >= 0 ? '+' : ''}$${netPnl.toFixed(2)} (${netPnlPct >= 0 ? '+' : ''}${netPnlPct.toFixed(2)}%)\nWin Rate global: ${state.stats.winRatePct.toFixed(1)}% (${state.stats.wins}W/${state.stats.losses}L)`,
      netPnl >= 0 ? 0x10b981 : 0xf43f5e
    ).catch(() => {});
    return { success: true };
  }

  if (pos.venue === 'MT5' && pos.mt5Ticket) {
    try {
      const bridge = getMT5Bridge();
      const acc = await bridge.getAccountInfo();
      if (!acc.connected || acc.isSimulated) {
        return { success: false, error: 'Pont MT5 réel indisponible (fail-closed).' };
      }
      const openList = await bridge.getOpenPositions();
      const stillOpen = openList.some(p => p.ticket === pos.mt5Ticket);
      if (stillOpen) {
        const ok = await bridge.closePosition(pos.mt5Ticket);
        if (!ok) return { success: false, error: `Échec clôture ticket MT5 #${pos.mt5Ticket}.` };
      }
      const netPnl = pos.marginUsd * pctMove * pos.leverage;
      const netPnlPct = pos.marginUsd > 0 ? (netPnl / pos.marginUsd) * 100 : 0;
      state.positions = state.positions.filter(p => p.id !== pos.id);
      recordClosedTradeAndTelemetry(state, pos, exitPrice, reason, netPnl, netPnlPct);
      pushLog(state, netPnl >= 0 ? 'trade' : 'warn', `[MT5 RÉEL CLÔTURE] Ticket #${pos.mt5Ticket} (${pos.pair}) | ${reason}`);
      notifyServerAlert(
        `${netPnl >= 0 ? '✅' : '🛑'} Clôture MT5 RÉEL #${pos.mt5Ticket} (${pos.pair})`,
        `Motif: ${reason}\nSortie: ${exitPrice}\nPnL est.: ${netPnl >= 0 ? '+' : ''}$${netPnl.toFixed(2)}`,
        netPnl >= 0 ? 0x10b981 : 0xf43f5e
      ).catch(() => {});
      return { success: true };
    } catch (err: any) {
      return { success: false, error: err?.message || 'Erreur clôture MT5' };
    }
  }

  if (pos.venue === 'BINANCE') {
    const binSym = normalizeBinanceSpotSymbol(pos.pair);
    if (!binSym) return { success: false, error: `Symbole Binance invalide: ${pos.pair}` };
    const closeSide: 'BUY' | 'SELL' = pos.side === 'BUY' ? 'SELL' : 'BUY';
    const res = await executeServerBinanceOrder({
      symbol: binSym,
      side: closeSide,
      quantity: pos.quantity,
    });
    if (!res.success) {
      pushLog(state, 'error', `[BINANCE RÉEL] Échec clôture ${pos.pair}: ${res.error}`);
      return { success: false, error: res.error };
    }
    const filledExit = res.avgPrice || exitPrice;
    const realPct = pos.entryPrice > 0 ? ((filledExit - pos.entryPrice) * (isBuy ? 1 : -1)) / pos.entryPrice : 0;
    const netPnl = pos.marginUsd * realPct;
    const netPnlPct = pos.marginUsd > 0 ? (netPnl / pos.marginUsd) * 100 : 0;
    state.positions = state.positions.filter(p => p.id !== pos.id);
    recordClosedTradeAndTelemetry(state, pos, filledExit, reason, netPnl, netPnlPct);
    pushLog(state, netPnl >= 0 ? 'trade' : 'warn', `[BINANCE RÉEL CLÔTURE] ${closeSide} ${binSym} (#${res.orderId}) | ${reason} | PnL: ${netPnl >= 0 ? '+' : ''}$${netPnl.toFixed(2)}`);
    notifyServerAlert(
      `${netPnl >= 0 ? '✅' : '🛑'} Clôture BINANCE RÉEL ${binSym}`,
      `Ordre #${res.orderId} | Motif: ${reason}\nSortie: ${filledExit}\nPnL: ${netPnl >= 0 ? '+' : ''}$${netPnl.toFixed(2)} (${netPnlPct >= 0 ? '+' : ''}${netPnlPct.toFixed(2)}%)`,
      netPnl >= 0 ? 0x10b981 : 0xf43f5e
    ).catch(() => {});
    return { success: true };
  }

  return { success: false, error: `Venue inconnue: ${pos.venue}` };
}

export async function runAutopilotCycle(opts?: { force?: boolean }): Promise<ServerAutopilotState> {
  const state = loadState();
  if (g.__algotradeAutopilotRunning) return state;
  if (!state.enabled && !opts?.force) return state;

  g.__algotradeAutopilotRunning = true;
  const now = Date.now();

  try {
    state.positions = dedupeServerPositions(state.positions);
    // Reset daily PnL tracker at UTC midnight
    const todayKey = getUtcDateKey(now);
    if (state.stats.dailyDate !== todayKey) {
      state.stats.dailyDate = todayKey;
      state.stats.dailyPnlUsd = 0;
    }

    // 1. Actively manage open positions (live price, breakeven, trailing stop, SL/TP close)
    const snapshotPositions = [...state.positions];
    for (const pos of snapshotPositions) {
      const candleData = await fetchServerMarketCandles({ pair: pos.pair, timeframe: '15', limit: 5 });
      if (!candleData || candleData.candles.length === 0) continue;
      const lastBar = candleData.candles[candleData.candles.length - 1];
      const livePx = lastBar.close;
      // Only check intrabar high/low for bars that closed/opened after the position opened
      const barOpenedAfterEntry = lastBar.time * 1000 >= pos.openedAt;
      const check = evaluatePositionStops(
        pos,
        livePx,
        barOpenedAfterEntry ? { high: lastBar.high, low: lastBar.low } : undefined
      );

      const targetPos = state.positions.find(p => p.id === pos.id);
      if (!targetPos) continue;

      targetPos.currentPrice = livePx;
      targetPos.unrealizedPnlUsd = check.unrealizedPnlUsd;
      targetPos.unrealizedPnlPct = check.unrealizedPnlPct;

      if (check.updatedStopLoss !== targetPos.stopLoss || check.breakevenMoved !== targetPos.breakevenMoved) {
        targetPos.stopLoss = check.updatedStopLoss;
        targetPos.breakevenMoved = check.breakevenMoved;
        targetPos.trailingActive = check.trailingActive;
        if (targetPos.venue === 'MT5' && targetPos.mt5Ticket) {
          getMT5Bridge().modifyOrder(targetPos.mt5Ticket, targetPos.stopLoss, targetPos.takeProfit).catch(() => {});
        }
        pushLog(
          state,
          'info',
          `[PROTECTION ${targetPos.trailingActive ? 'TRAILING' : 'BREAKEVEN'}] ${targetPos.pair} SL déplacé → ${targetPos.stopLoss.toFixed(targetPos.entryPrice > 10 ? 2 : 5)}`
        );
        notifyServerAlert(
          `🛡️ Protection ${targetPos.trailingActive ? 'Trailing ATR' : 'Breakeven'} • ${targetPos.pair}`,
          `Stop Loss déplacé → ${targetPos.stopLoss.toFixed(targetPos.entryPrice > 10 ? 2 : 5)} (${targetPos.venue})`,
          0x06b6d4
        ).catch(() => {});
      }

      if (check.shouldClose && check.closeReason) {
        await closePositionInternal(state, targetPos, check.suggestedExitPrice ?? livePx, check.closeReason);
      }
    }

    // 2. Daily Loss Circuit Breaker
    const capitalRef = state.mode === 'DEMO' ? Math.max(100, state.demoBalance) : 1000;
    const maxDailyLoss = -(capitalRef * (state.dailyLossLimitPct / 100));
    const circuitTripped = state.stats.dailyPnlUsd <= maxDailyLoss;

    if (circuitTripped) {
      if (state.stats.lastCircuitAlertDate !== todayKey) {
        state.stats.lastCircuitAlertDate = todayKey;
        notifyServerAlert(
          '🚨 Circuit-Breaker Journalier Déclenché',
          `Perte journalière (${state.stats.dailyPnlUsd.toFixed(2)}$) ≤ limite (${maxDailyLoss.toFixed(2)}$). Nouvelles entrées suspendues jusqu’à demain UTC.`,
          0xf43f5e
        ).catch(() => {});
      }
      pushLog(
        state,
        'warn',
        `[CIRCUIT BREAKER] Perte journalière (${state.stats.dailyPnlUsd.toFixed(2)}$) ≤ limite (${maxDailyLoss.toFixed(2)}$). Nouvelles entrées suspendues jusqu’à demain UTC.`
      );
    }

    // 3. Scan watchlist and open high-conviction trades
    if ((state.enabled || opts?.force) && !circuitTripped && state.positions.length < state.maxConcurrentPositions) {
      const intelSnapshot = await getMarketIntelligenceSnapshot();
      const venues = state.mode === 'REAL' ? await getServerVenueReadiness() : null;
      const scanNotes: string[] = [];
      let openedInCycle = 0;

      for (const rawPair of state.watchlist) {
        if (state.positions.length >= state.maxConcurrentPositions) break;
        const pair = normalizeMarketPair(rawPair);
        if (state.positions.some(p => normalizeMarketPair(p.pair) === pair)) {
          scanNotes.push(`${pair}: ouvert`);
          continue;
        }

        const learningProfile = getStrategyLearningProfile(state.strategy, pair, state.telemetry, Date.now());
        if (learningProfile.isOnCooldown) {
          pushLog(state, 'warn', `[APPRENTISSAGE COOLDOWN] ${pair} ignoré : ${learningProfile.cooldownReason}`);
          scanNotes.push(`${pair}: cooldown`);
          continue;
        }

        const marketIntel = evaluateSymbolIntelligence(pair, intelSnapshot, Date.now());
        if (marketIntel.eventBlackout) {
          const evNames = marketIntel.blackoutEvents.map(e => `${e.country} ${e.title}`).join(', ');
          pushLog(state, 'info', `[BLACKOUT ÉCO] ${pair} gelé (±30m autour de: ${evNames})`);
          scanNotes.push(`${pair}: blackout`);
          continue;
        }

        const [c15, c60] = await Promise.all([
          fetchServerMarketCandles({ pair, timeframe: '15', limit: 120 }),
          fetchServerMarketCandles({ pair, timeframe: '60', limit: 60 }),
        ]);
        if (!c15 || c15.candles.length < 30) {
          scanNotes.push(`${pair}: sans données`);
          continue;
        }
        const lastBarTsMs = c15.candles[c15.candles.length - 1].time * 1000;
        const maxBarAgeMs = isCryptoPair(pair) ? 45 * 60 * 1000 : 90 * 60 * 1000;
        if (now - lastBarTsMs > maxBarAgeMs) {
          scanNotes.push(`${pair}: marché fermé`);
          continue;
        }

        const sig = evaluateStrategySignal(state.strategy, c15.candles, pair, { marketIntel, learningProfile });
        if (sig.signal === 'NEUTRAL' || sig.conviction < 0.72) {
          const shortReason = sig.signal !== 'NEUTRAL'
            ? `${sig.signal} ${(sig.conviction * 100).toFixed(0)}% (<72%)`
            : (sig.reason || 'NEUTRAL').replace(/Sideways market filtered \(|\)/g, '').slice(0, 28);
          scanNotes.push(`${pair}: ${shortReason}`);
          continue;
        }

        // Multi-timeframe H1 trend confirmation (EMA 20 vs EMA 50)
        if (c60 && c60.candles.length >= 25) {
          const h1Closes = c60.candles.map(c => c.close);
          const h1Last = h1Closes[h1Closes.length - 1];
          const h1Ema20 = computeEma(h1Closes, 20);
          const h1Ema50 = computeEma(h1Closes, 50);
          if (sig.signal === 'BUY' && h1Last < h1Ema50 && h1Ema20 < h1Ema50) {
            pushLog(state, 'info', `[FILTRE H1] BUY ${pair} filtré (tendance 1h baissière EMA20 < EMA50)`);
            scanNotes.push(`${pair}: filtre H1`);
            continue;
          }
          if (sig.signal === 'SELL' && h1Last > h1Ema50 && h1Ema20 > h1Ema50) {
            pushLog(state, 'info', `[FILTRE H1] SELL ${pair} filtré (tendance 1h haussière EMA20 > EMA50)`);
            scanNotes.push(`${pair}: filtre H1`);
            continue;
          }
        }

        // Position sizing (ATR/volatility-based + adaptive learning multiplier)
        const baseCapital = state.mode === 'DEMO' ? state.demoBalance : (venues?.mt5Live ? venues.mt5Balance : 500);
        const leverage = isCryptoPair(pair) ? 3 : 10;
        const assetClass: 'CRYPTO' | 'FOREX' | 'COMMODITY' =
          pair.includes('XAU') || pair.includes('GOLD') || pair.includes('SILVER') || pair.includes('OIL')
            ? 'COMMODITY'
            : isCryptoPair(pair)
              ? 'CRYPTO'
              : 'FOREX';
        const maxNotional = baseCapital * 0.60;
        const maxMargin = baseCapital * 0.20;
        // Strict risk-budget cap: never risk more than riskPerTradePct of account capital per trade
        const stopPct = sig.entryPrice > 0 ? Math.abs(sig.entryPrice - sig.stopLoss) / sig.entryPrice : 0.015;
        const riskBudgetUsd = baseCapital * (state.riskPerTradePct / 100) * learningProfile.sizeMultiplier;
        const unitSize = calculateVolatilityPositionSize({
          accountCapital: baseCapital,
          riskPercentage: state.riskPerTradePct / 100,
          entryPrice: sig.entryPrice,
          stopLossPrice: sig.stopLoss,
          assetClass,
          atr: sig.atr,
        });
        // FOREX calculateVolatilityPositionSize returns standard lots (1 lot = 100,000 units)
        const baseNotional = assetClass === 'FOREX' ? unitSize * 100_000 : unitSize * sig.entryPrice;
        const riskCappedNotional = stopPct > 0 ? riskBudgetUsd / stopPct : maxNotional;
        const targetNotional = Math.min(maxNotional, Math.max(25, Math.min(baseNotional * learningProfile.sizeMultiplier, riskCappedNotional)));
        const marginUsd = Math.max(25, Math.min(maxMargin, Number((targetNotional / leverage).toFixed(2))));

        if (state.mode === 'DEMO') {
          if (state.demoBalance < marginUsd || marginUsd < 25) continue;
          state.demoBalance = Number((state.demoBalance - marginUsd).toFixed(2));
          const pos: ServerPosition = {
            id: `srv_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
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
            quantity: Number(((marginUsd * leverage) / sig.entryPrice).toFixed(6)),
            leverage,
            venue: 'DEMO',
            strategy: state.strategy,
            reason: sig.reason || 'Confluence quantitative validée',
            intelBias: marketIntel.bias,
            openedAt: Date.now(),
            unrealizedPnlUsd: 0,
            unrealizedPnlPct: 0,
          };
          state.positions.push(pos);
          openedInCycle += 1;
          pushLog(
            state,
            'trade',
            `[DEMO OUVERTURE] ${pos.side} ${pair} @ ${pos.entryPrice.toFixed(pos.entryPrice > 10 ? 2 : 5)} | Marge $${marginUsd.toFixed(2)} (x${leverage}) | Conv ${(sig.conviction * 100).toFixed(0)}% | News ${marketIntel.bias} (${marketIntel.sentimentScore >= 0 ? '+' : ''}${marketIntel.sentimentScore}) | Learn x${learningProfile.sizeMultiplier.toFixed(2)}`
          );
          notifyServerAlert(
            `🚀 Ouverture DÉMO ${pos.side} ${pair}`,
            `Entrée: ${pos.entryPrice.toFixed(pos.entryPrice > 10 ? 2 : 5)}\nSL: ${pos.stopLoss.toFixed(pos.entryPrice > 10 ? 2 : 5)} | TP: ${pos.takeProfit.toFixed(pos.entryPrice > 10 ? 2 : 5)}\nMarge: $${marginUsd.toFixed(2)} (x${leverage})\nNews: ${marketIntel.bias} (${marketIntel.sentimentScore >= 0 ? '+' : ''}${marketIntel.sentimentScore})`,
            0xc2ff0c
          ).catch(() => {});
        } else if (venues) {
          // Strict REAL mode routing: Spot Binance (BUY only) or MT5 Live Bridge (BUY/SELL)
          if (isCryptoPair(pair) && venues.binanceServerConfigured) {
            if (sig.signal === 'SELL') {
              pushLog(state, 'info', `[BINANCE SPOT] Signal SELL sur ${pair} ignoré (Spot = achats longs uniquement).`);
              continue;
            }
            const binSym = normalizeBinanceSpotSymbol(pair);
            if (!binSym) continue;
            const quoteQty = Math.max(12, Math.min(250, marginUsd));
            const res = await executeServerBinanceOrder({ symbol: binSym, side: 'BUY', quoteOrderQty: quoteQty });
            if (!res.success) {
              pushLog(state, 'error', `[BINANCE RÉEL] Rejet BUY ${binSym}: ${res.error}`);
              continue;
            }
            const fillPx = res.avgPrice || sig.entryPrice;
            state.positions.push({
              id: `bin_${res.orderId || Date.now()}`,
              pair,
              side: 'BUY',
              entryPrice: fillPx,
              currentPrice: fillPx,
              initialStopLoss: sig.stopLoss,
              stopLoss: sig.stopLoss,
              takeProfit: sig.takeProfit,
              atr: sig.atr || fillPx * 0.01,
              breakevenMoved: false,
              trailingActive: false,
              marginUsd: quoteQty,
              quantity: res.executedQty || Number((quoteQty / fillPx).toFixed(6)),
              leverage: 1,
              venue: 'BINANCE',
              binanceOrderId: res.orderId,
              strategy: state.strategy,
              reason: sig.reason || 'Confluence Binance Spot',
              intelBias: marketIntel.bias,
              openedAt: Date.now(),
              unrealizedPnlUsd: 0,
              unrealizedPnlPct: 0,
            });
            pushLog(state, 'trade', `[BINANCE RÉEL] BUY ${binSym} #$${res.orderId} @ ${fillPx.toFixed(2)} ($${quoteQty.toFixed(2)})`);
            notifyServerAlert(
              `🚀 Ouverture BINANCE RÉEL BUY ${binSym}`,
              `Ordre #${res.orderId}\nEntrée: ${fillPx.toFixed(2)} | Montant: $${quoteQty.toFixed(2)}\nSL: ${sig.stopLoss.toFixed(2)} | TP: ${sig.takeProfit.toFixed(2)}`,
              0x10b981
            ).catch(() => {});
          } else if (venues.mt5Live) {
            const bridge = getMT5Bridge();
            const mt5Sym = normalizeMt5Symbol(pair);
            const lots = Math.max(0.01, Math.min(0.5, Number(((marginUsd * 0.0005)).toFixed(2))));
            const res = await bridge.placeOrder({
              symbol: mt5Sym,
              type: sig.signal,
              lots,
              price: sig.entryPrice,
              stopLoss: sig.stopLoss,
              takeProfit: sig.takeProfit,
              comment: 'AlgoTrade24x7',
            });
            if (!res.success || res.isSimulated) {
              pushLog(state, 'error', `[MT5 RÉEL] Rejet ${sig.signal} ${mt5Sym}: ${res.error || 'Mode simulé refusé'}`);
              continue;
            }
            const fillPx = res.price || sig.entryPrice;
            state.positions.push({
              id: `mt5_${res.ticket}`,
              pair,
              side: sig.signal,
              entryPrice: fillPx,
              currentPrice: fillPx,
              initialStopLoss: sig.stopLoss,
              stopLoss: sig.stopLoss,
              takeProfit: sig.takeProfit,
              atr: sig.atr || fillPx * 0.005,
              breakevenMoved: false,
              trailingActive: false,
              marginUsd,
              quantity: res.lots || lots,
              leverage,
              venue: 'MT5',
              mt5Ticket: res.ticket,
              strategy: state.strategy,
              reason: sig.reason || 'Confluence MT5 Live',
              intelBias: marketIntel.bias,
              openedAt: Date.now(),
              unrealizedPnlUsd: 0,
              unrealizedPnlPct: 0,
            });
            pushLog(state, 'trade', `[MT5 RÉEL] ${sig.signal} ${mt5Sym} #${res.ticket} (${lots} lots) @ ${fillPx}`);
            notifyServerAlert(
              `🚀 Ouverture MT5 RÉEL ${sig.signal} ${mt5Sym}`,
              `Ticket #${res.ticket} (${lots} lots)\nEntrée: ${fillPx}\nSL: ${sig.stopLoss} | TP: ${sig.takeProfit}`,
              0x10b981
            ).catch(() => {});
          } else {
            pushLog(state, 'warn', `[MODE RÉEL] ${pair} ignoré : aucune passerelle serveur active (configurez BINANCE_API_KEY/SECRET ou MT5_BRIDGE_URL).`);
          }
        }
      }

      const nextCycle = state.stats.cyclesCompleted + 1;
      if (openedInCycle === 0 && scanNotes.length > 0 && (opts?.force || state.logs.length === 0 || nextCycle % 10 === 0)) {
        const fgLabel = intelSnapshot.fearGreed ? ` | F&G ${intelSnapshot.fearGreed.value}` : '';
        pushLog(state, 'info', `[SCAN #${nextCycle}] ${state.strategy}${fgLabel} | ${scanNotes.join(' • ')}`);
      }
    }

    state.stats.cyclesCompleted += 1;
    state.stats.lastScanAt = Date.now();
    state.stats.nextScanAt = Date.now() + SCAN_INTERVAL_MS;
    saveState(state);
    return state;
  } finally {
    g.__algotradeAutopilotRunning = false;
  }
}

export function getAutopilotState(): ServerAutopilotState {
  return loadState();
}

export function getAutopilotLearningSummary(): LearningTelemetrySummary {
  const state = loadState();
  return getLearningTelemetrySummary(state.telemetry);
}

export function toggleAutopilot(enabled: boolean): ServerAutopilotState {
  const state = loadState();
  state.enabled = enabled;
  pushLog(state, 'info', enabled ? '[SYSTÈME] Moteur Autopilot 24/7 ACTIVÉ.' : '[SYSTÈME] Moteur Autopilot 24/7 mis en PAUSE.');
  saveState(state);
  return state;
}

export async function configureAutopilot(patch: {
  mode?: 'DEMO' | 'REAL';
  strategy?: string;
  watchlist?: string[];
  riskPerTradePct?: number;
  maxConcurrentPositions?: number;
  dailyLossLimitPct?: number;
}): Promise<{ success: boolean; state: ServerAutopilotState; error?: string }> {
  const state = loadState();

  if (patch.mode === 'REAL') {
    const venues = await getServerVenueReadiness();
    if (!venues.mt5Live && !venues.binanceServerConfigured) {
      return {
        success: false,
        state,
        error:
          'Impossible d’activer le mode RÉEL 24/7 : aucune passerelle serveur active. Configurez BINANCE_API_KEY/BINANCE_API_SECRET et/ou MT5_BRIDGE_URL/MT5_BRIDGE_API_KEY dans les variables d’environnement.',
      };
    }
    state.mode = 'REAL';
    pushLog(state, 'warn', `[SYSTÈME] Passage en mode RÉEL 24/7 (MT5=${venues.mt5Live ? 'LIVE' : 'OFF'}, Binance=${venues.binanceServerConfigured ? venues.binanceRegion : 'OFF'}).`);
  } else if (patch.mode === 'DEMO') {
    state.mode = 'DEMO';
    pushLog(state, 'info', '[SYSTÈME] Retour en mode DÉMO 24/7.');
  }

  if (patch.strategy && (VALID_STRATEGIES as readonly string[]).includes(patch.strategy)) {
    state.strategy = patch.strategy as StrategyName;
  }
  if (Array.isArray(patch.watchlist) && patch.watchlist.length > 0) {
    state.watchlist = Array.from(new Set(patch.watchlist.map(normalizeMarketPair).filter(Boolean))).slice(0, 12);
  }
  if (typeof patch.riskPerTradePct === 'number' && Number.isFinite(patch.riskPerTradePct)) {
    state.riskPerTradePct = Math.max(0.25, Math.min(3.0, patch.riskPerTradePct));
  }
  if (typeof patch.maxConcurrentPositions === 'number' && Number.isFinite(patch.maxConcurrentPositions)) {
    state.maxConcurrentPositions = Math.max(1, Math.min(6, Math.round(patch.maxConcurrentPositions)));
  }
  if (typeof patch.dailyLossLimitPct === 'number' && Number.isFinite(patch.dailyLossLimitPct)) {
    state.dailyLossLimitPct = Math.max(1.0, Math.min(15.0, patch.dailyLossLimitPct));
  }

  saveState(state);
  return { success: true, state };
}

export async function closeAutopilotPosition(positionId: string): Promise<{ success: boolean; state: ServerAutopilotState; error?: string }> {
  const state = loadState();
  const pos = state.positions.find(p => p.id === positionId);
  if (!pos) {
    return { success: false, state, error: 'Position introuvable.' };
  }
  const candleData = await fetchServerMarketCandles({ pair: pos.pair, timeframe: '15', limit: 5 });
  const exitPx = candleData?.candles?.length ? candleData.candles[candleData.candles.length - 1].close : pos.currentPrice || pos.entryPrice;
  const res = await closePositionInternal(state, pos, exitPx, 'Clôture manuelle');
  saveState(state);
  return { success: res.success, state, error: res.error };
}

export function resetAutopilotDemo(): ServerAutopilotState {
  const state = loadState();
  state.mode = 'DEMO';
  state.demoBalance = 10000;
  state.positions = state.positions.filter(p => p.venue !== 'DEMO');
  state.closedTrades = state.closedTrades.filter(t => t.mode !== 'DEMO');
  state.stats.dailyPnlUsd = 0;
  state.stats.dailyDate = getUtcDateKey();
  recomputeStats(state);
  // Keep state.telemetry so AI learning is preserved!
  pushLog(state, 'info', '[SYSTÈME] Compte DÉMO 24/7 réinitialisé à $10,000 (apprentissage IA conservé).');
  saveState(state);
  return state;
}

export function exportAutopilotBackup(): ServerAutopilotBackup {
  return {
    exportedAt: new Date().toISOString(),
    version: 1,
    state: loadState(),
  };
}

/**
 * Safely validates and restores an exported Autopilot backup.
 * Always forces mode='DEMO' on import to prevent silent switch to REAL mode from an external file.
 */
export function importAutopilotBackup(raw: unknown): { success: boolean; state: ServerAutopilotState; error?: string } {
  const current = loadState();
  if (!raw || typeof raw !== 'object') {
    return { success: false, state: current, error: 'Fichier de sauvegarde JSON invalide.' };
  }

  const candidate = (raw as any).state && typeof (raw as any).state === 'object' ? (raw as any).state : (raw as any);
  const demoBalance = Number(candidate.demoBalance);
  if (!Number.isFinite(demoBalance) || demoBalance < 0) {
    return { success: false, state: current, error: 'Champ demoBalance manquant ou invalide.' };
  }
  if (!Array.isArray(candidate.watchlist) || candidate.watchlist.length === 0) {
    return { success: false, state: current, error: 'Champ watchlist manquant ou vide.' };
  }
  if (!Array.isArray(candidate.closedTrades) || !Array.isArray(candidate.telemetry)) {
    return { success: false, state: current, error: 'Champs closedTrades / telemetry invalides.' };
  }

  const def = createDefaultState();
  const safeStrategy: StrategyName = (VALID_STRATEGIES as readonly string[]).includes(candidate.strategy)
    ? (candidate.strategy as StrategyName)
    : def.strategy;
  const safeWatchlist: string[] = Array.from(
    new Set(
      (candidate.watchlist as unknown[])
        .map((p: unknown) => normalizeMarketPair(String(p || '')))
        .filter((p): p is string => Boolean(p))
    )
  ).slice(0, 12);

  const restored: ServerAutopilotState = {
    ...def,
    enabled: Boolean(candidate.enabled ?? def.enabled),
    mode: 'DEMO', // Safety: never switch to REAL from imported file
    strategy: safeStrategy,
    watchlist: safeWatchlist.length > 0 ? safeWatchlist : def.watchlist,
    demoBalance: Number(demoBalance.toFixed(2)),
    riskPerTradePct: Math.max(0.25, Math.min(3.0, Number(candidate.riskPerTradePct ?? def.riskPerTradePct) || def.riskPerTradePct)),
    maxConcurrentPositions: Math.max(1, Math.min(6, Math.round(Number(candidate.maxConcurrentPositions ?? def.maxConcurrentPositions) || def.maxConcurrentPositions))),
    dailyLossLimitPct: Math.max(1.0, Math.min(15.0, Number(candidate.dailyLossLimitPct ?? def.dailyLossLimitPct) || def.dailyLossLimitPct)),
    positions: Array.isArray(candidate.positions) ? dedupeServerPositions(candidate.positions) : [],
    closedTrades: candidate.closedTrades.filter((t: any) => t && typeof t.id === 'string' && typeof t.pair === 'string').slice(0, 200),
    telemetry: candidate.telemetry.filter((ev: any) => ev && typeof ev.symbol === 'string' && typeof ev.type === 'string').slice(0, 200),
    logs: Array.isArray(candidate.logs) ? candidate.logs.filter((l: any) => l && typeof l.message === 'string').slice(0, 120) : [],
    stats: { ...def.stats, ...(candidate.stats && typeof candidate.stats === 'object' ? candidate.stats : {}) },
  };

  recomputeStats(restored);
  pushLog(
    restored,
    'info',
    `[SYSTÈME] Sauvegarde importée (${restored.closedTrades.length} trades, ${restored.telemetry.length} événements IA, mode forcé DÉMO).`
  );
  saveState(restored);
  return { success: true, state: restored };
}

export function ensureAutopilotSchedulerStarted(): void {
  if (g.__algotradeAutopilotTimer) return;
  loadState();
  hydrateAutopilotFromCloudOnce().catch(() => {});

  const bootTimeout = setTimeout(() => {
    runAutopilotCycle().catch((err) => {
      console.error('[Autopilot 24/7] Initial cycle error:', err?.message || err);
    });
  }, INITIAL_BOOT_DELAY_MS);
  bootTimeout.unref?.();
  g.__algotradeAutopilotBootTimeout = bootTimeout;

  const timer = setInterval(() => {
    runAutopilotCycle().catch((err) => {
      console.error('[Autopilot 24/7] Scheduled cycle error:', err?.message || err);
    });
  }, SCAN_INTERVAL_MS);
  timer.unref?.();
  g.__algotradeAutopilotTimer = timer;
}
