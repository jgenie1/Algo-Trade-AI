import { getClientIp, rateLimiter } from '@/lib/rateLimiter';
import { getAutopilotState } from '@/services/serverAutopilotEngine';
import { NextRequest, NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const rl = rateLimiter.check(`health:${getClientIp(req)}`, 60, 60000);
  if (rl.limited) {
    return NextResponse.json(
      { status: 'rate_limited', error: 'Trop de requêtes health check.' },
      { status: 429, headers: { 'Retry-After': Math.ceil((rl.resetTime - Date.now()) / 1000).toString() } }
    );
  }

  const startedAt = Date.now();
  const mt5Url = (process.env.MT5_BRIDGE_URL || '').trim().replace(/\/+$/, '');
  const mt5Key = (process.env.MT5_BRIDGE_API_KEY || process.env.MT5_API_KEY || '').trim();
  const binanceServerConfigured = Boolean(
    (process.env.BINANCE_API_KEY || '').trim().length >= 16 &&
    (process.env.BINANCE_API_SECRET || '').trim().length >= 16
  );
  const apState = getAutopilotState();
  const checks = {
    binance: false,
    yahoo: false,
    coinmarketcapConfigured: Boolean(process.env.COINMARKETCAP_API_KEY),
    mt5Configured: Boolean(mt5Url),
    mt5Reachable: false,
    binanceServerConfigured,
    autopilotEnabled: apState.enabled,
    autopilotMode: apState.mode,
    autopilotCycles: apState.stats.cyclesCompleted,
  };

  await Promise.allSettled([
    // Try global Binance public market data mirror first (avoids US datacenter HTTP 451 geo-blocks)
    (async () => {
      for (const host of ['https://data-api.binance.vision', 'https://api.binance.com']) {
        try {
          const r = await fetch(`${host}/api/v3/ping`, { cache: 'no-store', signal: AbortSignal.timeout(4000) });
          if (r.ok) {
            checks.binance = true;
            return;
          }
        } catch {}
      }
    })(),
    (async () => {
      for (const host of ['https://query1.finance.yahoo.com', 'https://query2.finance.yahoo.com']) {
        try {
          const r = await fetch(`${host}/v8/finance/chart/EURUSD=X?interval=15m&range=1d`, {
            cache: 'no-store',
            headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' },
            signal: AbortSignal.timeout(4000),
          });
          if (r.ok) {
            checks.yahoo = true;
            return;
          }
        } catch {}
      }
    })(),
    (async () => {
      if (!mt5Url) return;
      try {
        const headers: Record<string, string> = { Accept: 'application/json' };
        if (mt5Key) {
          headers['Authorization'] = `Bearer ${mt5Key}`;
          headers['X-API-Key'] = mt5Key;
        }
        const r = await fetch(`${mt5Url}/health`, { cache: 'no-store', headers, signal: AbortSignal.timeout(4000) });
        checks.mt5Reachable = r.ok;
      } catch {}
    })(),
  ]);

  const ok = checks.binance || checks.yahoo;

  return NextResponse.json(
    {
      status: ok ? 'ok' : 'degraded',
      timestamp: new Date().toISOString(),
      latencyMs: Date.now() - startedAt,
      uptimeSeconds: Math.floor(process.uptime()),
      nodeEnv: process.env.NODE_ENV || 'production',
      services: checks,
    },
    { status: ok ? 200 : 503 }
  );
}
