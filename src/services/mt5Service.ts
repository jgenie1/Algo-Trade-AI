/**
 * MetaTrader 5 (MT5) Service Adapter
 * Provides unified interface for MT5 order execution, account telemetry, and position management.
 * In production, interfaces with the Python FastAPI sidecar (scripts/mt5_bridge.py).
 * In CI/development, seamlessly executes through the headless SimulatedMT5Bridge.
 */

export interface MT5AccountInfo {
  balance: number;
  equity: number;
  margin: number;
  freeMargin: number;
  connected: boolean;
  isSimulated?: boolean;
  currency?: string;
}

export interface MT5OrderRequest {
  symbol: string;
  type: 'BUY' | 'SELL';
  lots: number;
  price?: number;
  stopLoss?: number;
  takeProfit?: number;
  comment?: string;
}

export interface MT5OrderResult {
  success: boolean;
  ticket?: number;
  price?: number;
  lots?: number;
  error?: string;
  isSimulated?: boolean;
}

export interface MT5Position {
  ticket: number;
  symbol: string;
  type: 'BUY' | 'SELL';
  lots: number;
  openPrice: number;
  currentPrice: number;
  stopLoss?: number;
  takeProfit?: number;
  profit: number;
  openTime: number;
}

export interface IMT5Bridge {
  connect(): Promise<boolean>;
  getAccountInfo(): Promise<MT5AccountInfo>;
  placeOrder(order: MT5OrderRequest): Promise<MT5OrderResult>;
  closePosition(ticket: number): Promise<boolean>;
  getOpenPositions(): Promise<MT5Position[]>;
  modifyOrder(ticket: number, stopLoss: number, takeProfit: number): Promise<boolean>;
  reset?(): Promise<boolean>;
}

class SimulatedMT5Bridge implements IMT5Bridge {
  private balance: number = 10000.0;
  private ticketSeq: number = 100000;
  private positions: Map<number, MT5Position> = new Map();
  private isConnected: boolean = true;

  async connect(): Promise<boolean> {
    this.isConnected = true;
    return true;
  }

  async getAccountInfo(): Promise<MT5AccountInfo> {
    let openPnL = 0;
    let margin = 0;
    for (const pos of this.positions.values()) {
      openPnL += pos.profit;
      margin += pos.lots * 1000;
    }
    const equity = this.balance + openPnL;
    return {
      balance: this.balance,
      equity: equity,
      margin: margin,
      freeMargin: Math.max(0, equity - margin),
      connected: this.isConnected,
      isSimulated: true,
      currency: 'USD',
    };
  }

  async placeOrder(order: MT5OrderRequest): Promise<MT5OrderResult> {
    if (!this.isConnected) {
      return { success: false, error: 'MT5 Bridge is disconnected' };
    }
    if (!order.symbol) {
      return { success: false, error: 'Symbol is required' };
    }
    if (order.lots <= 0) {
      return { success: false, error: 'Lots must be greater than 0' };
    }
    if (order.lots > 1000) {
      return { success: false, error: 'Lot size exceeds maximum allowable position (max 1000 lots)' };
    }

    this.ticketSeq += 1;
    const ticket = this.ticketSeq;
    const fillPrice = order.price || (order.symbol.includes('EUR') ? 1.0850 : order.symbol.includes('XAU') ? 2725.0 : 100.0);

    const position: MT5Position = {
      ticket,
      symbol: order.symbol,
      type: order.type,
      lots: order.lots,
      openPrice: fillPrice,
      currentPrice: fillPrice,
      stopLoss: order.stopLoss,
      takeProfit: order.takeProfit,
      profit: 0.0,
      openTime: Date.now(),
    };

    this.positions.set(ticket, position);

    return {
      success: true,
      ticket,
      price: fillPrice,
      lots: order.lots,
      isSimulated: true,
    };
  }

  async closePosition(ticket: number): Promise<boolean> {
    if (!this.positions.has(ticket)) {
      return false;
    }
    const pos = this.positions.get(ticket)!;
    this.balance += pos.profit;
    this.positions.delete(ticket);
    return true;
  }

  async getOpenPositions(): Promise<MT5Position[]> {
    return Array.from(this.positions.values());
  }

  async modifyOrder(ticket: number, stopLoss: number, takeProfit: number): Promise<boolean> {
    if (stopLoss < 0 || takeProfit < 0) {
      return false;
    }
    if (!this.positions.has(ticket)) {
      return false;
    }
    const pos = this.positions.get(ticket)!;
    pos.stopLoss = stopLoss;
    pos.takeProfit = takeProfit;
    return true;
  }

  async reset(): Promise<boolean> {
    this.balance = 10000.0;
    this.positions.clear();
    return true;
  }
}

/**
 * Live HTTP Bridge to external MetaTrader 5 sidecar / cloud bridge.
 * Activated automatically when MT5_BRIDGE_URL is configured in environment variables.
 * Strictly fail-closed: never fabricates fills if the remote MT5 bridge rejects or times out.
 */
class HttpMT5Bridge implements IMT5Bridge {
  private baseUrl: string;
  private apiKey: string;

  constructor(baseUrl: string, apiKey: string = '') {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.apiKey = apiKey.trim();
  }

  private headers(): Record<string, string> {
    const h: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    };
    if (this.apiKey) {
      h['Authorization'] = `Bearer ${this.apiKey}`;
      h['X-API-Key'] = this.apiKey;
      h['auth-token'] = this.apiKey;
    }
    return h;
  }

  async connect(): Promise<boolean> {
    try {
      const res = await fetch(`${this.baseUrl}/health`, {
        headers: this.headers(),
        cache: 'no-store',
        signal: AbortSignal.timeout(6000),
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  async getAccountInfo(): Promise<MT5AccountInfo> {
    const res = await fetch(`${this.baseUrl}/account`, {
      headers: this.headers(),
      cache: 'no-store',
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      throw new Error(`MT5 Bridge /account failed (HTTP ${res.status})`);
    }
    const data = await res.json();
    return {
      balance: Number(data.balance ?? 0),
      equity: Number(data.equity ?? data.balance ?? 0),
      margin: Number(data.margin ?? 0),
      freeMargin: Number(data.freeMargin ?? data.free_margin ?? 0),
      connected: Boolean(data.connected ?? true),
      isSimulated: Boolean(data.isSimulated ?? false),
      currency: data.currency || 'USD',
    };
  }

  async placeOrder(order: MT5OrderRequest): Promise<MT5OrderResult> {
    if (!order.symbol || !order.lots || order.lots <= 0) {
      return { success: false, error: 'Invalid order parameters: symbol and positive lots required' };
    }
    try {
      const res = await fetch(`${this.baseUrl}/order`, {
        method: 'POST',
        headers: this.headers(),
        body: JSON.stringify(order),
        cache: 'no-store',
        signal: AbortSignal.timeout(10000),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        return {
          success: false,
          error: data.error || data.detail || `MT5 Bridge order rejected (HTTP ${res.status})`,
          isSimulated: false,
        };
      }
      return {
        success: true,
        ticket: Number(data.ticket),
        price: Number(data.price ?? order.price ?? 0),
        lots: Number(data.lots ?? order.lots),
        isSimulated: Boolean(data.isSimulated ?? false),
      };
    } catch (err: any) {
      return {
        success: false,
        error: `MT5 Bridge unreachable: ${err?.message || 'network error'}`,
        isSimulated: false,
      };
    }
  }

  async closePosition(ticket: number): Promise<boolean> {
    try {
      const res = await fetch(`${this.baseUrl}/close`, {
        method: 'POST',
        headers: this.headers(),
        body: JSON.stringify({ ticket }),
        cache: 'no-store',
        signal: AbortSignal.timeout(10000),
      });
      if (!res.ok) return false;
      const data = await res.json().catch(() => ({}));
      return Boolean(data.success);
    } catch {
      return false;
    }
  }

  async getOpenPositions(): Promise<MT5Position[]> {
    const res = await fetch(`${this.baseUrl}/positions`, {
      headers: this.headers(),
      cache: 'no-store',
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return [];
    const data = await res.json();
    const list = Array.isArray(data) ? data : (Array.isArray(data?.positions) ? data.positions : []);
    return list.map((p: any) => ({
      ticket: Number(p.ticket),
      symbol: String(p.symbol),
      type: p.type === 'SELL' ? 'SELL' : 'BUY',
      lots: Number(p.lots ?? p.volume ?? 0),
      openPrice: Number(p.openPrice ?? p.price_open ?? 0),
      currentPrice: Number(p.currentPrice ?? p.price_current ?? p.openPrice ?? 0),
      stopLoss: p.stopLoss !== undefined ? Number(p.stopLoss) : undefined,
      takeProfit: p.takeProfit !== undefined ? Number(p.takeProfit) : undefined,
      profit: Number(p.profit ?? 0),
      openTime: Number(p.openTime ?? Date.now()),
    }));
  }

  async modifyOrder(ticket: number, stopLoss: number, takeProfit: number): Promise<boolean> {
    if (stopLoss < 0 || takeProfit < 0) return false;
    try {
      const res = await fetch(`${this.baseUrl}/modify`, {
        method: 'POST',
        headers: this.headers(),
        body: JSON.stringify({ ticket, stopLoss, takeProfit }),
        cache: 'no-store',
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) return false;
      const data = await res.json().catch(() => ({}));
      return Boolean(data.success);
    } catch {
      return false;
    }
  }
}

let bridgeInstance: IMT5Bridge | null = null;
let bridgeConfigKey = '';

export function getMT5Bridge(): IMT5Bridge {
  const url = (typeof process !== 'undefined' ? process.env.MT5_BRIDGE_URL : '') || '';
  const apiKey = (typeof process !== 'undefined' ? (process.env.MT5_BRIDGE_API_KEY || process.env.MT5_API_KEY) : '') || '';
  const nextKey = `${url}|${apiKey}`;

  if (!bridgeInstance || bridgeConfigKey !== nextKey) {
    bridgeConfigKey = nextKey;
    bridgeInstance = url.trim()
      ? new HttpMT5Bridge(url.trim(), apiKey)
      : new SimulatedMT5Bridge();
  }
  return bridgeInstance;
}
