/**
 * Service TradingView & Chart Bridge
 * Fournit la résolution standardisée des symboles de marché réel,
 * des intervalles de temps et des études d'indicateurs pour l'intégration TradingView.
 */

export interface TradingViewSymbolMapping {
  internalSymbol: string;
  tradingViewSymbol: string;
  exchange: 'BINANCE' | 'FX' | 'TVC' | 'NASDAQ' | 'OANDA';
  description: string;
  type: 'crypto' | 'forex' | 'commodity' | 'metal';
}

export const TRADINGVIEW_SYMBOLS: Record<string, TradingViewSymbolMapping> = {
  // Forex
  'FX:EURUSD': { internalSymbol: 'FX:EURUSD', tradingViewSymbol: 'FX:EURUSD', exchange: 'FX', description: 'Euro / US Dollar', type: 'forex' },
  'FX:GBPUSD': { internalSymbol: 'FX:GBPUSD', tradingViewSymbol: 'FX:GBPUSD', exchange: 'FX', description: 'British Pound / US Dollar', type: 'forex' },
  'FX:USDJPY': { internalSymbol: 'FX:USDJPY', tradingViewSymbol: 'FX:USDJPY', exchange: 'FX', description: 'US Dollar / Japanese Yen', type: 'forex' },
  'FX:AUDUSD': { internalSymbol: 'FX:AUDUSD', tradingViewSymbol: 'FX:AUDUSD', exchange: 'FX', description: 'Australian Dollar / US Dollar', type: 'forex' },
  'FX:USDCAD': { internalSymbol: 'FX:USDCAD', tradingViewSymbol: 'FX:USDCAD', exchange: 'FX', description: 'US Dollar / Canadian Dollar', type: 'forex' },
  'FX:USDCHF': { internalSymbol: 'FX:USDCHF', tradingViewSymbol: 'FX:USDCHF', exchange: 'FX', description: 'US Dollar / Swiss Franc', type: 'forex' },
  'FX:EURGBP': { internalSymbol: 'FX:EURGBP', tradingViewSymbol: 'FX:EURGBP', exchange: 'FX', description: 'Euro / British Pound', type: 'forex' },
  'FX:EURJPY': { internalSymbol: 'FX:EURJPY', tradingViewSymbol: 'FX:EURJPY', exchange: 'FX', description: 'Euro / Japanese Yen', type: 'forex' },
  'FX:GBPJPY': { internalSymbol: 'FX:GBPJPY', tradingViewSymbol: 'FX:GBPJPY', exchange: 'FX', description: 'British Pound / Japanese Yen', type: 'forex' },

  // Crypto
  'BTC': { internalSymbol: 'BTC', tradingViewSymbol: 'BINANCE:BTCUSDT', exchange: 'BINANCE', description: 'Bitcoin / Tether USDT', type: 'crypto' },
  'ETH': { internalSymbol: 'ETH', tradingViewSymbol: 'BINANCE:ETHUSDT', exchange: 'BINANCE', description: 'Ethereum / Tether USDT', type: 'crypto' },
  'SOL': { internalSymbol: 'SOL', tradingViewSymbol: 'BINANCE:SOLUSDT', exchange: 'BINANCE', description: 'Solana / Tether USDT', type: 'crypto' },
  'BNB': { internalSymbol: 'BNB', tradingViewSymbol: 'BINANCE:BNBUSDT', exchange: 'BINANCE', description: 'BNB / Tether USDT', type: 'crypto' },
  'XRP': { internalSymbol: 'XRP', tradingViewSymbol: 'BINANCE:XRPUSDT', exchange: 'BINANCE', description: 'Ripple / Tether USDT', type: 'crypto' },
  'ADA': { internalSymbol: 'ADA', tradingViewSymbol: 'BINANCE:ADAUSDT', exchange: 'BINANCE', description: 'Cardano / Tether USDT', type: 'crypto' },
  'DOGE': { internalSymbol: 'DOGE', tradingViewSymbol: 'BINANCE:DOGEUSDT', exchange: 'BINANCE', description: 'Dogecoin / Tether USDT', type: 'crypto' },
  'LINK': { internalSymbol: 'LINK', tradingViewSymbol: 'BINANCE:LINKUSDT', exchange: 'BINANCE', description: 'Chainlink / Tether USDT', type: 'crypto' },
  'AVAX': { internalSymbol: 'AVAX', tradingViewSymbol: 'BINANCE:AVAXUSDT', exchange: 'BINANCE', description: 'Avalanche / Tether USDT', type: 'crypto' },

  // Commodities & Precious Metals
  'GOLD': { internalSymbol: 'GOLD', tradingViewSymbol: 'TVC:GOLD', exchange: 'TVC', description: 'Gold Spot / US Dollar', type: 'metal' },
  'SILVER': { internalSymbol: 'SILVER', tradingViewSymbol: 'TVC:SILVER', exchange: 'TVC', description: 'Silver Spot / US Dollar', type: 'metal' },
  'OIL': { internalSymbol: 'OIL', tradingViewSymbol: 'TVC:USOIL', exchange: 'TVC', description: 'WTI Crude Oil Spot / US Dollar', type: 'commodity' },
};

/**
 * Normalise un symbole interne AlgoTrading vers le symbole exact TradingView
 */
export function resolveTradingViewSymbol(symbol: string): string {
  if (!symbol) return 'FX:EURUSD';
  const clean = symbol.trim().toUpperCase();
  if (clean === 'ALL' || clean === 'SOLANA') return 'FX:EURUSD';

  // Si déjà préfixé avec un exchange reconnu
  if (
    clean.startsWith('FX:') ||
    clean.startsWith('BINANCE:') ||
    clean.startsWith('TVC:') ||
    clean.startsWith('OANDA:') ||
    clean.startsWith('NASDAQ:')
  ) {
    return clean;
  }

  // Vérification table de mappage
  if (TRADINGVIEW_SYMBOLS[clean]) {
    return TRADINGVIEW_SYMBOLS[clean].tradingViewSymbol;
  }

  // Forex à 6 caractères sans préfixe
  if (clean.length === 6 && !clean.includes(':')) {
    return `FX:${clean}`;
  }

  return clean;
}

/**
 * Normalise l'intervalle AlgoTrading vers le code de résolution TradingView
 */
export function resolveTradingViewResolution(timeframe: string): string {
  switch (timeframe) {
    case '1': return '1';
    case '5': return '5';
    case '15': return '15';
    case '60': return '60';
    case '240': return '240';
    case 'D':
    case '1d': return 'D';
    default: return '15';
  }
}

/**
 * Traduit une liste d'indicateurs vers les études officielles TradingView
 */
export function resolveTradingViewStudies(indicators: string[]): string[] {
  const studies: string[] = [];
  if (indicators.includes('RSI')) studies.push('RSI@tv-basicstudies');
  if (indicators.includes('MACD')) studies.push('MACD@tv-basicstudies');
  if (indicators.includes('Bollinger Bands')) studies.push('BB@tv-basicstudies');
  if (indicators.includes('EMA')) studies.push('MAExp@tv-basicstudies');
  if (indicators.includes('SMA')) studies.push('MASimple@tv-basicstudies');
  return studies.length > 0 ? studies : ['RSI@tv-basicstudies', 'MASimple@tv-basicstudies'];
}
