import { getClientIp, rateLimiter } from '@/lib/rateLimiter';
import {
  evaluateSymbolIntelligence,
  getMarketIntelligenceSnapshot,
} from '@/services/marketIntelligenceService';
import { NextRequest, NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const rl = rateLimiter.check(`intel:${getClientIp(req)}`, 60, 60000);
  if (rl.limited) {
    return NextResponse.json(
      { success: false, error: 'Trop de requêtes d’intelligence de marché.' },
      { status: 429, headers: { 'Retry-After': Math.ceil((rl.resetTime - Date.now()) / 1000).toString() } }
    );
  }

  try {
    const { searchParams } = new URL(req.url);
    const pair = searchParams.get('pair') || '';
    const forceRefresh = searchParams.get('refresh') === 'true';

    const snapshot = await getMarketIntelligenceSnapshot(forceRefresh);
    const symbolIntel = pair ? evaluateSymbolIntelligence(pair, snapshot) : null;

    return NextResponse.json({
      success: true,
      snapshot,
      symbolIntel,
    });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Erreur lors de la collecte des flux sectoriels.' },
      { status: 500 }
    );
  }
}
