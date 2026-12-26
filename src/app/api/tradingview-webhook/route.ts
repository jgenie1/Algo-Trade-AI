import { getClientIp, rateLimiter } from '@/lib/rateLimiter';
import { ensureAutopilotSchedulerStarted, runAutopilotCycle } from '@/services/serverAutopilotEngine';
import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';

export const dynamic = 'force-dynamic';

const WebhookPayloadSchema = z.object({
  test: z.boolean().optional(),
  source: z.string().optional(),
  action: z.enum(['BUY', 'SELL', 'CLOSE', 'PING']).optional(),
  pair: z.string().min(2).max(32).optional(),
  secret: z.string().optional(),
  timestamp: z.string().optional(),
});

function timingSafeMatch(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * TradingView Alert Webhook Receiver (/api/tradingview-webhook)
 * - Supports `{ test: true }` connectivity check from /settings.
 * - Live signal execution strictly requires TRADINGVIEW_WEBHOOK_SECRET (fail-closed).
 */
export async function POST(req: NextRequest) {
  const rl = rateLimiter.check(`tv-webhook:${getClientIp(req)}`, 30, 60000);
  if (rl.limited) {
    return NextResponse.json(
      { success: false, error: 'Trop de signaux TradingView simultanés.' },
      { status: 429, headers: { 'Retry-After': Math.ceil((rl.resetTime - Date.now()) / 1000).toString() } }
    );
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ success: false, error: 'JSON webhook invalide.' }, { status: 400 });
  }

  const parsed = WebhookPayloadSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { success: false, error: 'Format de signal TradingView invalide.', details: parsed.error.flatten().fieldErrors },
      { status: 400 }
    );
  }

  const data = parsed.data;
  if (data.test || data.action === 'PING') {
    return NextResponse.json({
      success: true,
      mode: 'ping',
      secretConfigured: Boolean((process.env.TRADINGVIEW_WEBHOOK_SECRET || '').trim()),
      receivedAt: new Date().toISOString(),
    });
  }

  const expectedSecret = (process.env.TRADINGVIEW_WEBHOOK_SECRET || '').trim();
  if (!expectedSecret) {
    return NextResponse.json(
      {
        success: false,
        error: 'TRADINGVIEW_WEBHOOK_SECRET non configuré côté serveur (fail-closed).',
      },
      { status: 503 }
    );
  }

  const providedSecret = (data.secret || req.headers.get('x-webhook-secret') || '').trim();
  if (!providedSecret || !timingSafeMatch(providedSecret, expectedSecret)) {
    return NextResponse.json({ success: false, error: 'Secret webhook invalide.' }, { status: 401 });
  }

  if (!data.action || !data.pair) {
    return NextResponse.json({ success: false, error: 'Champs action et pair requis.' }, { status: 400 });
  }

  // Trigger an immediate server-side Autopilot cycle incorporating fresh candles & intelligence
  ensureAutopilotSchedulerStarted();
  runAutopilotCycle({ force: true }).catch(() => {});

  return NextResponse.json({
    success: true,
    accepted: true,
    action: data.action,
    pair: data.pair.toUpperCase(),
    receivedAt: new Date().toISOString(),
  });
}
