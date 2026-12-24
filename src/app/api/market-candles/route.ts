import { getClientIp, rateLimiter } from '@/lib/rateLimiter';
import { fetchServerMarketCandles, normalizeMarketPair } from '@/services/serverMarketData';
import { NextRequest, NextResponse } from 'next/server';

export async function GET(req: NextRequest) {
  const rl = rateLimiter.check(`candles:${getClientIp(req)}`, 180, 60000);
  if (rl.limited) {
    return NextResponse.json(
      { success: false, error: 'Trop de requêtes de bougies de marché.' },
      { status: 429, headers: { 'Retry-After': Math.ceil((rl.resetTime - Date.now()) / 1000).toString() } }
    );
  }

  const { searchParams } = new URL(req.url);
  const rawPair = searchParams.get('pair') || 'EURUSD';
  const timeframe = searchParams.get('timeframe') || '15';
  const explicitRange = searchParams.get('range') || undefined;
  const rawLimit = searchParams.get('limit');
  const limit = Math.max(5, Math.min(parseInt(rawLimit || '100', 10) || 100, 1000));
  const clean = normalizeMarketPair(rawPair);

  const result = await fetchServerMarketCandles({ pair: rawPair, timeframe, limit, range: explicitRange });

  if (!result) {
    return NextResponse.json(
      {
        success: false,
        error: `Données de marché historiques réelles indisponibles pour ${clean} (${timeframe})`,
        pair: clean,
        timeframe,
      },
      { status: 404 }
    );
  }

  return NextResponse.json(
    {
      success: true,
      source: result.source,
      pair: result.pair,
      timeframe: result.timeframe,
      count: result.candles.length,
      candles: result.candles,
      ...(result.isCached ? { isCached: true } : {}),
      ...(result.isStale ? { isStale: true } : {}),
    },
    {
      status: 200,
      ...(result.isCached && !result.isStale
        ? { headers: { 'Cache-Control': 'public, s-maxage=15, stale-while-revalidate=45' } }
        : {}),
    }
  );
}
