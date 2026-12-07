import { getClientIp, rateLimiter } from '@/lib/rateLimiter';
import { NextResponse } from 'next/server';

const JUPITER_QUOTE_ENDPOINTS = [
  'https://lite-api.jup.ag/swap/v1/quote',
  'https://api.jup.ag/swap/v1/quote',
  'https://quote-api.jup.ag/v6/quote',
];

/**
 * Server-side proxy for the Jupiter Quote API (v1 primary with multi-host failover).
 * Strictly fail-closed: returns 503 [MarketDataError] when all Jupiter endpoints are unreachable.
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

  const query = `inputMint=${encodeURIComponent(inputMint)}&outputMint=${encodeURIComponent(
    outputMint
  )}&amount=${encodeURIComponent(amount)}${
    slippageBps ? `&slippageBps=${encodeURIComponent(slippageBps)}` : ''
  }`;

  let lastStatus = 503;
  for (const base of JUPITER_QUOTE_ENDPOINTS) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort('Timeout'), 5000);
    try {
      const res = await fetch(`${base}?${query}`, {
        signal: controller.signal,
        cache: 'no-store',
        headers: { Accept: 'application/json' },
      });
      clearTimeout(timeoutId);

      if (res.ok) {
        const data = await res.json();
        return NextResponse.json(data, { status: 200 });
      }
      lastStatus = res.status;
    } catch {
      clearTimeout(timeoutId);
    }
  }

  return NextResponse.json(
    { error: `[MarketDataError] Jupiter Quote API indisponible (HTTP ${lastStatus}).` },
    { status: 503 }
  );
}
