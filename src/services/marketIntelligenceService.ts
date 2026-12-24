/**
 * Real-Time Market Intelligence Service
 * Aggregates verified public sector sources (zero mock data):
 * - Alternative.me Crypto Fear & Greed Index
 * - ForexFactory Weekly Economic Calendar (High-Impact Blackout Window ±30m)
 * - Yahoo Finance Headline RSS
 * - Cointelegraph RSS
 * - Decrypt RSS
 * - FXStreet RSS
 * - CoinDesk RSS (soft-fail with 15m backoff on HTTP 429)
 */

export interface EconomicEvent {
  title: string;
  country: string;
  date: string;
  timestamp: number;
  impact: 'High' | 'Medium' | 'Low';
  forecast?: string;
  previous?: string;
}

export type NewsSourceName = 'Yahoo Finance' | 'Cointelegraph' | 'Decrypt' | 'FXStreet' | 'CoinDesk';

export interface MarketHeadline {
  title: string;
  link: string;
  source: NewsSourceName;
  publishedAt: number;
  sentiment: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  score: number; // -100 to +100
  tags: string[];
  isCriticalRisk: boolean;
}

export interface FearGreedData {
  value: number;
  classification: string;
  updatedAt: number;
}

export interface SymbolIntelligence {
  pair: string;
  sentimentScore: number; // -100 to +100
  bias: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  eventBlackout: boolean;
  blackoutEvents: EconomicEvent[];
  hardBlockBuy: boolean;
  hardBlockReason?: string;
  fearGreed: FearGreedData | null;
  relevantHeadlines: MarketHeadline[];
}

export interface MarketIntelligenceSnapshot {
  updatedAt: number;
  fearGreed: FearGreedData | null;
  upcomingHighImpactEvents: EconomicEvent[];
  headlines: MarketHeadline[];
  sourcesStatus: Record<string, 'ok' | 'degraded'>;
}

const FNG_TTL_MS = 10 * 60 * 1000;
const CALENDAR_TTL_MS = 15 * 60 * 1000;
const RSS_TTL_MS = 5 * 60 * 1000;
const COINDESK_BACKOFF_MS = 15 * 60 * 1000;

const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36';

const BULLISH_TERMS = [
  'rally',
  'rallies',
  'surge',
  'surges',
  'etf inflow',
  'inflows',
  'approval',
  'approved',
  'rate cut',
  'dovish',
  'breakout',
  'adoption',
  'record high',
  'all-time high',
  'institutional',
  'upgrade',
  'bullish',
  'rebound',
  'rebounds',
  'soars',
  'soar',
  'jumps',
  'gains',
  'accumulation',
];

const BEARISH_TERMS = [
  'hack',
  'hacked',
  'exploit',
  'exploited',
  'lawsuit',
  'sec charges',
  'ban',
  'banned',
  'crash',
  'crashes',
  'bankruptcy',
  'insolvency',
  'liquidation',
  'liquidations',
  'rate hike',
  'hawkish',
  'inflation surge',
  'sell-off',
  'selloff',
  'bearish',
  'plunge',
  'plunges',
  'sanction',
  'sanctions',
  'outflow',
  'outflows',
  'depeg',
  'delisting',
  'delisted',
  'slumps',
  'tumbles',
  'fraud',
];

const CRITICAL_RISK_TERMS = [
  'hack',
  'hacked',
  'exploit',
  'exploited',
  'bankruptcy',
  'insolvency',
  'depeg',
  'delisting',
  'delisted',
  'sec charges',
];

const TAG_PATTERNS: Array<{ tag: string; regex: RegExp }> = [
  { tag: 'BTC', regex: /\b(bitcoin|btc)\b/i },
  { tag: 'ETH', regex: /\b(ethereum|eth|ether)\b/i },
  { tag: 'SOL', regex: /\b(solana|sol)\b/i },
  { tag: 'BNB', regex: /\b(binance|bnb)\b/i },
  { tag: 'XRP', regex: /\b(ripple|xrp)\b/i },
  { tag: 'ADA', regex: /\b(cardano|ada)\b/i },
  { tag: 'DOGE', regex: /\b(dogecoin|doge)\b/i },
  { tag: 'LINK', regex: /\b(chainlink|link)\b/i },
  { tag: 'AVAX', regex: /\b(avalanche|avax)\b/i },
  { tag: 'GOLD', regex: /\b(gold|xau|xauusd|bullion)\b/i },
  { tag: 'SILVER', regex: /\b(silver|xag|xagusd)\b/i },
  { tag: 'OIL', regex: /\b(oil|crude|wti|brent|opec)\b/i },
  { tag: 'EUR', regex: /\b(eur|euro|ecb|eurusd|eur\/usd)\b/i },
  { tag: 'GBP', regex: /\b(gbp|pound|sterling|boe|gbpusd|gbp\/usd)\b/i },
  { tag: 'JPY', regex: /\b(jpy|yen|boj|usdjpy|usd\/jpy)\b/i },
  { tag: 'USD', regex: /\b(usd|dollar|fed|fomc|powell|cpi|nfp|payroll|treasury)\b/i },
  { tag: 'AUD', regex: /\b(aud|aussie|rba|audusd)\b/i },
  { tag: 'CAD', regex: /\b(cad|loonie|boc|usdcad)\b/i },
  { tag: 'CHF', regex: /\b(chf|franc|snb|usdchf)\b/i },
  { tag: 'CRYPTO', regex: /\b(crypto|altcoin|defi|stablecoin|memecoin|etf)\b/i },
  { tag: 'FOREX', regex: /\b(forex|fx|currency|central bank)\b/i },
];

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#(\d+);/g, (_, num) => {
      const code = parseInt(num, 10);
      return Number.isFinite(code) ? String.fromCharCode(code) : '';
    })
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractTagValue(block: string, tagName: string): string {
  const re = new RegExp(`<${tagName}[^>]*>([\\s\\S]*?)<\\/${tagName}>`, 'i');
  const match = block.match(re);
  return match ? decodeHtmlEntities(match[1]) : '';
}

function extractHeadlineTags(text: string): string[] {
  const tags: string[] = [];
  for (const { tag, regex } of TAG_PATTERNS) {
    if (regex.test(text)) {
      tags.push(tag);
    }
  }
  return tags;
}

/**
 * Deterministic headline sentiment scorer (pure & testable).
 */
export function scoreHeadlineSentiment(
  title: string,
  description: string = ''
): { sentiment: 'BULLISH' | 'BEARISH' | 'NEUTRAL'; score: number; tags: string[]; isCriticalRisk: boolean } {
  const combined = `${title} ${description}`.toLowerCase();
  let rawScore = 0;

  for (const term of BULLISH_TERMS) {
    if (combined.includes(term)) {
      rawScore += title.toLowerCase().includes(term) ? 28 : 16;
    }
  }

  for (const term of BEARISH_TERMS) {
    if (combined.includes(term)) {
      rawScore -= title.toLowerCase().includes(term) ? 30 : 18;
    }
  }

  const isCriticalRisk = CRITICAL_RISK_TERMS.some((term) => combined.includes(term));
  if (isCriticalRisk) {
    rawScore = Math.min(rawScore, -60);
  }

  const score = Math.max(-100, Math.min(100, rawScore));
  const sentiment: 'BULLISH' | 'BEARISH' | 'NEUTRAL' =
    score >= 15 ? 'BULLISH' : score <= -15 ? 'BEARISH' : 'NEUTRAL';

  return {
    sentiment,
    score,
    tags: extractHeadlineTags(`${title} ${description}`),
    isCriticalRisk,
  };
}

function parseRssItems(xml: string, source: NewsSourceName, maxItems = 12): MarketHeadline[] {
  const items: MarketHeadline[] = [];
  const itemMatches = xml.match(/<item[\s\S]*?<\/item>/gi) || [];

  for (const block of itemMatches.slice(0, maxItems)) {
    const title = extractTagValue(block, 'title');
    if (!title) continue;
    const link = extractTagValue(block, 'link');
    const desc = extractTagValue(block, 'description');
    const pubDateStr = extractTagValue(block, 'pubDate');
    const parsedTime = pubDateStr ? Date.parse(pubDateStr) : NaN;
    const publishedAt = Number.isFinite(parsedTime) ? parsedTime : Date.now();
    const scored = scoreHeadlineSentiment(title, desc);

    items.push({
      title,
      link,
      source,
      publishedAt,
      sentiment: scored.sentiment,
      score: scored.score,
      tags: scored.tags,
      isCriticalRisk: scored.isCriticalRisk,
    });
  }

  return items;
}

function getRelevantCurrenciesAndTags(rawPair: string): { currencies: string[]; tags: string[]; isCrypto: boolean } {
  const clean = (rawPair || '').trim().toUpperCase().replace(/^FX:/, '').replace(/^SOL:/, '').replace(/\//g, '').replace('=X', '').replace('=F', '').replace('-USD', '');

  const CRYPTO_SET = new Set(['BTC', 'ETH', 'SOL', 'BNB', 'XRP', 'ADA', 'DOGE', 'LINK', 'AVAX']);
  let baseCrypto = clean;
  if (baseCrypto.endsWith('USDT')) baseCrypto = baseCrypto.slice(0, -4);
  if (baseCrypto.endsWith('USD') && CRYPTO_SET.has(baseCrypto.slice(0, -3))) {
    baseCrypto = baseCrypto.slice(0, -3);
  }
  if (CRYPTO_SET.has(baseCrypto)) {
    return { currencies: ['USD'], tags: [baseCrypto, 'CRYPTO'], isCrypto: true };
  }

  if (clean.includes('XAU') || clean.includes('GOLD')) {
    return { currencies: ['USD'], tags: ['GOLD', 'USD'], isCrypto: false };
  }
  if (clean.includes('XAG') || clean.includes('SILVER')) {
    return { currencies: ['USD'], tags: ['SILVER', 'USD'], isCrypto: false };
  }
  if (clean.includes('OIL') || clean.includes('WTI') || clean.includes('CL')) {
    return { currencies: ['USD'], tags: ['OIL', 'USD'], isCrypto: false };
  }

  const currencies: string[] = [];
  if (/^[A-Z]{6}$/.test(clean)) {
    currencies.push(clean.slice(0, 3), clean.slice(3, 6));
  } else {
    currencies.push('USD');
  }
  return { currencies, tags: [...currencies, 'FOREX'], isCrypto: false };
}

/**
 * Pure & testable evaluation of market intelligence for a specific trading pair.
 */
export function evaluateSymbolIntelligence(
  pair: string,
  snapshot: MarketIntelligenceSnapshot,
  nowMs: number = Date.now()
): SymbolIntelligence {
  const { currencies, tags, isCrypto } = getRelevantCurrenciesAndTags(pair);
  const BLACKOUT_WINDOW_MS = 30 * 60 * 1000;
  const CRITICAL_NEWS_WINDOW_MS = 6 * 60 * 60 * 1000;

  const blackoutEvents = (snapshot.upcomingHighImpactEvents || []).filter((ev) => {
    if (ev.impact !== 'High') return false;
    const countryUpper = (ev.country || '').toUpperCase();
    const matchesCurrency = countryUpper === 'ALL' || currencies.includes(countryUpper);
    return matchesCurrency && Math.abs(ev.timestamp - nowMs) <= BLACKOUT_WINDOW_MS;
  });

  const relevantHeadlines = (snapshot.headlines || []).filter((h) => {
    if (h.tags.length === 0) return false;
    // Match exact asset tag first, or broader category
    return h.tags.some((t) => tags.includes(t));
  });

  // Direct asset tags carry higher weight than broad CRYPTO/FOREX/USD tags
  const directTags = tags.filter((t) => t !== 'CRYPTO' && t !== 'FOREX' && t !== 'USD');
  let weightedSum = 0;
  let totalWeight = 0;

  for (const h of relevantHeadlines.slice(0, 20)) {
    const ageHours = Math.max(0, (nowMs - h.publishedAt) / (60 * 60 * 1000));
    const recencyWeight = ageHours <= 6 ? 1.0 : ageHours <= 24 ? 0.65 : 0.35;
    const isDirect = directTags.length > 0 && h.tags.some((t) => directTags.includes(t));
    const w = recencyWeight * (isDirect ? 2.0 : 0.75);
    weightedSum += h.score * w;
    totalWeight += w;
  }

  let sentimentScore = totalWeight > 0 ? weightedSum / totalWeight : 0;

  // Mildly incorporate Crypto Fear & Greed index into crypto sentiment
  if (isCrypto && snapshot.fearGreed) {
    const fgCentered = (snapshot.fearGreed.value - 50) * 1.2; // -60 to +60
    sentimentScore = totalWeight > 0 ? sentimentScore * 0.75 + fgCentered * 0.25 : fgCentered * 0.5;
  }
  sentimentScore = Math.round(Math.max(-100, Math.min(100, sentimentScore)));

  const bias: 'BULLISH' | 'BEARISH' | 'NEUTRAL' =
    sentimentScore >= 18 ? 'BULLISH' : sentimentScore <= -18 ? 'BEARISH' : 'NEUTRAL';

  // Hard block BUY only on recent (< 6h) critical risk news directly mentioning the asset
  const criticalDirectHeadline = relevantHeadlines.find((h) => {
    if (!h.isCriticalRisk) return false;
    if (nowMs - h.publishedAt > CRITICAL_NEWS_WINDOW_MS) return false;
    if (directTags.length === 0) return false;
    return h.tags.some((t) => directTags.includes(t));
  });

  const hardBlockBuy = Boolean(criticalDirectHeadline);
  const hardBlockReason = criticalDirectHeadline
    ? `[Alerte News Critique] ${criticalDirectHeadline.source}: ${criticalDirectHeadline.title}`
    : undefined;

  return {
    pair,
    sentimentScore,
    bias,
    eventBlackout: blackoutEvents.length > 0,
    blackoutEvents,
    hardBlockBuy,
    hardBlockReason,
    fearGreed: snapshot.fearGreed,
    relevantHeadlines: relevantHeadlines.slice(0, 8),
  };
}

// --- Server-side caches & in-flight deduplication ---
let fngCache: { data: FearGreedData | null; expiresAt: number } = { data: null, expiresAt: 0 };
let calendarCache: { data: EconomicEvent[]; expiresAt: number } = { data: [], expiresAt: 0 };
let rssCache: { data: MarketHeadline[]; status: Record<string, 'ok' | 'degraded'>; expiresAt: number } = {
  data: [],
  status: {},
  expiresAt: 0,
};
let coindeskBackoffUntil = 0;
let inFlightSnapshot: Promise<MarketIntelligenceSnapshot> | null = null;

async function fetchFearGreed(): Promise<{ data: FearGreedData | null; status: 'ok' | 'degraded' }> {
  const now = Date.now();
  if (fngCache.data && now < fngCache.expiresAt) {
    return { data: fngCache.data, status: 'ok' };
  }
  try {
    const res = await fetch('https://api.alternative.me/fng/?limit=2', {
      headers: { 'User-Agent': BROWSER_UA, Accept: 'application/json' },
      cache: 'no-store',
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = await res.json();
    const first = json?.data?.[0];
    const value = Number(first?.value);
    if (!Number.isFinite(value)) throw new Error('Invalid Fear & Greed payload');
    const data: FearGreedData = {
      value,
      classification: String(first?.value_classification || 'Neutral'),
      updatedAt: Number(first?.timestamp ? Number(first.timestamp) * 1000 : now),
    };
    fngCache = { data, expiresAt: now + FNG_TTL_MS };
    return { data, status: 'ok' };
  } catch {
    return { data: fngCache.data, status: 'degraded' };
  }
}

async function fetchEconomicCalendar(): Promise<{ data: EconomicEvent[]; status: 'ok' | 'degraded' }> {
  const now = Date.now();
  if (calendarCache.data.length > 0 && now < calendarCache.expiresAt) {
    return { data: calendarCache.data, status: 'ok' };
  }
  try {
    const res = await fetch('https://nfs.faireconomy.media/ff_calendar_thisweek.json', {
      headers: { 'User-Agent': BROWSER_UA, Accept: 'application/json' },
      cache: 'no-store',
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const raw = await res.json();
    if (!Array.isArray(raw)) throw new Error('Invalid calendar payload');

    const events: EconomicEvent[] = raw
      .map((e: any): EconomicEvent | null => {
        const ts = Date.parse(e?.date || '');
        if (!Number.isFinite(ts) || !e?.title) return null;
        const impactRaw = String(e?.impact || 'Low');
        const impact: 'High' | 'Medium' | 'Low' =
          impactRaw.toLowerCase() === 'high'
            ? 'High'
            : impactRaw.toLowerCase() === 'medium'
              ? 'Medium'
              : 'Low';
        return {
          title: String(e.title),
          country: String(e.country || '').toUpperCase(),
          date: String(e.date),
          timestamp: ts,
          impact,
          forecast: e.forecast ? String(e.forecast) : undefined,
          previous: e.previous ? String(e.previous) : undefined,
        };
      })
      .filter((x): x is EconomicEvent => x !== null)
      .sort((a, b) => a.timestamp - b.timestamp);

    calendarCache = { data: events, expiresAt: now + CALENDAR_TTL_MS };
    return { data: events, status: 'ok' };
  } catch {
    return { data: calendarCache.data, status: 'degraded' };
  }
}

async function fetchRssFeeds(): Promise<{ data: MarketHeadline[]; status: Record<string, 'ok' | 'degraded'> }> {
  const now = Date.now();
  if (rssCache.data.length > 0 && now < rssCache.expiresAt) {
    return { data: rssCache.data, status: rssCache.status };
  }

  const feeds: Array<{ name: NewsSourceName; key: string; url: string; optional?: boolean }> = [
    {
      name: 'Yahoo Finance',
      key: 'yahooNews',
      url: 'https://feeds.finance.yahoo.com/rss/2.0/headline?s=BTC-USD,ETH-USD,SOL-USD,EURUSD=X,GC=F,CL=F&region=US&lang=en-US',
    },
    { name: 'Cointelegraph', key: 'cointelegraph', url: 'https://cointelegraph.com/rss' },
    { name: 'Decrypt', key: 'decrypt', url: 'https://decrypt.co/feed' },
    { name: 'FXStreet', key: 'fxstreet', url: 'https://www.fxstreet.com/rss/news' },
    { name: 'CoinDesk', key: 'coindesk', url: 'https://www.coindesk.com/arc/outboundfeeds/rss/', optional: true },
  ];

  const status: Record<string, 'ok' | 'degraded'> = {};
  const collected: MarketHeadline[] = [];

  await Promise.allSettled(
    feeds.map(async (feed) => {
      if (feed.key === 'coindesk' && now < coindeskBackoffUntil) {
        status[feed.key] = 'degraded';
        return;
      }
      try {
        const res = await fetch(feed.url, {
          headers: { 'User-Agent': BROWSER_UA, Accept: 'application/rss+xml, application/xml, text/xml' },
          cache: 'no-store',
          signal: AbortSignal.timeout(6000),
        });
        if (res.status === 429 && feed.key === 'coindesk') {
          coindeskBackoffUntil = Date.now() + COINDESK_BACKOFF_MS;
          status[feed.key] = 'degraded';
          return;
        }
        if (!res.ok) {
          status[feed.key] = 'degraded';
          return;
        }
        const xml = await res.text();
        const items = parseRssItems(xml, feed.name, 10);
        if (items.length > 0) {
          collected.push(...items);
          status[feed.key] = 'ok';
        } else {
          status[feed.key] = 'degraded';
        }
      } catch {
        status[feed.key] = 'degraded';
      }
    })
  );

  // Deduplicate by normalized title and keep newest first
  const seen = new Set<string>();
  const deduped = collected
    .sort((a, b) => b.publishedAt - a.publishedAt)
    .filter((item) => {
      const k = item.title.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 64);
      if (!k || seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .slice(0, 40);

  if (deduped.length > 0) {
    rssCache = { data: deduped, status, expiresAt: now + RSS_TTL_MS };
    return { data: deduped, status };
  }
  return { data: rssCache.data, status };
}

export async function getMarketIntelligenceSnapshot(forceRefresh = false): Promise<MarketIntelligenceSnapshot> {
  if (forceRefresh) {
    fngCache.expiresAt = 0;
    calendarCache.expiresAt = 0;
    rssCache.expiresAt = 0;
  }

  if (inFlightSnapshot) return inFlightSnapshot;

  inFlightSnapshot = (async (): Promise<MarketIntelligenceSnapshot> => {
    const now = Date.now();
    const [fngRes, calRes, rssRes] = await Promise.all([
      fetchFearGreed(),
      fetchEconomicCalendar(),
      fetchRssFeeds(),
    ]);

    // Filter upcoming high-impact events within [-45m, +72h]
    const upcomingHighImpactEvents = calRes.data
      .filter((ev) => ev.impact === 'High' && ev.timestamp >= now - 45 * 60 * 1000 && ev.timestamp <= now + 72 * 60 * 60 * 1000)
      .slice(0, 20);

    return {
      updatedAt: now,
      fearGreed: fngRes.data,
      upcomingHighImpactEvents,
      headlines: rssRes.data,
      sourcesStatus: {
        fearGreed: fngRes.status,
        economicCalendar: calRes.status,
        ...rssRes.status,
      },
    };
  })().finally(() => {
    inFlightSnapshot = null;
  });

  return inFlightSnapshot;
}
