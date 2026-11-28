# AlgoTrading Workspace Rules

## 1. Zero-Mock & Real-Market Integrity
- Never introduce synthetic fallback prices, hardcoded token lists, or simulated candle generators in production routes, services, hooks, or UI components (`src/app/api/**`, `src/services/**`, `src/hooks/**`, `src/app/**`).
- Always fail closed when an upstream market feed is unavailable: return an empty result (`[]`) or typed error (`[MarketDataError]`) and show a clean loading/unavailable UI state (`'...'`).
- Never call CORS-restricted upstream APIs (such as Yahoo Finance) directly from browser components (`typeof window !== 'undefined'`). Route external market data through `/api/*` server proxies with:
  - Server-side and client-side in-flight request deduplication (`inFlightServerRequests`, `inFlightClientRequests`).
  - Multi-host failover (e.g., `query1` / `query2`) and explicit timeouts.

## 2. Quantitative Strategy & Risk Guardrails
- Keep institutional EMA periods (`20`, `50`, `200`) fixed—never clamp smoothing factors to short candle slice lengths.
- Enforce strict trend alignment, rubber-band overextension limits (`maxStretch`), minimum Reward:Risk ratio (`>= 2.0`), and break-even stop activation only after `>= 1.2R` plus asset-specific fee buffers.
- Keep broker payload contracts strictly typed (e.g., `MT5OrderRequest` fields: `symbol`, `type`, `lots`, `price`, `stopLoss`, `takeProfit`, `comment`).

## 3. Mandatory Verification & Hygiene
- After editing strategy, feed, or trading-loop code, verify end-to-end with:
  1. `npx tsx scripts/run-e2e-tests.ts`
  2. `npm run typecheck`
  3. `npm run test`
  4. `npm run build`
- Clean up any temporary `scripts/` debug files before committing, and on Windows PowerShell prefer `.ts` helper files or `node -e` over fragile multi-line `npx tsx -e` quoting.
