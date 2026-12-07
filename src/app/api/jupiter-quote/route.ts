import { getClientIp, rateLimiter } from '@/lib/rateLimiter';
import { NextResponse } from 'next/server';

/**
 * Server-side proxy for the Jupiter Quote API.
 * Strictly fail-closed: returns 503 [MarketDataError] when Jupiter is unreachable
 * rather than synthesizing fake SOL/USDC conversion rates.
 */
export async function GET(request: Request) {
  const rl = rateLimiter.check(`jupiter:${getClientIp(request)}`, 60, 60000);
  if (rl.limited) {
    return NextResponse.json(
      { error: 'Trop de requêtes Jupiter Quote. Veuillez patienter.' },
      { status: 429, headers: { 'Retry-After': Math.ceil((rl.resetTime - Date.now()) / 1000).toString() } }
    );
  }
  const { searchParams } = new URL(request.url);
  const inputMint = searchParams.get('inputMint');
  const outputMint = searchParams.get('outputMint');
  const amount = searchParams.get('amount');
  const slippageBps = searchParams.get('slippageBps');

  if (!inputMint || !outputMint || !amount) {
    return NextResponse.json({ error: 'Missing required query parameters' }, { status: 400 });
  }

  const jupiterUrl = `https://quote-api.jup.ag/v6/quote?inputMint=${encodeURIComponent(
    inputMint
  )}&outputMint=${encodeURIComponent(outputMint)}&amount=${encodeURIComponent(
    amount
  )}${slippageBps ? `&slippageBps=${encodeURIComponent(slippageBps)}` : ''}`;

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort('Timeout'), 5000);
  try {
    const res = await fetch(jupiterUrl, {
      signal: controller.signal,
      cache: 'no-store',
      headers: { Accept: 'application/json' },
    });
    clearTimeout(timeoutId);

    if (!res.ok) {
      return NextResponse.json(
        { error: `[MarketDataError] Jupiter Quote API indisponible (HTTP ${res.status}).` },
        { status: 503 }
      );
    }

    const data = await res.json();
    return NextResponse.json(data, { status: 200 });
  } catch {
    clearTimeout(timeoutId);
    return NextResponse.json(
      { error: '[MarketDataError] Impossible de joindre Jupiter Quote API (timeout ou réseau).' },
      { status: 503 }
    );
  }
}
