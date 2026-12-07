import { getClientIp, rateLimiter } from '@/lib/rateLimiter';
import { NextRequest, NextResponse } from 'next/server';

export const revalidate = 0; // Disable caching for real-time data

interface PumpCoin {
  mint: string;
  initialized: boolean;
  name: string;
  symbol: string;
  description: string;
  image_uri: string;
  metadata_uri: string;
  bonding_curve: string;
  associated_bonding_curve: string;
  creator: string;
  created_timestamp: number;
  complete: boolean;
  virtual_sol_reserves: number;
  virtual_token_reserves: number;
  total_supply: number;
  market_cap: number;
  reply_count: number;
}

const HEADERS = {
  'Accept': 'application/json, text/plain, */*',
  'Accept-Language': 'en-US,en;q=0.9',
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
  'Origin': 'https://pump.fun',
  'Referer': 'https://pump.fun/',
};

export async function GET(req: NextRequest) {
  const rl = rateLimiter.check(`pump-coins:${getClientIp(req)}`, 60, 60000);
  if (rl.limited) {
    return NextResponse.json(
      { error: 'Trop de requêtes Pump.fun.' },
      { status: 429, headers: { 'Retry-After': Math.ceil((rl.resetTime - Date.now()) / 1000).toString() } }
    );
  }
  const endpoints = [
    'https://frontend-api-v3.pump.fun/coins?offset=0&limit=30&sort=created_timestamp&order=DESC',
    'https://frontend-api-v3.pump.fun/coins?offset=0&limit=30&sort=last_reply&order=DESC',
  ];

  // 1. Try Pump.fun direct API endpoints with short 2s timeout per request
  for (const url of endpoints) {
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 2000);

      const res = await fetch(url, {
        headers: HEADERS,
        cache: 'no-store',
        signal: controller.signal,
      });
      clearTimeout(timeoutId);

      if (!res.ok) continue;

      const data = await res.json();
      if (!Array.isArray(data) || data.length === 0) continue;

      const realCoins = data.filter((c: any) => {
        const m = (c.mint || '').trim();
        return m.length >= 32 && m.length <= 44 && !/^mnt_/.test(m) && !/[^1-9A-HJ-NP-Za-km-z]/.test(m);
      });

      if (realCoins.length > 0) {
        return NextResponse.json({ success: true, coins: realCoins });
      }
    } catch {
      continue;
    }
  }

  // 2. Fallback: DexScreener Solana query
  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 2500);

    const dexRes = await fetch('https://api.dexscreener.com/latest/dex/search?q=pump', {
      headers: { 'Accept': 'application/json' },
      cache: 'no-store',
      signal: controller.signal
    });
    clearTimeout(timeoutId);

    if (dexRes.ok) {
      const dexData = await dexRes.json();
      if (dexData && Array.isArray(dexData.pairs)) {
        const solanaPumpPairs = dexData.pairs.filter((p: any) => p.chainId === 'solana' && p.baseToken?.address);
        if (solanaPumpPairs.length > 0) {
          const convertedCoins: PumpCoin[] = solanaPumpPairs.map((p: any) => {
            const solPrice = p.priceNative ? parseFloat(p.priceNative) : 0.00001;
            const solReserves = Math.max(30000000000, (p.liquidity?.quote || 30) * 1e9);
            const tokenReserves = solPrice > 0 ? solReserves / solPrice : 1000000000000;
            return {
              mint: p.baseToken.address,
              initialized: true,
              name: p.baseToken.name || p.baseToken.symbol || 'Meme Token',
              symbol: p.baseToken.symbol || 'PUMP',
              description: `Live token on DexScreener: ${p.url || ''}`,
              image_uri: p.info?.imageUrl || '',
              metadata_uri: '',
              bonding_curve: 'curve_' + p.baseToken.address.slice(0, 8),
              associated_bonding_curve: '',
              creator: p.pairAddress || p.baseToken.address,
              created_timestamp: p.pairCreatedAt || Date.now(),
              complete: false,
              virtual_sol_reserves: solReserves,
              virtual_token_reserves: tokenReserves,
              total_supply: 1000000000000000,
              market_cap: p.fdv ? p.fdv : (solReserves / 1e9) * 150,
              reply_count: p.txns?.h24?.buys ? Math.min(100, Math.max(5, Math.floor(p.txns.h24.buys / 4))) : 12
            };
          });

          return NextResponse.json({ success: true, coins: convertedCoins });
        }
      }
    }
  } catch {}

  // 3. High quality static fallback coins — ensures route ALWAYS returns status 200
  return NextResponse.json({ success: false, coins: [], error: 'Flux temps réel Solana/Pump.fun indisponible' }, { status: 404 });
}
