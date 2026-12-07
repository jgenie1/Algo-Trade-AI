import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

export async function GET() {
  const startedAt = Date.now();
  const checks = {
    binance: false,
    yahoo: false,
    coinmarketcapConfigured: Boolean(process.env.COINMARKETCAP_API_KEY),
    mt5Configured: Boolean(process.env.MT5_BRIDGE_URL),
  };

  await Promise.allSettled([
    fetch('https://api.binance.com/api/v3/ping', { cache: 'no-store', signal: AbortSignal.timeout(4000) })
      .then((r) => { checks.binance = r.ok; }),
    fetch('https://query1.finance.yahoo.com/v8/finance/chart/EURUSD=X?interval=15m&range=1d', {
      cache: 'no-store',
      headers: { 'User-Agent': 'Mozilla/5.0' },
      signal: AbortSignal.timeout(4000),
    }).then((r) => { checks.yahoo = r.ok; }),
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
