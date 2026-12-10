/**
 * Real Execution Router (MT5 Live Bridge + Binance Spot REST)
 * Strictly fail-closed:
 * - Refuses to accept SimulatedMT5Bridge fills in REAL mode (`isSimulated === true` -> rejected).
 * - Routes MT5 orders exclusively through the server proxy `/api/mt5` (where MT5_BRIDGE_URL & MT5_BRIDGE_API_KEY live).
 * - Routes Binance Spot orders exclusively through `/api/binance` with server-side HMAC-SHA256 signing.
 */

import { getBinanceAgentConfig } from '@/services/binanceMcpService';

export interface LiveMt5Status {
  liveReady: boolean;
  isSimulated: boolean;
  balance: number;
  equity: number;
  currency: string;
  error?: string;
}

export interface RealMt5OrderParams {
  symbol: string;
  type: 'BUY' | 'SELL';
  lots: number;
  price?: number;
  stopLoss?: number;
  takeProfit?: number;
  comment?: string;
}

export interface RealMt5OrderResult {
  success: boolean;
  ticket?: number;
  price?: number;
  lots?: number;
  isSimulated?: boolean;
  error?: string;
}

export interface RealBinanceOrderResult {
  success: boolean;
  orderId?: string;
  executedQty?: number;
  avgPrice?: number;
  error?: string;
}

const MT5_SYMBOL_MAP: Record<string, string> = {
  GOLD: 'XAUUSD',
  SILVER: 'XAGUSD',
  OIL: 'USOIL',
};

export function normalizeMt5Symbol(pair: string): string {
  const clean = pair
    .trim()
    .toUpperCase()
    .replace(/^FX:/, '')
    .replace(/\//g, '')
    .replace('=X', '')
    .replace('=F', '')
    .replace('-USD', '');
  return MT5_SYMBOL_MAP[clean] || clean;
}

export function normalizeBinanceSpotSymbol(pair: string): string | null {
  const clean = pair
    .trim()
    .toUpperCase()
    .replace(/^FX:/, '')
    .replace(/^SOL:/, '')
    .replace(/\//g, '')
    .replace('-USD', '')
    .replace('USDT', '');
  const SUPPORTED = new Set(['BTC', 'ETH', 'SOL', 'BNB', 'XRP', 'ADA', 'DOGE', 'LINK', 'AVAX']);
  if (!SUPPORTED.has(clean)) return null;
  return `${clean}USDT`;
}

export function hasConfiguredBinanceKeys(): boolean {
  if (typeof window === 'undefined') return false;
  const cfg = getBinanceAgentConfig();
  return Boolean(cfg.apiKey && cfg.apiKey.trim().length >= 16 && cfg.apiSecret && cfg.apiSecret.trim().length >= 16);
}

/**
 * Checks `/api/mt5` on the server to determine whether a LIVE (non-simulated) MT5 bridge is active.
 */
export async function fetchLiveMt5Status(): Promise<LiveMt5Status> {
  try {
    const res = await fetch('/api/mt5', { cache: 'no-store' });
    if (!res.ok) {
      return { liveReady: false, isSimulated: true, balance: 0, equity: 0, currency: 'USD', error: `HTTP ${res.status}` };
    }
    const data = await res.json();
    const acc = data?.account;
    const isSimulated = Boolean(acc?.isSimulated ?? true);
    const connected = Boolean(acc?.connected);
    return {
      liveReady: Boolean(data?.success && connected && !isSimulated),
      isSimulated,
      balance: Number(acc?.balance ?? 0),
      equity: Number(acc?.equity ?? 0),
      currency: String(acc?.currency || 'USD'),
    };
  } catch (err: any) {
    return {
      liveReady: false,
      isSimulated: true,
      balance: 0,
      equity: 0,
      currency: 'USD',
      error: err?.message || 'MT5 status unreachable',
    };
  }
}

/**
 * Sends a REAL order to MetaTrader 5 via `/api/mt5`.
 * Strictly fail-closed: rejects simulated fills in REAL mode.
 */
export async function placeRealMt5Order(params: RealMt5OrderParams): Promise<RealMt5OrderResult> {
  try {
    const mt5Symbol = normalizeMt5Symbol(params.symbol);
    const res = await fetch('/api/mt5', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      cache: 'no-store',
      body: JSON.stringify({
        action: 'order',
        symbol: mt5Symbol,
        type: params.type,
        lots: Math.max(0.01, Number(params.lots.toFixed(2))),
        price: params.price,
        stopLoss: params.stopLoss,
        takeProfit: params.takeProfit,
        comment: (params.comment || 'AlgoTrade-REAL').slice(0, 31),
      }),
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data?.success) {
      return {
        success: false,
        error: data?.error || `Ordre MT5 rejeté (HTTP ${res.status})`,
      };
    }

    if (data.isSimulated === true) {
      return {
        success: false,
        isSimulated: true,
        error: 'MT5_BRIDGE_URL non configuré sur le serveur (pont en mode simulé). Ordre réel refusé (fail-closed).',
      };
    }

    return {
      success: true,
      ticket: Number(data.ticket),
      price: Number(data.price ?? params.price ?? 0),
      lots: Number(data.lots ?? params.lots),
      isSimulated: false,
    };
  } catch (err: any) {
    return {
      success: false,
      error: err?.message || 'Erreur réseau vers /api/mt5',
    };
  }
}

/**
 * Closes a REAL open MT5 position by ticket via `/api/mt5`.
 */
export async function closeRealMt5Position(ticket: number): Promise<{ success: boolean; error?: string }> {
  try {
    const status = await fetchLiveMt5Status();
    if (!status.liveReady) {
      return {
        success: false,
        error: 'Pont MT5 réel indisponible ou simulé : impossible de confirmer la clôture réelle.',
      };
    }

    const res = await fetch('/api/mt5', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      cache: 'no-store',
      body: JSON.stringify({ action: 'close', ticket }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data?.success) {
      return { success: false, error: data?.error || `Clôture MT5 refusée (HTTP ${res.status})` };
    }
    return { success: true };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Erreur réseau clôture MT5' };
  }
}

/**
 * Sends a REAL Binance Spot MARKET order via `/api/binance` using saved Binance API credentials.
 */
export async function placeRealBinanceOrder(params: {
  pair: string;
  side: 'BUY' | 'SELL';
  quoteOrderQty?: number;
  quantity?: number;
}): Promise<RealBinanceOrderResult> {
  const cfg = getBinanceAgentConfig();
  if (!cfg.apiKey || !cfg.apiSecret) {
    return { success: false, error: 'Clés API Binance non configurées dans Paramètres / CEX.' };
  }
  const symbol = normalizeBinanceSpotSymbol(params.pair);
  if (!symbol) {
    return { success: false, error: `Paire ${params.pair} non supportée sur Binance Spot.` };
  }

  try {
    const res = await fetch('/api/binance', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      cache: 'no-store',
      body: JSON.stringify({
        action: 'place_order',
        apiKey: cfg.apiKey.trim(),
        apiSecret: cfg.apiSecret.trim(),
        isTestnet: Boolean(cfg.isTestnet),
        region: cfg.region || (cfg.isTestnet ? 'TESTNET' : 'GLOBAL'),
        order: {
          symbol,
          side: params.side,
          type: 'MARKET',
          ...(params.quoteOrderQty ? { quoteOrderQty: Number(params.quoteOrderQty.toFixed(2)) } : {}),
          ...(params.quantity ? { quantity: Number(params.quantity.toFixed(6)) } : {}),
        },
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data?.success) {
      return { success: false, error: data?.error || `Ordre Binance rejeté (HTTP ${res.status})` };
    }
    return {
      success: true,
      orderId: String(data.order?.orderId || data.orderId || `bin_${Date.now()}`),
      executedQty: Number(data.order?.executedQty ?? data.executedQty ?? 0),
      avgPrice: Number(data.order?.price ?? data.avgPrice ?? 0),
    };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Erreur réseau vers /api/binance' };
  }
}
