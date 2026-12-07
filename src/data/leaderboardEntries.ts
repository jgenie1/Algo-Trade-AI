export interface LeaderboardEntry {
  rank: number;
  name: string;
  creator: string;
  strategy: string;
  strategyCategory: string;
  defaultPair: string;
  pnl: string;
  monthlyPnlVal: number;
  winRate: string;
  winRateVal: number;
  drawdown: string;
  riskLevel: 'FAIBLE' | 'MODÉRÉ' | 'ÉLEVÉ';
  followers: number;
  aiModel: string;
  timeframe: '24H' | '7D' | '30D' | 'ALL';
  stopLossPct: number;
  takeProfitPct: number;
  pumpMode?: 'PRECOCE' | 'MOMENTUM' | 'RAYDIUM';
}

/**
 * Modèles de stratégies quantitatives officiels (zéro rendement ou win-rate fictif).
 * Les performances réelles sont calculées dynamiquement à partir des trades clôturés de l'utilisateur.
 */
export const DEMO_LEADERBOARD_ENTRIES: LeaderboardEntry[] = [
  {
    rank: 1,
    name: "AI Autopilot Forex (EUR/USD)",
    creator: "AlgoTrade Quant Engine",
    strategy: "AI Autopilot (Machine à Cash)",
    strategyCategory: "AI Autopilot (Machine à Cash)",
    defaultPair: "FX:EURUSD",
    pnl: "0.0 % (Backtest requis)",
    monthlyPnlVal: 0,
    winRate: "N/A",
    winRateVal: 0,
    drawdown: "0.0%",
    riskLevel: "MODÉRÉ",
    followers: 0,
    aiModel: "EMA 20/50/200 + ADX + RSI",
    timeframe: "30D",
    stopLossPct: 2.5,
    takeProfitPct: 5.5
  },
  {
    rank: 2,
    name: "AI Autopilot GBP/USD",
    creator: "AlgoTrade Quant Engine",
    strategy: "AI Autopilot (Machine à Cash)",
    strategyCategory: "AI Autopilot (Machine à Cash)",
    defaultPair: "FX:GBPUSD",
    pnl: "0.0 % (Backtest requis)",
    monthlyPnlVal: 0,
    winRate: "N/A",
    winRateVal: 0,
    drawdown: "0.0%",
    riskLevel: "MODÉRÉ",
    followers: 0,
    aiModel: "EMA 20/50/200 + MACD",
    timeframe: "30D",
    stopLossPct: 2.5,
    takeProfitPct: 5.5
  },
  {
    rank: 3,
    name: "RSI Pullback Or (XAU/USD)",
    creator: "AlgoTrade Quant Engine",
    strategy: "RSI Pullback",
    strategyCategory: "RSI Pullback",
    defaultPair: "GOLD",
    pnl: "0.0 % (Backtest requis)",
    monthlyPnlVal: 0,
    winRate: "N/A",
    winRateVal: 0,
    drawdown: "0.0%",
    riskLevel: "FAIBLE",
    followers: 0,
    aiModel: "RSI 14 + ATR + EMA 200",
    timeframe: "30D",
    stopLossPct: 2.0,
    takeProfitPct: 4.5
  },
  {
    rank: 4,
    name: "EMA Cross Crypto (BTC/USDT)",
    creator: "AlgoTrade Quant Engine",
    strategy: "EMA Cross",
    strategyCategory: "EMA Cross",
    defaultPair: "BTC",
    pnl: "0.0 % (Backtest requis)",
    monthlyPnlVal: 0,
    winRate: "N/A",
    winRateVal: 0,
    drawdown: "0.0%",
    riskLevel: "MODÉRÉ",
    followers: 0,
    aiModel: "EMA 20/50/200 + Break-Even 1.2R",
    timeframe: "30D",
    stopLossPct: 3.0,
    takeProfitPct: 6.5
  }
];

export const REAL_LEADERBOARD_ENTRIES: LeaderboardEntry[] = [
  {
    rank: 1,
    name: "Pump.fun Sniper (Précoce)",
    creator: "AlgoTrade On-Chain Engine",
    strategy: "Solana Sniper (Ultra-Précoce)",
    strategyCategory: "Pump.fun Sniper Bot",
    defaultPair: "SOL:$WIF",
    pnl: "0.0 % (Aucun trade réel)",
    monthlyPnlVal: 0,
    winRate: "N/A",
    winRateVal: 0,
    drawdown: "0.0%",
    riskLevel: "ÉLEVÉ",
    followers: 0,
    aiModel: "Bonding Curve + Anti-Rug",
    timeframe: "30D",
    stopLossPct: 15.0,
    takeProfitPct: 45.0,
    pumpMode: "PRECOCE"
  },
  {
    rank: 2,
    name: "Pump.fun Sniper (Momentum)",
    creator: "AlgoTrade On-Chain Engine",
    strategy: "Solana Sniper (Momentum)",
    strategyCategory: "Pump.fun Sniper Bot",
    defaultPair: "SOL:$BONK",
    pnl: "0.0 % (Aucun trade réel)",
    monthlyPnlVal: 0,
    winRate: "N/A",
    winRateVal: 0,
    drawdown: "0.0%",
    riskLevel: "MODÉRÉ",
    followers: 0,
    aiModel: "Volume + Engagement Filter",
    timeframe: "30D",
    stopLossPct: 12.0,
    takeProfitPct: 36.0,
    pumpMode: "MOMENTUM"
  },
  {
    rank: 3,
    name: "Raydium Migration Watcher",
    creator: "AlgoTrade On-Chain Engine",
    strategy: "Raydium Migration Frontrun",
    strategyCategory: "Pump.fun Sniper Bot",
    defaultPair: "SOL:RAYDIUM",
    pnl: "0.0 % (Aucun trade réel)",
    monthlyPnlVal: 0,
    winRate: "N/A",
    winRateVal: 0,
    drawdown: "0.0%",
    riskLevel: "FAIBLE",
    followers: 0,
    aiModel: "Raydium Curve Watcher",
    timeframe: "30D",
    stopLossPct: 8.0,
    takeProfitPct: 24.0,
    pumpMode: "RAYDIUM"
  }
];
