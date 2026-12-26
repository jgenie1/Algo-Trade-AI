import { getClientIp, rateLimiter } from '@/lib/rateLimiter';
import {
  ensureAutopilotSchedulerStarted,
  getAutopilotState,
  hydrateAutopilotFromCloudOnce,
  runAutopilotCycle,
} from '@/services/serverAutopilotEngine';
import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

function timingSafeMatch(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function isAuthorized(req: NextRequest): boolean {
  const expectedSecret = (process.env.CRON_SECRET || process.env.AUTOPILOT_ADMIN_TOKEN || '').trim();
  if (!expectedSecret) return true;

  const authHeader = (req.headers.get('authorization') || '').trim();
  const bearer = authHeader.toLowerCase().startsWith('bearer ') ? authHeader.slice(7).trim() : '';
  const xCron = (req.headers.get('x-cron-secret') || '').trim();
  const querySecret = (req.nextUrl.searchParams.get('secret') || '').trim();
  const provided = bearer || xCron || querySecret;
  if (!provided) return false;

  return timingSafeMatch(provided, expectedSecret);
}

async function handleKeepAlive(req: NextRequest) {
  const rl = rateLimiter.check(`cron-autopilot:${getClientIp(req)}`, 4, 60000);
  if (rl.limited) {
    return NextResponse.json(
      { success: false, error: 'Trop de requêtes cron Autopilot.' },
      { status: 429, headers: { 'Retry-After': Math.ceil((rl.resetTime - Date.now()) / 1000).toString() } }
    );
  }

  if (!isAuthorized(req)) {
    return NextResponse.json({ success: false, error: 'Secret cron invalide.' }, { status: 401 });
  }

  try {
    ensureAutopilotSchedulerStarted();
    await hydrateAutopilotFromCloudOnce();

    let state = getAutopilotState();
    // Respect pause state: never pass force: true from cron
    if (state.enabled) {
      state = await runAutopilotCycle();
    }

    return NextResponse.json({
      success: true,
      enabled: state.enabled,
      mode: state.mode,
      strategy: state.strategy,
      cyclesCompleted: state.stats.cyclesCompleted,
      openPositions: state.positions.length,
      totalTrades: state.stats.totalTrades,
      totalPnlUsd: state.stats.totalPnlUsd,
      uptimeSeconds: Math.floor(process.uptime()),
      timestamp: new Date().toISOString(),
    });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Erreur cron Autopilot' },
      { status: 500 }
    );
  }
}

export async function GET(req: NextRequest) {
  return handleKeepAlive(req);
}

export async function POST(req: NextRequest) {
  return handleKeepAlive(req);
}
