import { getClientIp, rateLimiter } from '@/lib/rateLimiter';
import { getMT5Bridge } from '@/services/mt5Service';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';

const MAX_LOTS = 10;

const OrderSchema = z.object({
  symbol: z.string().regex(/^[A-Za-z0-9._-]{2,20}$/),
  type: z.enum(['BUY', 'SELL']),
  lots: z.number().finite().positive().max(MAX_LOTS),
  price: z.number().finite().positive().optional(),
  stopLoss: z.number().finite().positive().optional(),
  takeProfit: z.number().finite().positive().optional(),
  comment: z.string().max(64).optional(),
});

/** Refuse les requêtes cross-origin (CSRF) et limite le débit : cette route peut passer des ordres réels. */
function guard(req: NextRequest, limit: number): NextResponse | null {
  const origin = req.headers.get('origin');
  const host = req.headers.get('host');
  if (origin) {
    let originHost = '';
    try { originHost = new URL(origin).host; } catch {}
    if (!host || originHost !== host) {
      return NextResponse.json({ success: false, error: 'Origin not allowed' }, { status: 403 });
    }
  }
  const token = process.env.MT5_API_TOKEN;
  if (token && req.headers.get('x-api-token') !== token) {
    return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
  }
  const status = rateLimiter.check(getClientIp(req), limit, 60000);
  if (status.limited) {
    return NextResponse.json({ success: false, error: 'Too many requests' }, { status: 429 });
  }
  return null;
}

export async function GET(req: NextRequest) {
  const blocked = guard(req, 60);
  if (blocked) return blocked;
  try {
    const bridge = getMT5Bridge();
    const [account, positions] = await Promise.all([
      bridge.getAccountInfo(),
      bridge.getOpenPositions(),
    ]);
    return NextResponse.json({
      success: true,
      account,
      positions,
    });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error.message || 'Failed to fetch MT5 status' },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  const blocked = guard(req, 20);
  if (blocked) return blocked;
  try {
    let body;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json(
        { success: false, error: 'Malformed JSON payload' },
        { status: 400 }
      );
    }

    if (!body || typeof body !== 'object') {
      return NextResponse.json(
        { success: false, error: 'Invalid request body' },
        { status: 400 }
      );
    }

    const bridge = getMT5Bridge();
    const action = body.action || (body.symbol ? 'order' : 'status');

    if (action === 'order') {
      const parsed = OrderSchema.safeParse(body);
      if (!parsed.success) {
        return NextResponse.json(
          { success: false, error: 'Invalid order fields (symbol, type BUY/SELL, 0 < lots <= ' + MAX_LOTS + ')' },
          { status: 400 }
        );
      }
      const { symbol, type, lots, price, stopLoss, takeProfit, comment } = parsed.data;
      const result = await bridge.placeOrder({
        symbol,
        type,
        lots,
        price,
        stopLoss,
        takeProfit,
        comment,
      });
      return NextResponse.json(result);
    }

    if (action === 'close') {
      const ticket = Number(body.ticket);
      if (!ticket || ticket <= 0) {
        return NextResponse.json(
          { success: false, error: 'Valid ticket number required' },
          { status: 400 }
        );
      }
      const closed = await bridge.closePosition(ticket);
      return NextResponse.json({ success: closed, ticket });
    }

    if (action === 'modify') {
      const ticket = Number(body.ticket);
      const stopLoss = Number(body.stopLoss);
      const takeProfit = Number(body.takeProfit);
      if (!ticket || isNaN(stopLoss) || isNaN(takeProfit)) {
        return NextResponse.json(
          { success: false, error: 'ticket, stopLoss, and takeProfit required' },
          { status: 400 }
        );
      }
      const modified = await bridge.modifyOrder(ticket, stopLoss, takeProfit);
      return NextResponse.json({ success: modified, ticket });
    }

    return NextResponse.json(
      { success: false, error: `Unknown action: ${action}` },
      { status: 400 }
    );
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error.message || 'MT5 operation error' },
      { status: 500 }
    );
  }
}
