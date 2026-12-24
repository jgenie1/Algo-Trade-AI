"use client";

import { useAppState } from '@/context/AppContext';
import { saveBotLearnings } from '@/lib/firebase';
import { resolveLivePrice } from '@/lib/symbolUtils';
import { formatSmartPnl,getRealMarketBasePrice,isRealOnChainPosition } from '@/lib/utils';
import { getSessionSolanaPrivateKey } from '@/lib/sessionKeyStore';
import { recordTradeTelemetry } from '@/services/aiClosedLoopLearningService';
import { hydrateBinanceSecretFromVault } from '@/services/binanceMcpService';
import { closeRealMt5Position, placeRealBinanceOrder } from '@/services/realExecutionRouter';
import { fetchCoinMarketCapQuotes } from '@/services/coinmarketcapService';
import {
  calculatePumpCoinPriceInSol,
  checkSolanaNetworkHealth,
  executeJupiterSwap,
  executeRealPumpTrade,
  fetchLiveWalletBalance,
  fetchPumpCoin,
  SOLANA_TOKEN_MINTS
} from '@/services/pumpFunService';
import { fetchLiveMarketData } from '@/services/yahooFinanceService';
import { useEffect,useRef,useState } from 'react';

export const currencyPairs = [
  { value: 'ALL', label: '🌐 Toutes les Paires (Scan Multi-Actifs Continu)', ticker: 'ALL' },
  { value: 'FX:EURUSD', label: 'EUR/USD', ticker: 'EURUSD=X' },
  { value: 'FX:GBPUSD', label: 'GBP/USD', ticker: 'GBPUSD=X' },
  { value: 'FX:USDJPY', label: 'USD/JPY', ticker: 'JPY=X' },
  { value: 'FX:AUDUSD', label: 'AUD/USD', ticker: 'AUDUSD=X' },
  { value: 'FX:USDCAD', label: 'USD/CAD', ticker: 'CAD=X' },
  { value: 'FX:USDCHF', label: 'USD/CHF', ticker: 'CHF=X' },
  { value: 'FX:EURGBP', label: 'EUR/GBP', ticker: 'EURGBP=X' },
  { value: 'FX:EURJPY', label: 'EUR/JPY', ticker: 'EURJPY=X' },
  { value: 'FX:GBPJPY', label: 'GBP/JPY', ticker: 'GBPJPY=X' },
  { value: 'BTC', label: 'BTC/USD', ticker: 'BTC-USD' },
  { value: 'ETH', label: 'ETH/USD', ticker: 'ETH-USD' },
  { value: 'SOL', label: 'SOL/USD', ticker: 'SOL-USD' },
  { value: 'BNB', label: 'BNB/USD', ticker: 'BNB-USD' },
  { value: 'XRP', label: 'XRP/USD', ticker: 'XRP-USD' },
  { value: 'ADA', label: 'ADA/USD', ticker: 'ADA-USD' },
  { value: 'DOGE', label: 'DOGE/USD', ticker: 'DOGE-USD' },
  { value: 'LINK', label: 'LINK/USD', ticker: 'LINK-USD' },
  { value: 'AVAX', label: 'AVAX/USD', ticker: 'AVAX-USD' },
  { value: 'GOLD', label: 'GOLD/USD', ticker: 'GC=F' },
  { value: 'SILVER', label: 'SILVER/USD', ticker: 'SI=F' },
  { value: 'OIL', label: 'OIL/USD', ticker: 'CL=F' },
];

export const timeframes = [
  { value: '1', label: '1 min (Scalping)' },
  { value: '5', label: '5 min (Intraday Momentum)' },
  { value: '15', label: '15 min (Intraday Standard)' },
  { value: '60', label: '1 heure (Swing Trading)' },
  { value: '240', label: '4 heures (Tendance Majeure)' },
];

import type {
  BotInstance,
  BotLearning,
  BotLog,
  ClosedPosition,
  Position
} from '@/types';

export type { BotInstance,BotLearning,BotLog,ClosedPosition,Position };


/**
 * MOTEUR D'EXÉCUTION DU TRADING EN TEMPS RÉEL & REAL-TIME ON-CHAIN ENGINE
 * Gère le stream WebSocket Binance, le scanner Pump.fun Solana, l'exécution Web3
 * et le suivi déterministe des indicateurs de marché.
 */
export function useTradingEngine() {
  const {
    tradingMode,
    balance,
    setBalance,
    reserveVault,
    setReserveVault,
    reserveVaultSol,
    setReserveVaultSol,
    activePositions,
    setActivePositions,
    closedPositions,
    setClosedPositions,
    bots,
    setBots,
    botLogs,
    setBotLogs,
    botLearnings,
    setBotLearnings,
    setTransactions,
    resetDemoData,
    isLoading: isAppLoading
  } = useAppState();

  const [equity, setEquity] = useState<number>(10000);
  const [selectedPair, setSelectedPair] = useState<string>('FX:EURUSD');
  const [livePrices, setLivePrices] = useState<{ [key: string]: number }>({});
  const [priceDirections, setPriceDirections] = useState<{ [key: string]: 'up' | 'down' | 'flat' }>({});
  const [isLoadingPrice, setIsLoadingPrice] = useState<boolean>(false);
  const [selectedPosition, setSelectedPosition] = useState<Position | null>(null);
  const [solanaPubKey, setSolanaPubKey] = useState<string>('');
  const [solanaBalance, setSolanaBalance] = useState<number | null>(null);
  const [evmBalance, setEvmBalance] = useState<number | null>(null);
  const [walletChain, setWalletChain] = useState<'Solana' | 'BSC' | 'Ethereum' | null>(null);
  const [isSolanaWalletActive, setIsSolanaWalletActive] = useState<boolean>(false);
  const [rpcLatency, setRpcLatency] = useState<number | null>(null);
  const [nodeBlockHeight, setNodeBlockHeight] = useState<number | null>(null);
  const [isMounted, setIsMounted] = useState(false);

  // Fast unconditional mount flag & Binance vault rehydration
  useEffect(() => {
    setIsMounted(true);
    if (typeof window === 'undefined') return;
    hydrateBinanceSecretFromVault().catch(() => {});
  }, []);

  // Wallet & Network Sync (Solana + EVM MetaMask)
  useEffect(() => {
    if (!isMounted) return;

    // Helper: fetch Solana balance for browser wallet address (Phantom/Solflare)
    const fetchBrowserSolanaBalance = async (): Promise<boolean> => {
      try {
        const storedWallet = localStorage.getItem('connected_web3_wallet');
        if (!storedWallet) return false;
        const parsed = JSON.parse(storedWallet) as { address: string; chain: string; name: string };
        if (!parsed || parsed.chain !== 'Solana' || !parsed.address) return false;

        // Instantly activate Solana wallet state from localStorage so UI shows connected immediately!
        setSolanaPubKey(parsed.address);
        setIsSolanaWalletActive(true);
        setWalletChain('Solana');

        // Fetch exact balance from Solana RPC using public endpoints fallback
        const { Connection, PublicKey } = await import('@solana/web3.js');
        const pubKey = new PublicKey(parsed.address);

        const customRpc = localStorage.getItem('settings_rpc_url');
        const proxyRpc = typeof window !== 'undefined' ? `${window.location.origin}/api/solana-rpc` : '';
        const rpcEndpoints = [
          proxyRpc,
          customRpc,
          'https://solana-rpc.publicnode.com',
          'https://solana-mainnet.rpc.extrnode.com'
        ].filter(Boolean) as string[];

        for (const rpcUrl of rpcEndpoints) {
          try {
            const connection = new Connection(rpcUrl, { commitment: 'confirmed' });
            const lamports = await connection.getBalance(pubKey);
            const sol = lamports / 1e9;
            setSolanaBalance(sol);
            if (typeof window !== 'undefined') {
              localStorage.setItem('trade_solana_balance', sol.toString());
            }
            return true;
          } catch (rpcErr) {}
        }
        return true;
      } catch (e) {
        console.warn('[Wallet] Browser Solana balance fetch failed:', e);
        return false;
      }
    };

    // Helper: fetch EVM (ETH/BNB) balance from MetaMask / Trust Wallet
    const fetchEvmBalance = async () => {
      try {
        const storedWallet = localStorage.getItem('connected_web3_wallet');
        if (!storedWallet) return;
        const parsed = JSON.parse(storedWallet) as { address: string; chain: 'Solana' | 'BSC' | 'Ethereum' };
        if (parsed.chain === 'Solana') return; // handled by Solana path
        const win = window as any;
        const provider = win.ethereum || win.coinbaseWalletExtension;
        if (!provider || !parsed.address) return;
        // eth_getBalance returns hex wei
        const balHex: string = await provider.request({
          method: 'eth_getBalance',
          params: [parsed.address, 'latest']
        });
        const balWei = parseInt(balHex, 16);
        const balNative = balWei / 1e18; // convert wei → ETH / BNB
        setEvmBalance(balNative);
        setWalletChain(parsed.chain);
      } catch (e) {
        console.warn('[Wallet] EVM balance fetch failed:', e);
      }
    };

    const updateWalletAndStatus = async () => {
      // 1. Try direct live wallet balance sync (Phantom / Solflare / Server key / EVM)
      try {
        const liveRes = await fetchLiveWalletBalance();
        if (liveRes && liveRes.success) {
          if (liveRes.solanaPubKey) {
            setSolanaPubKey(liveRes.solanaPubKey);
            setIsSolanaWalletActive(true);
          }
          if (liveRes.solanaBalance !== null) {
            setSolanaBalance(liveRes.solanaBalance);
            if (typeof window !== 'undefined') {
              localStorage.setItem('trade_solana_balance', liveRes.solanaBalance.toString());
            }
          }
          if (liveRes.evmBalance !== null) {
            setEvmBalance(liveRes.evmBalance);
          }
          if (liveRes.walletChain) {
            setWalletChain(liveRes.walletChain as 'Solana' | 'BSC' | 'Ethereum' | null);
          }
        } else {
          // Fallback if needed
          const solanaOk = await fetchBrowserSolanaBalance();
          if (!solanaOk) {
            setIsSolanaWalletActive(false);
            await fetchEvmBalance();
          }
        }
      } catch (err) {
        console.warn('[Wallet] Live balance sync warning:', err);
      }

      // 4. Solana network health check (for latency display)
      checkSolanaNetworkHealth().then(res => {
        if (res && res.success && res.latency !== undefined && res.blockHeight !== undefined) {
          setRpcLatency(res.latency);
          setNodeBlockHeight(res.blockHeight);
        } else {
          setRpcLatency(null);
          setNodeBlockHeight(null);
        }
      });
    };

    updateWalletAndStatus();
    refreshWalletRef.current = updateWalletAndStatus;
    if (typeof window !== 'undefined') {
      window.addEventListener('web3_wallet_updated', updateWalletAndStatus);
      window.addEventListener('storage', updateWalletAndStatus);
    }
    // Poll every 10 seconds for blockchain balance detection (in addition to instant event triggers)
    const interval = setInterval(updateWalletAndStatus, 10000);
    return () => {
      if (typeof window !== 'undefined') {
        window.removeEventListener('web3_wallet_updated', updateWalletAndStatus);
        window.removeEventListener('storage', updateWalletAndStatus);
      }
      clearInterval(interval);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isMounted]);


  // 1. Live Production Binance WebSocket Ticker for Crypto (100% Real Market Data Feed, Zero Simulation)
  useEffect(() => {
    if (!isMounted) return;

    let bws: WebSocket | null = null;
    let reconnectTimer: NodeJS.Timeout;

    const connectBinanceWs = () => {
      try {
        const streams = [
          'btcusdt@miniTicker',
          'ethusdt@miniTicker',
          'solusdt@miniTicker',
          'bnbusdt@miniTicker',
          'xrpusdt@miniTicker',
          'adausdt@miniTicker',
          'dogeusdt@miniTicker',
          'linkusdt@miniTicker',
          'avaxusdt@miniTicker'
        ].join('/');

        bws = new WebSocket(`wss://stream.binance.com:9443/ws/${streams}`);

        let pendingPrices: Record<string, number> = {};
        let pendingDirections: Record<string, 'up' | 'down' | 'flat'> = {};
        let batchTimer: NodeJS.Timeout | null = null;
        let lastFlush = Date.now();

        const flushBatch = () => {
          if (batchTimer) {
            clearTimeout(batchTimer);
            batchTimer = null;
          }
          const toUpdate = { ...pendingPrices };
          const dirsToUpdate = { ...pendingDirections };
          pendingPrices = {};
          pendingDirections = {};
          lastFlush = Date.now();

          if (Object.keys(toUpdate).length > 0) {
            livePricesRef.current = { ...livePricesRef.current, ...toUpdate };
            setLivePrices(prev => ({ ...prev, ...toUpdate }));
            if (Object.keys(dirsToUpdate).length > 0) {
              setPriceDirections(dirs => ({ ...dirs, ...dirsToUpdate }));
            }
          }
        };

        bws.onmessage = (event) => {
          try {
            const raw = JSON.parse(event.data);
            if (raw && raw.s && raw.c) {
              const pairSymbol = raw.s.toLowerCase();
              const BINANCE_MAP: Record<string, string> = {
                'btcusdt': 'BTC',
                'ethusdt': 'ETH',
                'solusdt': 'SOL',
                'bnbusdt': 'BNB',
                'xrpusdt': 'XRP',
                'adausdt': 'ADA',
                'dogeusdt': 'DOGE',
                'linkusdt': 'LINK',
                'avaxusdt': 'AVAX',
              };

              const pairKey = BINANCE_MAP[pairSymbol];
              if (pairKey) {
                const livePrice = parseFloat(raw.c);
                if (!isNaN(livePrice) && livePrice > 0) {
                  const oldPrice = livePricesRef.current[pairKey];
                  if (oldPrice && oldPrice !== livePrice) {
                    const dir = livePrice > oldPrice ? 'up' : 'down';
                    pendingDirections[pairKey] = dir;
                    pendingDirections[`${pairKey}-USD`] = dir;
                  }
                  pendingPrices[pairKey] = livePrice;
                  pendingPrices[`${pairKey}-USD`] = livePrice;
                  const now = Date.now();
                  wsUpdatedAtRef.current[pairKey] = now;
                  wsUpdatedAtRef.current[`${pairKey}-USD`] = now;

                  if (now - lastFlush >= 300) {
                    flushBatch();
                  } else if (!batchTimer) {
                    batchTimer = setTimeout(flushBatch, 300 - (now - lastFlush));
                  }
                }
              }
            }
          } catch (e) {}
        };

        bws.onerror = () => {};
        bws.onclose = () => {
          if (batchTimer) clearTimeout(batchTimer);
          reconnectTimer = setTimeout(connectBinanceWs, 3000);
        };
      } catch (e) {}
    };

    connectBinanceWs();
    return () => {
      if (bws) bws.close();
      clearTimeout(reconnectTimer);
    };
  }, [isMounted]);

  // 2. Real-Time Market API & On-Chain Solana Pump.fun Data Loop (every 3 seconds)
  useEffect(() => {
    const updatePrices = async () => {
      setIsLoadingPrice(true);
      const currentPositions = Array.isArray(activePositionsRef.current) ? activePositionsRef.current : [];
      const currentBots = Array.isArray(botsRef.current) ? botsRef.current : [];
      const uniquePairs = Array.from(new Set([
        selectedPair,
        ...currentPositions.map(p => p && p.pair),
        ...currentBots.filter(b => b && b.status === 'RUNNING').map(b => b.pair)
      ]));

      const validPairs = uniquePairs.filter(p => p && p !== 'ALL' && p !== 'SOLANA' && p !== 'SOL:MEME');
      const newPrices: { [key: string]: number } = {};
      const newDirections: { [key: string]: 'up' | 'down' | 'flat' } = {};

      await Promise.allSettled(
        validPairs.map(async (pairVal) => {
          if (pairVal.startsWith('SOL:')) {
            const parts = pairVal.split(':');
            if (parts.length >= 2) {
              const mint = parts[1];
              try {
                // Try DexScreener real-time API first for exact live price
                const dexRes = await fetch(`https://api.dexscreener.com/latest/dex/tokens/${mint}`, { cache: 'no-store' });
                if (dexRes.ok) {
                  const dexData = await dexRes.json();
                  if (dexData && Array.isArray(dexData.pairs) && dexData.pairs.length > 0) {
                    const bestPair = dexData.pairs[0];
                    const dexPriceSol = parseFloat(bestPair.priceNative);
                    if (!isNaN(dexPriceSol) && dexPriceSol > 0) {
                      newPrices[pairVal] = dexPriceSol;
                      const oldPrice = livePricesRef.current[pairVal];
                      if (oldPrice) {
                        newDirections[pairVal] = dexPriceSol > oldPrice ? 'up' : dexPriceSol < oldPrice ? 'down' : 'flat';
                      }
                      return;
                    }
                  }
                }

                // Fallback to Pump.fun live bonding curve reserves
                const coin = await fetchPumpCoin(mint);
                if (coin) {
                  const lastClose = calculatePumpCoinPriceInSol(coin);
                  newPrices[pairVal] = lastClose;
                  const oldPrice = livePricesRef.current[pairVal];
                  if (oldPrice) {
                    newDirections[pairVal] = lastClose > oldPrice ? 'up' : lastClose < oldPrice ? 'down' : 'flat';
                  }
                }
              } catch (e) {}
            }
          } else {
            try {
              const cleanSym = pairVal.replace('FX:', '').replace('-USD', '').replace('=', '').toUpperCase();
              const wsLastTick = wsUpdatedAtRef.current[cleanSym] || wsUpdatedAtRef.current[pairVal] || 0;
              const hasFreshWsPrice = (Date.now() - wsLastTick) < 8000 && (livePricesRef.current[pairVal] || livePricesRef.current[cleanSym]);

              const candles = await fetchLiveMarketData(pairVal, '15');
              if (candles.length > 0 && !hasFreshWsPrice) {
                const lastClose = candles[candles.length - 1].close;
                newPrices[pairVal] = lastClose;
                const oldPrice = livePricesRef.current[pairVal];
                if (oldPrice) {
                  newDirections[pairVal] = lastClose > oldPrice ? 'up' : lastClose < oldPrice ? 'down' : 'flat';
                }
              } else if (hasFreshWsPrice && livePricesRef.current[cleanSym] && !livePricesRef.current[pairVal]) {
                newPrices[pairVal] = livePricesRef.current[cleanSym];
              }
            } catch (e) {}
          }
        })
      );

      // Fetch CoinMarketCap quote for USD rate hydration; only set livePrices['SOL'] if Binance WS/REST is not already active
      try {
        const cmcSol = await fetchCoinMarketCapQuotes(['SOL']);
        if (cmcSol && cmcSol['SOL']?.quote?.USD?.price) {
          const solCmcPrice = cmcSol['SOL'].quote.USD.price;
          const solWsFresh = (Date.now() - (wsUpdatedAtRef.current['SOL'] || 0)) < 10000;
          if (!solWsFresh && !livePricesRef.current['SOL'] && !newPrices['SOL']) {
            newPrices['SOL-USD'] = solCmcPrice;
            newPrices['SOL'] = solCmcPrice;
          }
        }
      } catch (e) {}

      if (Object.keys(newPrices).length > 0) {
        livePricesRef.current = { ...livePricesRef.current, ...newPrices };
        setLivePrices(prev => ({ ...prev, ...newPrices }));
        setPriceDirections(prev => ({ ...prev, ...newDirections }));
      }
      setIsLoadingPrice(false);
    };

    updatePrices();
    const interval = setInterval(updatePrices, 3000);
    return () => clearInterval(interval);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedPair, activePositions.length, bots.length]);





  // Compute live equity based on free balance, locked margins, active bots and live PnL for current tradingMode
  useEffect(() => {
    let totalManualPnL = 0;
    let lockedManualMargin = 0;

    const manualPositions = (Array.isArray(activePositions) ? activePositions : []).filter(p => p && !p.botId && (isRealOnChainPosition(p) ? 'REAL' : 'DEMO') === tradingMode);
    manualPositions.forEach(p => {
      const entry = typeof p.entryPrice === 'number' && !isNaN(p.entryPrice) && p.entryPrice > 0 ? p.entryPrice : getRealMarketBasePrice(p.pair || 'SOL');
      const current = livePrices[p.pair] || entry;
      const priceDiff = current - entry;
      const pctDiff = entry > 0 ? (priceDiff / entry) : 0;
      const lev = typeof p.leverage === 'number' && !isNaN(p.leverage) ? p.leverage : 1;
      const amt = typeof p.amount === 'number' && !isNaN(p.amount) ? p.amount : 0;
      const isLong = p.type === 'BUY' || (p.type as string) === 'LONG';
      const rawProfit = pctDiff * amt * lev * (isLong ? 1 : -1);
      if (!isNaN(rawProfit)) {
        totalManualPnL += rawProfit;
      }
      if (!isNaN(amt)) {
        lockedManualMargin += amt;
      }
    });

    let activeBotsCapitalAndPnL = 0;
    (Array.isArray(bots) ? bots : []).filter(b => b && (b.mode === 'REAL' ? 'REAL' : 'DEMO') === tradingMode).forEach(b => {
      if (!b || b.status !== 'RUNNING') return;
      const cap = tradingMode === 'REAL' ? 0 : (typeof b.capital === 'number' && !isNaN(b.capital) ? b.capital : 0);
      const botPnL = typeof b.pnl === 'number' && !isNaN(b.pnl) ? b.pnl : (typeof b.netProfit === 'number' && !isNaN(b.netProfit) ? b.netProfit : 0);
      activeBotsCapitalAndPnL += cap + botPnL;
    });

    const isRealMode = tradingMode === 'REAL';
    const safeBal = isRealMode
      ? (solanaBalance !== null ? solanaBalance : (evmBalance !== null ? evmBalance : 0))
      : (typeof balance === 'number' && !isNaN(balance) ? balance : 10000);

    const safeVault = isRealMode
      ? (Number(reserveVaultSol) || 0)
      : (typeof reserveVault === 'number' && !isNaN(reserveVault) ? reserveVault : 0);

    const calcEquity = safeBal + lockedManualMargin + activeBotsCapitalAndPnL + totalManualPnL + safeVault;

    setEquity(isNaN(calcEquity) ? safeBal : parseFloat(calcEquity.toFixed(isRealMode ? 4 : 2)));
  }, [activePositions, livePrices, balance, bots, reserveVault, reserveVaultSol, solanaBalance, evmBalance, tradingMode]);

  // Refs for intervals
  const botsRef = useRef(bots);
  const activePositionsRef = useRef(activePositions);
  const livePricesRef = useRef(livePrices);
  const wsUpdatedAtRef = useRef<Record<string, number>>({});
  const tradingModeRef = useRef(tradingMode);
  const balanceRef = useRef(balance);
  const reserveVaultRef = useRef(reserveVault);
  const reserveVaultSolRef = useRef(reserveVaultSol);
  const solanaBalanceRef = useRef(solanaBalance);
  const botCooldownsRef = useRef<Record<string, number>>({});
  const closingPositionsRef = useRef<Record<string, boolean>>({});

  const closePositionByIdRef = useRef<(posIdOrPos: string | Position, exitPrice: number, reason: string) => void>(() => {});
  const refreshWalletRef = useRef<() => void>(() => {});
  const addBotLogRef = useRef<(botId: string, botName: string, message: string, type: 'info' | 'trade' | 'error') => void>(() => {});

  useEffect(() => {
    botsRef.current = bots;
    activePositionsRef.current = activePositions;
    livePricesRef.current = livePrices;
    tradingModeRef.current = tradingMode;
    balanceRef.current = balance;
    reserveVaultRef.current = reserveVault;
    reserveVaultSolRef.current = reserveVaultSol;
    solanaBalanceRef.current = solanaBalance;
  }, [bots, activePositions, livePrices, tradingMode, balance, reserveVault, reserveVaultSol, solanaBalance]);

  // Global Position Monitor & Automatic Stop-Loss / Take-Profit Guardian
  useEffect(() => {
    const checkStops = () => {
      const positions = activePositionsRef.current;
      if (positions.length === 0) return;

      positions.forEach(p => {
        const current = resolveLivePrice(p.pair, livePricesRef.current) || (typeof p.currentPrice === 'number' && p.currentPrice > 0 ? p.currentPrice : getRealMarketBasePrice(p.pair));

        if (!current || current <= 0) return;

        const isLong = p.type === 'BUY' || p.type === 'LONG';
        const entry = typeof p.entryPrice === 'number' && p.entryPrice > 0 ? p.entryPrice : current;

        // Anti-Erreur d'Échelle (Sanity Check) :
        // Uniquement pour les paires Forex si l'écart de prix dépasse un facteur 8 (écart d'unité API externe)
        if (p.pair.startsWith('FX:') && entry > 0 && (current / entry > 8 || current / entry < 0.125)) {
          return;
        }

        const isMemeToken = p.pair.startsWith('SOL:');

        // Initialisation automatique et sécurisée du Stop-Loss et Take-Profit UNIQUEMENT si non définis
        let slUpdated = false;
        let calculatedSl = p.sl;
        let calculatedTp = p.tp;

        if ((!p.sl || isNaN(p.sl)) && !p.isCustomSl) {
          const slRatio = isMemeToken ? 0.075 : 0.018;
          calculatedSl = isLong ? (entry * (1 - slRatio)) : (entry * (1 + slRatio));
          p.sl = calculatedSl;
          slUpdated = true;
        }
        if ((!p.tp || isNaN(p.tp)) && !p.isCustomTp) {
          const tpRatio = isMemeToken ? 0.18 : 0.036;
          calculatedTp = isLong ? (entry * (1 + tpRatio)) : (entry * (1 - tpRatio));
          p.tp = calculatedTp;
          slUpdated = true;
        }

        if (slUpdated) {
          setActivePositions(prev => prev.map(item => item.id === p.id ? { ...item, sl: calculatedSl, tp: calculatedTp } : item));
        }

        // VERROUILLAGE DES PROFITS EN MULTI-PALIERS DYNAMIQUES & TRAILING STOP INTELLIGENT
        // S'applique UNIQUEMENT si l'utilisateur n'a pas fixé son propre Stop-Loss personnalisé (isCustomSl)
        const lev = p.leverage || 1;
        const priceDiff = current - entry;
        const pctDiff = entry > 0 ? (priceDiff / entry) : 0;
        const liveProfit = pctDiff * (p.amount || 1) * lev * (isLong ? 1 : -1);
        const livePnlPct = pctDiff * lev * (isLong ? 100 : -100);
        const prevTier = p.trailingTier || 0;
        let nextTier = prevTier;

        if (!p.isCustomSl) {
        if (isLong) {
          // Si highestPrice est absent ou incohérent (ex: inférieur au P.R.U), l'ancrer sur entry
          const currentHighest = (p.highestPrice && p.highestPrice >= entry) ? p.highestPrice : entry;
          const peakPrice = Math.max(current, currentHighest);
          if (peakPrice > currentHighest) {
            p.highestPrice = peakPrice;
          }

          const peakGainPct = entry > 0 ? (peakPrice - entry) / entry : 0;
          const peakLeveragedPct = peakGainPct * lev * 100;
          const nextHighestPnlPct = Math.max(p.highestPnlPct || 0, peakLeveragedPct);
          let updatedSl = p.sl;
          const isBoosted = !!p.isAiPatternBoosted;

          // Garde-fou strict : un Stop-Loss Trailing LONG ne peut JAMAIS être remonté au-dessus du cours actuel (évite toute auto-liquidation)
          const ratchetLongSl = (candidateSl: number, tier: number) => {
            if (current > entry && candidateSl < current * 0.999) {
              if (!updatedSl || candidateSl > updatedSl) {
                updatedSl = candidateSl;
              }
              nextTier = Math.max(nextTier, tier);
            }
          };

          if (isMemeToken) {
            // Configuration pour Meme Coins (Volatilité Élevée - Prise de profit explosive)
            // Palier 1 : Breakeven sécurisé (+1.5% net garanti) dès +4.5% / +5.0%
            const beThreshold = isBoosted ? 0.040 : 0.048;
            if (peakGainPct >= beThreshold) {
              ratchetLongSl(entry * 1.015, 1);
            }
            // Palier 2 : Verrouillage de profit garanti (+4.5% net) dès +8.5%
            const p2Threshold = isBoosted ? 0.075 : 0.085;
            if (peakGainPct >= p2Threshold) {
              ratchetLongSl(entry * 1.045, 2);
            }
            // Palier 3 : Verrouillage de profit sécurisé étendu (+9.0% net) dès +15.0%
            const p3Threshold = isBoosted ? 0.130 : 0.150;
            if (peakGainPct >= p3Threshold) {
              ratchetLongSl(entry * 1.090, 3);
            }
            // Palier 4 : Trailing Stop Runner dynamique dès +22%
            const p4Threshold = isBoosted ? 0.190 : 0.220;
            if (peakGainPct >= p4Threshold) {
              ratchetLongSl(peakPrice * 0.930, 4);
            }
          } else if (p.pair.startsWith('FX:') || p.pair === 'GOLD' || p.pair === 'SILVER' || p.pair === 'OIL') {
            // Configuration Forex & Matières Premières (Haute précision, tendance continue)
            // Palier 1 : Breakeven sécurisé (+0.40% net garanti) dès +1.40%
            const beThreshold = isBoosted ? 0.012 : 0.014;
            if (peakGainPct >= beThreshold) {
              ratchetLongSl(entry * 1.0040, 1);
            }
            // Palier 2 : Verrouillage de profit (+1.20% net) dès +2.40%
            const p2Threshold = isBoosted ? 0.020 : 0.024;
            if (peakGainPct >= p2Threshold) {
              ratchetLongSl(entry * 1.0120, 2);
            }
            // Palier 3 : Verrouillage étendu (+2.20% net) dès +3.80%
            const p3Threshold = isBoosted ? 0.032 : 0.038;
            if (peakGainPct >= p3Threshold) {
              ratchetLongSl(entry * 1.0220, 3);
            }
            // Palier 4 : Trailing Stop Runner dès +5.0%
            const p4Threshold = isBoosted ? 0.045 : 0.050;
            if (peakGainPct >= p4Threshold) {
              ratchetLongSl(peakPrice * 0.982, 4);
            }
          } else {
            // Configuration Crypto Standard (SOL, BTC, ETH, etc. : seuils sains laissant respirer les tendances)
            // Palier 1 : Breakeven sécurisé (+0.60% garanti) dès +2.20%
            const beThreshold = isBoosted ? 0.018 : 0.022;
            if (peakGainPct >= beThreshold) {
              ratchetLongSl(entry * 1.0060, 1);
            }
            // Palier 2 : Verrouillage de profit garanti (+1.80% net) dès +3.60%
            const p2Threshold = isBoosted ? 0.030 : 0.036;
            if (peakGainPct >= p2Threshold) {
              ratchetLongSl(entry * 1.0180, 2);
            }
            // Palier 3 : Verrouillage de profit garanti étendu (+3.50% net) dès +5.50%
            const p3Threshold = isBoosted ? 0.048 : 0.055;
            if (peakGainPct >= p3Threshold) {
              ratchetLongSl(entry * 1.0350, 3);
            }
            // Palier 4 : Trailing Stop Runner dynamique dès +7.50%
            const p4Threshold = isBoosted ? 0.065 : 0.075;
            if (peakGainPct >= p4Threshold) {
              ratchetLongSl(peakPrice * 0.970, 4);
            }
          }

          const isBeLocked = Boolean(updatedSl && updatedSl > entry);
          const hasSignificantPnlDelta = Math.abs((p.pnl || 0) - liveProfit) > (isRealOnChainPosition(p) ? 0.0005 : 0.25);

          if (updatedSl !== p.sl || peakPrice > currentHighest || nextTier !== prevTier || hasSignificantPnlDelta) {
            p.sl = updatedSl;
            p.highestPrice = peakPrice;
            p.highestPnlPct = nextHighestPnlPct;
            p.trailingTier = nextTier;
            p.isBreakEvenLocked = isBeLocked;
            p.currentPrice = current;
            p.pnl = liveProfit;
            p.pnlPercent = livePnlPct;

            if (nextTier > prevTier && updatedSl) {
              const cleanPair = p.pair.replace('FX:', '').replace('-USD', '').replace('=', '').replace('SOL:', '');
              const tierNames = ['', 'Break-Even Sécurisé', 'Palier Profit 2', 'Palier Profit 3', 'Trailing Runner Actif'];
              addBotLogRef.current(
                p.botId || 'manual',
                p.botId ? 'Trailing Guardian' : 'Manuel',
                `[🛡️ PROTECTION AUTO - ${tierNames[nextTier] || `Palier ${nextTier}`}] Stop-Loss remonté automatiquement sur ${cleanPair} à ${updatedSl >= 1 ? updatedSl.toFixed(4) : updatedSl.toFixed(7)} (Gain verrouillé: +${(((updatedSl - entry) / entry) * 100).toFixed(2)}%)`,
                'trade'
              );
            }

            setActivePositions(prev => prev.map(item => item.id === p.id ? {
              ...item,
              highestPrice: peakPrice,
              highestPnlPct: nextHighestPnlPct,
              trailingTier: nextTier,
              isBreakEvenLocked: isBeLocked,
              currentPrice: current,
              pnl: liveProfit,
              pnlPercent: livePnlPct,
              sl: updatedSl
            } : item));
          }
        } else {
          // Trailing Stop pour position SHORT
          const currentLowest = (p.lowestPrice && p.lowestPrice <= entry) ? p.lowestPrice : entry;
          const troughPrice = Math.min(current, currentLowest);
          if (troughPrice < currentLowest) {
            p.lowestPrice = troughPrice;
          }

          const peakGainPct = entry > 0 ? (entry - troughPrice) / entry : 0;
          const peakLeveragedPct = peakGainPct * lev * 100;
          const nextHighestPnlPct = Math.max(p.highestPnlPct || 0, peakLeveragedPct);
          let updatedSl = p.sl;
          const isBoosted = !!p.isAiPatternBoosted;

          // Garde-fou strict : un Stop-Loss Trailing SHORT ne peut JAMAIS être abaissé sous le cours actuel (évite toute auto-liquidation)
          const ratchetShortSl = (candidateSl: number, tier: number) => {
            if (current < entry && candidateSl > current * 1.001) {
              if (!updatedSl || candidateSl < updatedSl) {
                updatedSl = candidateSl;
              }
              nextTier = Math.max(nextTier, tier);
            }
          };

          if (isMemeToken) {
            // Configuration Meme Coins SHORT (Prise de profit explosive)
            const beThreshold = isBoosted ? 0.040 : 0.048;
            if (peakGainPct >= beThreshold) {
              ratchetShortSl(entry * 0.985, 1);
            }
            const p2Threshold = isBoosted ? 0.075 : 0.085;
            if (peakGainPct >= p2Threshold) {
              ratchetShortSl(entry * 0.955, 2);
            }
            const p3Threshold = isBoosted ? 0.130 : 0.150;
            if (peakGainPct >= p3Threshold) {
              ratchetShortSl(entry * 0.910, 3);
            }
            const p4Threshold = isBoosted ? 0.190 : 0.220;
            if (peakGainPct >= p4Threshold) {
              ratchetShortSl(troughPrice * 1.070, 4);
            }
          } else if (p.pair.startsWith('FX:') || p.pair === 'GOLD' || p.pair === 'SILVER' || p.pair === 'OIL') {
            // Configuration Forex & Matières Premières SHORT (Haute précision)
            const beThreshold = isBoosted ? 0.012 : 0.014;
            if (peakGainPct >= beThreshold) {
              ratchetShortSl(entry * 0.9960, 1);
            }
            const p2Threshold = isBoosted ? 0.020 : 0.024;
            if (peakGainPct >= p2Threshold) {
              ratchetShortSl(entry * 0.9880, 2);
            }
            const p3Threshold = isBoosted ? 0.032 : 0.038;
            if (peakGainPct >= p3Threshold) {
              ratchetShortSl(entry * 0.9780, 3);
            }
            const p4Threshold = isBoosted ? 0.045 : 0.050;
            if (peakGainPct >= p4Threshold) {
              ratchetShortSl(troughPrice * 1.018, 4);
            }
          } else {
            // Configuration Crypto Standard SHORT (SOL, BTC, ETH, etc.)
            const beThreshold = isBoosted ? 0.018 : 0.022;
            if (peakGainPct >= beThreshold) {
              ratchetShortSl(entry * 0.9940, 1);
            }
            const p2Threshold = isBoosted ? 0.030 : 0.036;
            if (peakGainPct >= p2Threshold) {
              ratchetShortSl(entry * 0.9820, 2);
            }
            const p3Threshold = isBoosted ? 0.048 : 0.055;
            if (peakGainPct >= p3Threshold) {
              ratchetShortSl(entry * 0.9650, 3);
            }
            const p4Threshold = isBoosted ? 0.065 : 0.075;
            if (peakGainPct >= p4Threshold) {
              ratchetShortSl(troughPrice * 1.030, 4);
            }
          }

          const isBeLocked = Boolean(updatedSl && updatedSl < entry);
          const hasSignificantPnlDelta = Math.abs((p.pnl || 0) - liveProfit) > (isRealOnChainPosition(p) ? 0.0005 : 0.25);

          if (updatedSl !== p.sl || troughPrice < currentLowest || nextTier !== prevTier || hasSignificantPnlDelta) {
            p.sl = updatedSl;
            p.lowestPrice = troughPrice;
            p.highestPnlPct = nextHighestPnlPct;
            p.trailingTier = nextTier;
            p.isBreakEvenLocked = isBeLocked;
            p.currentPrice = current;
            p.pnl = liveProfit;
            p.pnlPercent = livePnlPct;

            if (nextTier > prevTier && updatedSl) {
              const cleanPair = p.pair.replace('FX:', '').replace('-USD', '').replace('=', '').replace('SOL:', '');
              const tierNames = ['', 'Break-Even Sécurisé', 'Palier Profit 2', 'Palier Profit 3', 'Trailing Runner Actif'];
              addBotLogRef.current(
                p.botId || 'manual',
                p.botId ? 'Trailing Guardian' : 'Manuel',
                `[🛡️ PROTECTION AUTO - ${tierNames[nextTier] || `Palier ${nextTier}`}] Stop-Loss abaissé automatiquement sur ${cleanPair} à ${updatedSl >= 1 ? updatedSl.toFixed(4) : updatedSl.toFixed(7)} (Gain SHORT verrouillé: +${(((entry - updatedSl) / entry) * 100).toFixed(2)}%)`,
                'trade'
              );
            }

            setActivePositions(prev => prev.map(item => item.id === p.id ? {
              ...item,
              lowestPrice: troughPrice,
              highestPnlPct: nextHighestPnlPct,
              trailingTier: nextTier,
              isBreakEvenLocked: isBeLocked,
              currentPrice: current,
              pnl: liveProfit,
              pnlPercent: livePnlPct,
              sl: updatedSl
            } : item));
          }
        }

        } // Fin du bloc Trailing Stop protégé (!p.isCustomSl)

        // ENCAISSEMENT PARTIEL AUTOMATIQUE (AUTO SCALE-OUT 50%) AU PALIER 2 :
        // Dès que la position atteint le Palier 2 de profit, 50% de la position est encaissée immédiatement en cash
        // (avec 10% vers le Coffre-Fort Anti-Faillite) et les 50% restants courent sans risque avec Stop-Loss garanti en profit !
        if (
          !isRealOnChainPosition(p) &&
          nextTier >= 2 &&
          (p.partialCloseCount || 0) === 0 &&
          (p.amount || 0) >= 10 &&
          liveProfit > 0.50
        ) {
          const halfAmount = parseFloat((p.amount * 0.5).toFixed(2));
          const remainingAmount = parseFloat((p.amount - halfAmount).toFixed(2));
          const halfProfit = parseFloat((liveProfit * 0.5).toFixed(2));
          const autoReserveEnabled = typeof window !== 'undefined' ? localStorage.getItem('auto_reserve_10_percent_enabled') !== 'false' : true;
          const vaultSkim = autoReserveEnabled ? parseFloat((halfProfit * 0.10).toFixed(2)) : 0;
          const netProfit = parseFloat((halfProfit - vaultSkim).toFixed(2));

          p.amount = remainingAmount;
          p.partialCloseCount = 1;
          p.pnl = parseFloat((liveProfit * 0.5).toFixed(2));
          p.isBreakEvenLocked = true;

          balanceRef.current = balanceRef.current + halfAmount + netProfit;
          setBalance(bal => bal + halfAmount + netProfit);

          if (vaultSkim > 0 && setReserveVault) {
            setReserveVault(vault => {
              const updated = vault + vaultSkim;
              if (typeof window !== 'undefined') localStorage.setItem('trade_reserve_vault', updated.toString());
              return updated;
            });
          }

          setActivePositions(prev => {
            const next = prev.map(item => item.id === p.id ? {
              ...item,
              amount: remainingAmount,
              partialCloseCount: 1,
              pnl: p.pnl,
              isBreakEvenLocked: true
            } : item);
            if (typeof window !== 'undefined') {
              localStorage.setItem('trade_positions', JSON.stringify(next));
            }
            return next;
          });

          const partialClosedId = `${p.id}_auto50_${Date.now()}`;
          setClosedPositions(prev => [
            {
              id: partialClosedId,
              pair: p.pair,
              type: p.type,
              entryPrice: entry,
              exitPrice: current,
              amount: halfAmount,
              leverage: lev,
              profit: halfProfit,
              pnl: halfProfit,
              timestamp: p.timestamp || Date.now(),
              closeTimestamp: Date.now(),
              wasBot: !!p.botId,
              botId: p.botId,
              botName: p.botName,
              isAiPatternBoosted: p.isAiPatternBoosted,
              aiBoostReason: p.aiBoostReason,
              mode: 'DEMO' as const
            },
            ...prev
          ]);

          if (p.botId) {
            const updatedBots = botsRef.current.map(b => {
              if (b.id !== p.botId) return b;
              const nextTotal = (b.tradesCount || b.totalTrades || 0) + 1;
              const nextWins = (b.winningTrades || 0) + 1;
              const nextWinRate = Math.round((nextWins / nextTotal) * 100);
              const nextNetProfit = parseFloat(((b.netProfit || 0) + halfProfit).toFixed(2));
              return {
                ...b,
                totalTrades: nextTotal,
                tradesCount: nextTotal,
                winningTrades: nextWins,
                winRate: nextWinRate,
                consecutiveLosses: 0,
                netProfit: nextNetProfit,
                pnl: nextNetProfit,
                selectivityMultiplier: Math.max(1.0, (b.selectivityMultiplier || 1.0) - 0.15)
              };
            });
            botsRef.current = updatedBots;
            setBots(updatedBots);
          }

          const cleanPair = p.pair.replace('FX:', '').replace('-USD', '').replace('=', '').replace('SOL:', '');
          addBotLogRef.current(
            p.botId || 'manual',
            p.botId ? 'Auto Scale-Out' : 'Manuel',
            `[💰 TP PARTIEL AUTO 50%] +${halfProfit.toFixed(2)} $ encaissés immédiatement sur ${cleanPair} (${halfAmount.toFixed(2)} $ libérés). Les 50% restants (${remainingAmount.toFixed(2)} $) courent en Runner 100% sans risque !`,
            'trade'
          );
        }

        let shouldClose = false;
        let closeReason = '';

        // Protection d'urgence de capital (Circuit Breaker individuel par trade)
        // En mode RÉEL (lev = 1) : perte max tolérée 8% (Meme) ou 4% (Crypto)
        // En mode DÉMO avec levier : perte max tolérée 25%-30% de la marge engagée (laisse respirer le Stop-Loss technique)
        const isRealSol = isRealOnChainPosition(p);
        // Protection de dernier recours (Filet de sécurité contre krach brutal, ne coupe jamais le Stop-Loss technique prématurément) :
        // Mode Réel (1x levier on-chain) : 18% Meme, 9% Crypto
        // Mode Démo à fort levier : 50% de la marge pour laisser opérer le Stop Loss technique 1.5%-2.8%
        const maxDrawdownRatio = isRealSol ? (isMemeToken ? 0.18 : 0.09) : 0.50;
        const maxAllowedLoss = -(p.amount || 1) * maxDrawdownRatio;
        if (liveProfit <= maxAllowedLoss) {
          shouldClose = true;
          closeReason = `Arrêt Stop-Loss Sécurisé (Perte limitée à max ${(maxDrawdownRatio * 100).toFixed(0)}%)`;
        }

        if (!shouldClose) {
          const slVal = typeof p.sl === 'number' && !isNaN(p.sl) ? p.sl : Number(p.sl);
          const tpVal = typeof p.tp === 'number' && !isNaN(p.tp) ? p.tp : Number(p.tp);
          if (isLong) {
            if (slVal > 0 && current <= slVal) {
              shouldClose = true;
              closeReason = current >= entry ? `Take-Profit Trailing Sécurisé (+${((current - entry) / entry * 100).toFixed(1)}%)` : `Stop-Loss déclenché`;
            } else if (tpVal > 0 && current >= tpVal) {
              shouldClose = true;
              closeReason = `Take Profit Atteint (+${((current - entry) / entry * 100).toFixed(1)}%)`;
            }
          } else {
            if (slVal > 0 && current >= slVal) {
              shouldClose = true;
              closeReason = current <= entry ? `Take-Profit Trailing Sécurisé (+${((entry - current) / entry * 100).toFixed(1)}%)` : `Stop-Loss déclenché`;
            } else if (tpVal > 0 && current <= tpVal) {
              shouldClose = true;
              closeReason = `Take Profit Atteint (+${((entry - current) / entry * 100).toFixed(1)}%)`;
            }
          }
        }

        if (shouldClose) {
          if (closingPositionsRef.current[p.id]) return;
          try {
            closePositionByIdRef.current(p, current, closeReason);
          } catch (e) {
            console.warn('[Auto SL/TP Close Error]', e);
          }
        }
      });
    };

    const interval = setInterval(checkStops, 1000);
    return () => clearInterval(interval);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tradingMode]);

  const addBotLog = (botId: string, botName: string, message: string, type: 'info' | 'trade' | 'error') => {
    const newLog = {
      id: 'log_' + Math.random().toString(36).substring(2, 9),
      botId,
      botName,
      message,
      type,
      timestamp: Date.now()
    };
    setBotLogs(prev => {
      if (prev.some(x => x.id === newLog.id)) return prev;
      return [newLog, ...prev].slice(0, 100);
    });
  };

  const closePositionById = async (posIdOrPos: string | Position, exitPrice: number, reason: string) => {
    const p = typeof posIdOrPos === 'object' ? posIdOrPos : activePositionsRef.current.find(x => x.id === posIdOrPos);
    if (!p) return;
    const posId = p.id;

    if (closingPositionsRef.current[posId]) {
      return;
    }
    closingPositionsRef.current[posId] = true;

    try {

    const isRealPos = isRealOnChainPosition(p);
    const posMode: 'DEMO' | 'REAL' = isRealPos ? 'REAL' : 'DEMO';
    const autoReserveEnabled = typeof window !== 'undefined' ? localStorage.getItem('auto_reserve_10_percent_enabled') !== 'false' : true;
    const entry = typeof p.entryPrice === 'number' && !isNaN(p.entryPrice) && p.entryPrice > 0 ? p.entryPrice : (getRealMarketBasePrice(p.pair || '') || exitPrice);
    const priceDiff = exitPrice - entry;
    const pctDiff = entry > 0 ? (priceDiff / entry) : 0;
    const lev = typeof p.leverage === 'number' && !isNaN(p.leverage) ? p.leverage : 1;
    const amt = typeof p.amount === 'number' && !isNaN(p.amount) ? p.amount : 0;
    const isLong = p.type === 'BUY' || (p.type as string) === 'LONG';
    const rawProfit = pctDiff * amt * lev * (isLong ? 1 : -1);
    // Filet de sécurité contre krach violent : aligné strictement sur le Circuit Breaker individuel
    const isRealSol = posMode === 'REAL';
    const isMemeToken = (p.pair || '').startsWith('SOL:');
    const maxDrawdownRatio = isRealSol ? (isMemeToken ? 0.18 : 0.09) : 0.50;
    const maxLossLimit = -(amt * maxDrawdownRatio);
    const profit = Math.max(maxLossLimit, rawProfit);

    let mintAddress = '';
    if (p.mint && p.mint.length >= 32 && p.mint.length <= 44) {
      mintAddress = p.mint;
    } else if (p.pair) {
      if (p.pair.includes(':')) {
        const parts = p.pair.split(':');
        const candidate = parts[1] || parts[0];
        if (candidate && candidate.length >= 32 && candidate.length <= 44) {
          mintAddress = candidate;
        } else if (parts[0] && parts[0].length >= 32 && parts[0].length <= 44) {
          mintAddress = parts[0];
        }
      } else if (p.pair.length >= 32 && p.pair.length <= 44) {
        mintAddress = p.pair;
      }
    }

    const isRealSolanaPos = posMode === 'REAL' && (mintAddress.length >= 32 && mintAddress.length <= 44 || !!p.txHash);

    // Check if this is a Jupiter crypto position (has txHash from Jupiter buy, not a Pump.fun mint)
    const pairSymbolForSell = (p.pair || '').replace('FX:', '').replace('-USD', '').replace('=X', '').replace('SOL:', '').split(':').pop()?.split('/')[0]?.toUpperCase() || '';
    const isJupiterCryptoPos = posMode === 'REAL' && !!SOLANA_TOKEN_MINTS[pairSymbolForSell] && !!p.txHash && !(mintAddress.length >= 32 && mintAddress.length <= 44);

    let sellTxHash: string | undefined = undefined;

    const botConfig = p.botId ? botsRef.current.find(b => b.id === p.botId) : null;
    const sourceLabel = p.botId || 'manual';
    const botOrManualName = p.botId ? (botConfig?.strategy || 'Bot') : 'Manuel';
    const browserWalletProvider = typeof window !== 'undefined' ? (window as any).solana : undefined;

    if (posMode === 'REAL' && p.executionVenue === 'MT5' && p.mt5Ticket) {
      addBotLog(sourceLabel, botOrManualName, `[MT5 CLÔTURE RÉELLE] Fermeture ticket #${p.mt5Ticket} sur MT5 Bridge...`, 'info');
      const mt5Close = await closeRealMt5Position(p.mt5Ticket);
      if (mt5Close.success) {
        sellTxHash = `mt5_close_${p.mt5Ticket}`;
        addBotLog(sourceLabel, botOrManualName, `[MT5 CLÔTURE CONFIRMÉE] Ticket #${p.mt5Ticket} fermé.`, 'trade');
      } else {
        addBotLog(sourceLabel, botOrManualName, `[ÉCHEC CLÔTURE MT5] ${mt5Close.error || 'Refusée'}. Position conservée.`, 'error');
      }
    } else if (posMode === 'REAL' && p.executionVenue === 'BINANCE') {
      const closeSide = (p.type === 'BUY' || p.type === 'LONG') ? 'SELL' : 'BUY';
      addBotLog(sourceLabel, botOrManualName, `[BINANCE CLÔTURE RÉELLE] Ordre ${closeSide} sur ${p.pair}...`, 'info');
      const binClose = await placeRealBinanceOrder({
        pair: p.pair,
        side: closeSide,
        quoteOrderQty: Math.max(10, p.amount),
      });
      if (binClose.success && binClose.orderId) {
        sellTxHash = `binance_close_${binClose.orderId}`;
        addBotLog(sourceLabel, botOrManualName, `[BINANCE CLÔTURE CONFIRMÉE] OrderId #${binClose.orderId}.`, 'trade');
      } else {
        addBotLog(sourceLabel, botOrManualName, `[ÉCHEC CLÔTURE BINANCE] ${binClose.error || 'Refusée'}. Position conservée.`, 'error');
      }
    } else if (isJupiterCryptoPos) {
      // Sell via Jupiter for crypto positions bought on-chain
      const masterKey = getSessionSolanaPrivateKey() || '';

      addBotLog(sourceLabel, botOrManualName, `[JUPITER VENTE RÉELLE] Vente on-chain ${pairSymbolForSell} via Jupiter...`, 'info');

      try {
        const res = await executeJupiterSwap({
          action: 'sell',
          symbol: pairSymbolForSell,
          amountSol: p.amount,
          customPrivateKey: masterKey,
          walletProvider: browserWalletProvider,
          slippageBps: 150
        });

        if (res && res.success && res.txHash) {
          sellTxHash = res.txHash;
          addBotLog(sourceLabel, botOrManualName, `[JUPITER VENTE RÉUSSIE] Hash: ${res.txHash.slice(0, 16)}... SOL reçus.`, 'trade');
        } else {
          const errMsg = res?.error || 'Transaction refusée ou échouée';
          addBotLog(sourceLabel, botOrManualName, `[ÉCHEC VENTE JUPITER] ${errMsg}. Clôture annulée : position conservée.`, 'error');
        }
      } catch (sellErr: any) {
        addBotLog(sourceLabel, botOrManualName, `[ÉCHEC VENTE JUPITER] ${sellErr.message || 'Erreur réseau'}. Clôture annulée : position conservée.`, 'error');
      }
    } else if (isRealSolanaPos && mintAddress && !mintAddress.startsWith('ukhh')) {
      const parts = (p.pair || '').split(':');
      const cleanSymbol = parts[2] || parts[0] || 'TOKEN';
      const priority = botConfig?.priorityFee || (typeof window !== 'undefined' ? parseFloat(localStorage.getItem('settings_priority_fee') || '0.001') : 0.001);
      const targetPool = 'auto'; 

      const masterKey = getSessionSolanaPrivateKey() || '';

      addBotLog(sourceLabel, botOrManualName, `[VENTE RÉELLE SOL] Clôture de position pour $${cleanSymbol}...`, 'info');

      try {
        const res = await executeRealPumpTrade({
          action: 'sell',
          mint: mintAddress,
          amount: '100%',
          denominatedInSol: false,
          slippage: 15,
          priorityFee: priority,
          customPrivateKey: masterKey,
          walletProvider: browserWalletProvider,
          pool: targetPool
        });

        if (res && res.success && res.txHash) {
          sellTxHash = res.txHash;
          addBotLog(sourceLabel, botOrManualName, `[VENTE RÉELLE RÉUSSIE - SOL CRÉDITÉ BLOCKCHAIN] Hash: ${res.txHash.slice(0, 16)}...`, 'trade');
        } else {
          const errMsg = res?.error || 'Transaction refusée ou échouée';
          addBotLog(sourceLabel, botOrManualName, `[ÉCHEC VENTE SOL] ${errMsg}. Clôture annulée : position conservée.`, 'error');
        }
      } catch (sellErr: any) {
        addBotLog(sourceLabel, botOrManualName, `[ÉCHEC VENTE SOL] ${sellErr.message || 'Réseau'}. Clôture annulée : position conservée.`, 'error');
      }
    }

    // PROTECTION FAIL-CLOSED ABSOLUE EN MODE RÉEL (F8 & R2)
    // Si la vente on-chain n'a pas été confirmée par un txHash vérifié, bloquer net :
    // Zéro crédit de balance virtuelle, zéro écriture d'historique, conservation intégrale de la position.
    if (posMode === 'REAL') {
      if (!sellTxHash) {
        addBotLog(
          sourceLabel,
          botOrManualName,
          `[VENTE ON-CHAIN NON CONFIRMÉE] La transaction de vente n'a pas généré de signature on-chain valide (rejet utilisateur, fonds insuffisants ou erreur RPC). Clôture annulée : la position reste active et aucun solde virtuel n'a été crédité.`,
          'error'
        );
        throw new Error(
          `[Échec Vente On-Chain] Transaction refusée ou non confirmée. La position reste active et aucun solde n'a été crédité.`
        );
      }
    }

    if (posMode === 'DEMO') {
      if (profit > 0) {
        const vaultSkim = autoReserveEnabled ? profit * 0.10 : 0;
        const netProfit = profit - vaultSkim;
        setBalance(bal => bal + amt + netProfit);
        if (vaultSkim > 0 && setReserveVault) {
          setReserveVault(vault => {
            const updated = vault + vaultSkim;
            if (typeof window !== 'undefined') localStorage.setItem('trade_reserve_vault', updated.toString());
            return updated;
          });
        }
      } else {
        const returnAmount = Math.max(0, amt + profit);
        setBalance(bal => bal + returnAmount);
      }
    } else if (posMode === 'REAL') {
      if (profit > 0) {
        // In REAL Mode, all trades are 100% native on-chain Solana trades (Pump.fun or Jupiter swaps)
        const vaultSkimSol = autoReserveEnabled ? profit * 0.10 : 0;
        const netProfitSol = profit - vaultSkimSol;

        if (vaultSkimSol > 0 && setReserveVaultSol) {
          setReserveVaultSol(vault => {
            const updated = vault + vaultSkimSol;
            if (typeof window !== 'undefined') localStorage.setItem('trade_reserve_vault_sol', updated.toString());
            return updated;
          });
        }

        // 1. Direct credit to solanaBalance & balance so wallet balance increases immediately!
        const currentAccrued = typeof window !== 'undefined' ? parseFloat(localStorage.getItem('trade_accrued_profit_sol') || '0') : 0;
        const newAccrued = (isNaN(currentAccrued) ? 0 : currentAccrued) + netProfitSol;
        if (typeof window !== 'undefined') {
          localStorage.setItem('trade_accrued_profit_sol', newAccrued.toString());
        }

        // 1. Restitution intégrale du capital investi (amt) PLUS le gain net (netProfitSol)
        const totalReturnSol = amt + netProfitSol;

        setSolanaBalance(prev => {
          const currentBal = prev !== null ? prev : 0;
          const nextBal = currentBal + totalReturnSol;
          if (typeof window !== 'undefined') localStorage.setItem('trade_solana_balance', nextBal.toString());
          return nextBal;
        });

        // 2. Add completed transaction to history
        if (setTransactions) {
          setTransactions(prev => [
            {
              id: 'tx_profit_' + Math.random().toString(36).substring(2, 9),
              type: 'TRADE' as const,
              amount: netProfitSol,
              currency: 'SOL',
              timestamp: Date.now(),
              status: 'COMPLETED',
              description: `Gain Réel IA sur ${p.pair || 'Token'} (+${netProfitSol < 0.001 ? netProfitSol.toFixed(6) : netProfitSol.toFixed(4)} SOL)`
            },
            ...(prev || [])
          ]);
        }

        if (typeof window !== 'undefined') {
          window.dispatchEvent(new Event('web3_wallet_updated'));
          window.dispatchEvent(new Event('storage'));
        }
      } else {
        // En cas de perte ou clôture sans gain, recréditer le capital restant (amt + profit) au solde SOL
        const returnedCapitalSol = Math.max(0, amt + profit);
        setSolanaBalance(prev => {
          const currentBal = prev !== null ? prev : 0;
          const nextBal = currentBal + returnedCapitalSol;
          if (typeof window !== 'undefined') localStorage.setItem('trade_solana_balance', nextBal.toString());
          return nextBal;
        });

        if (typeof window !== 'undefined') {
          window.dispatchEvent(new Event('web3_wallet_updated'));
          window.dispatchEvent(new Event('storage'));
        }
      }
    }
    
    const closed = {
      id: p.id,
      pair: p.pair,
      type: p.type,
      entryPrice: p.entryPrice,
      exitPrice: exitPrice,
      amount: p.amount,
      leverage: p.leverage,
      profit: Math.abs(profit) < 0.01 || posMode === 'REAL' ? parseFloat(profit.toFixed(4)) : parseFloat(profit.toFixed(2)),
      pnl: Math.abs(profit) < 0.01 || posMode === 'REAL' ? parseFloat(profit.toFixed(4)) : parseFloat(profit.toFixed(2)),
      timestamp: p.timestamp || Date.now(),
      closeTimestamp: Date.now(),
      wasBot: !!p.botId,
      botId: p.botId,
      botName: p.botName,
      buyTxHash: p.txHash,
      sellTxHash: sellTxHash,
      isAiPatternBoosted: p.isAiPatternBoosted,
      aiBoostReason: p.aiBoostReason,
      mode: posMode
    };

    setClosedPositions(closedPrev => {
      if (closedPrev.some(x => x.id === closed.id)) return closedPrev;
      return [closed, ...closedPrev];
    });

    try {
      recordTradeTelemetry({
        botId: p.botId,
        strategyName: botConfig?.strategy || p.botName || (p.botId ? 'Bot Strategy' : 'Ordre Manuel'),
        symbol: p.pair,
        type: profit >= 0 ? 'WIN' : (reason.includes('Stop Loss') ? 'STOP_LOSS_HIT' : 'LOSS'),
        pnlUsd: profit,
        pnlPercentage: entry > 0 ? ((exitPrice - entry) / entry) * (isLong ? 1 : -1) * 100 : 0
      });
    } catch (e) {}

    if (posMode === 'REAL' && refreshWalletRef.current) {
      setTimeout(() => refreshWalletRef.current(), 1000);
      setTimeout(() => refreshWalletRef.current(), 4000);
    }

    const logBotName = p.botId ? p.botId : 'Ordre Manuel';
    const formatPriceClean = (val: number) => {
      if (!val || isNaN(val)) return '0.00';
      if (val >= 1000) return val.toFixed(2);
      if (val >= 1) return val.toFixed(4);
      if (val >= 0.0001) return val.toFixed(6);
      return val.toFixed(9);
    };
    addBotLog(sourceLabel, logBotName, `Position fermée à ${formatPriceClean(exitPrice)} (${reason}). Résultat: ${profit >= 0 ? '+' : ''}${formatSmartPnl(profit, posMode === 'REAL')} ${posMode === 'REAL' ? 'SOL' : '$'}`, 'trade');
      
    if (profit < 0) {
      let learningEffect = '';
      if (p.entryRsi !== undefined) {
        const emaStatus = p.entryEmaTrend === 'ABOVE' ? 'au-dessus de' : 'sous';
        if (p.type === 'BUY' || p.type === 'LONG') {
          learningEffect = `Éviter LONG sur ${p.pair.replace('FX:', '').replace('-USD', '').replace('=', '')} si RSI proche de ${p.entryRsi.toFixed(0)} et prix ${emaStatus} l'EMA 20`;
        } else {
          learningEffect = `Éviter SHORT sur ${p.pair.replace('FX:', '').replace('-USD', '').replace('=', '')} si RSI proche de ${p.entryRsi.toFixed(0)} et prix ${emaStatus} l'EMA 20`;
        }
      } else if (p.bondingCurveProgress !== undefined && p.replyCount !== undefined) {
        learningEffect = `Bloquer l'achat de Meme Coins avec moins de ${p.replyCount + 1} réponses si la Bonding Curve est proche de ${p.bondingCurveProgress.toFixed(0)}%`;
      } else {
        learningEffect = `Renforcer la sélectivité sur ${p.pair.replace('FX:', '').replace('-USD', '').replace('=', '').replace('SOL:', '')} suite à un échec technique`;
      }

      const newLearning = {
        id: 'lrn_' + Math.random().toString(36).substring(2, 9),
        botId: p.botId || 'manual',
        pair: p.pair,
        type: p.type,
        entryRsi: p.entryRsi,
        entryEmaTrend: p.entryEmaTrend,
        bondingCurveProgress: p.bondingCurveProgress,
        replyCount: p.replyCount,
        lossAmount: Math.abs(profit),
        gainAmount: 0,
        txHash: sellTxHash || p.txHash,
        mode: posMode,
        timestamp: Date.now(),
        learningEffect
      };

      setBotLearnings(prev => {
        if (prev.some(x => x.id === newLearning.id)) return prev;
        const updated = [newLearning, ...prev].slice(0, 100);
        saveBotLearnings(updated);
        return updated;
      });

      setTimeout(() => {
        addBotLog(sourceLabel, logBotName, `[IA Apprentissage - Perte Analysee] Règle de protection enregistrée dans Firestore : "${learningEffect}".`, 'info');
      }, 50);
    } else if (profit > 0) {
      let winningEffect = '';
      const formattedGain = posMode === 'REAL'
        ? (profit < 0.001 ? `+${profit.toFixed(6)} SOL` : `+${profit.toFixed(4)} SOL`)
        : `+${profit.toFixed(2)} $`;

      if (p.entryRsi !== undefined) {
        const emaStatus = p.entryEmaTrend === 'ABOVE' ? 'au-dessus de' : 'sous';
        winningEffect = `[Motif Gagnant Validé] ${p.type || 'BUY'} sur ${p.pair.replace('FX:', '').replace('-USD', '').replace('=', '')} avec RSI à ${p.entryRsi.toFixed(0)} (${emaStatus} EMA 20) -> Gain: ${formattedGain}`;
      } else if (p.bondingCurveProgress !== undefined) {
        winningEffect = `[Motif Gagnant Validé] Achat Meme Coin à ${p.bondingCurveProgress.toFixed(0)}% de Bonding Curve -> Gain: ${formattedGain}`;
      } else {
        winningEffect = `[Configuration Gagnante] Confirmation du modèle haussier/baissier sur ${p.pair.replace('FX:', '').replace('SOL:', '')} (${formattedGain})`;
      }

      const winningPattern = {
        id: 'win_' + Math.random().toString(36).substring(2, 9),
        botId: p.botId || 'manual',
        pair: p.pair,
        type: p.type,
        entryRsi: p.entryRsi,
        entryEmaTrend: p.entryEmaTrend,
        bondingCurveProgress: p.bondingCurveProgress,
        replyCount: p.replyCount,
        lossAmount: 0,
        gainAmount: profit,
        txHash: sellTxHash || p.txHash,
        mode: posMode,
        timestamp: Date.now(),
        learningEffect: winningEffect
      };

      setBotLearnings(prev => {
        if (prev.some(x => x.id === winningPattern.id)) return prev;
        const updated = [winningPattern, ...prev].slice(0, 100);
        saveBotLearnings(updated);
        return updated;
      });

      setTimeout(() => {
        addBotLog(sourceLabel, logBotName, `[IA Apprentissage - Gain Analysé] Motif gagnant enregistré dans Firestore : "${winningEffect}".`, 'info');
      }, 50);
    }
    
    const botIdVal = p.botId;
    const profitVal = profit;
    const circuitBreakerLogs: { id: string; strategy: string; message: string }[] = [];

    const updatedBots = botsRef.current.map(b => {
      if (b.id === botIdVal) {
        const isWin = profitVal > 0;
        const nextTotal = (b.tradesCount || b.totalTrades || 0) + 1;
        const nextWins = (b.winningTrades || 0) + (isWin ? 1 : 0);
        const nextLosses = isWin ? 0 : (b.consecutiveLosses || 0) + 1;
        const nextWinRate = Math.round((nextWins / nextTotal) * 100);
        const profitDelta = (posMode === 'REAL' && profitVal > 0) ? (profitVal * 0.90) : profitVal;
        const nextNetProfit = posMode === 'REAL'
          ? parseFloat(((b.netProfit || 0) + profitDelta).toFixed(4))
          : parseFloat(((b.netProfit || 0) + profitDelta).toFixed(2));
        const cleanCapital = typeof b.capital === 'number' && !isNaN(b.capital) ? parseFloat(b.capital.toFixed(2)) : 1000;

        let nextStatus = b.status;
        let nextMultiplier = b.selectivityMultiplier || 1.0;

        if (isWin) {
          nextMultiplier = Math.max(1.0, nextMultiplier - 0.2);
        } else {
          nextMultiplier = Math.min(2.0, nextMultiplier + 0.35);
        }

        const maxDrawdownLimit = -0.15 * cleanCapital;
        if (cleanCapital <= 0) {
          nextStatus = 'STOPPED';
          circuitBreakerLogs.push({ id: b.id, strategy: b.strategy, message: `[CIRCUIT BREAKER] Capital épuisé. Arrêt.` });
        } else if (nextNetProfit <= maxDrawdownLimit) {
          nextStatus = 'STOPPED';
          circuitBreakerLogs.push({ id: b.id, strategy: b.strategy, message: `[CIRCUIT BREAKER] Limite de perte de -15% atteinte. Arrêt.` });
        } else if (nextLosses >= 3) {
          nextStatus = 'STOPPED';
          circuitBreakerLogs.push({ id: b.id, strategy: b.strategy, message: `[CIRCUIT BREAKER] 3 pertes consécutives subies. Arrêt.` });
        }

        return {
          ...b,
          capital: cleanCapital,
          totalTrades: nextTotal,
          tradesCount: nextTotal,
          winningTrades: nextWins,
          winRate: nextWinRate,
          consecutiveLosses: nextLosses,
          netProfit: nextNetProfit,
          pnl: nextNetProfit,
          selectivityMultiplier: nextMultiplier,
          status: nextStatus
        };
      }
      return b;
    });

    setBots(updatedBots);
    botsRef.current = updatedBots;

    if (circuitBreakerLogs.length > 0) {
      setTimeout(() => {
        circuitBreakerLogs.forEach(log => addBotLogRef.current(log.id, log.strategy, log.message, 'error'));
      }, 50);
    }

    if (p.botId) {
      botCooldownsRef.current[p.botId] = Date.now() + 60000;
    }

    if (typeof window !== 'undefined' && posId) {
      window.dispatchEvent(new CustomEvent('position_closed', { detail: { id: posId } }));
    }

    activePositionsRef.current = (Array.isArray(activePositionsRef.current) ? activePositionsRef.current : []).filter(x => x && x.id !== posId && (x as any)._id !== posId);

    setActivePositions(prev => {
      const next = (Array.isArray(prev) ? prev : []).filter(x => x && x.id !== posId && (x as any)._id !== posId);
      if (typeof window !== 'undefined') {
        localStorage.setItem('trade_positions', JSON.stringify(next));
      }
      return next;
    });
  } finally {
    delete closingPositionsRef.current[posId];
  }
};

  const handleClosePosition = async (posOrId: Position | string) => {
    const targetId = typeof posOrId === 'string' ? posOrId : (posOrId?.id || '');
    const p = typeof posOrId === 'object' ? posOrId : activePositionsRef.current.find(x => x && x.id === targetId);
    if (!p) return;
    const finalId = p.id || targetId;

    if (p.botId) {
      botCooldownsRef.current[p.botId] = Date.now() + 60000;
    }

    const current = resolveLivePrice(p.pair, livePricesRef.current) || (typeof p.currentPrice === 'number' && !isNaN(p.currentPrice) && p.currentPrice > 0 ? p.currentPrice : (p.entryPrice || getRealMarketBasePrice(p.pair) || 1));

    const isRealPos = isRealOnChainPosition(p);
    const posMode: 'DEMO' | 'REAL' = isRealPos ? 'REAL' : 'DEMO';

    // Pour les positions DEMO, suppression optimiste immédiate
    if (posMode === 'DEMO') {
      if (typeof window !== 'undefined' && finalId) {
        window.dispatchEvent(new CustomEvent('position_closed', { detail: { id: finalId } }));
      }
      setActivePositions(prev => {
        const next = (Array.isArray(prev) ? prev : []).filter(x => x && x.id !== finalId && (x as any)._id !== finalId);
        if (typeof window !== 'undefined') {
          localStorage.setItem('trade_positions', JSON.stringify(next));
        }
        return next;
      });
    }

    // Pour les positions RÉELLES, la clôture on-chain DOIT réussir avant toute suppression de l'UI
    await closePositionById(p, current, "Fermeture manuelle");

    if (posMode !== 'DEMO') {
      if (typeof window !== 'undefined' && finalId) {
        window.dispatchEvent(new CustomEvent('position_closed', { detail: { id: finalId } }));
      }
      setActivePositions(prev => {
        const next = (Array.isArray(prev) ? prev : []).filter(x => x && x.id !== finalId && (x as any)._id !== finalId);
        if (typeof window !== 'undefined') {
          localStorage.setItem('trade_positions', JSON.stringify(next));
        }
        return next;
      });
    }
  };

  const handleCloseAllPositions = async (targetMode?: 'DEMO' | 'REAL') => {
    const modeToClose = targetMode || tradingModeRef.current;
    const allPositions = [...activePositionsRef.current];
    const positionsToClose = allPositions.filter(p => {
      const isReal = isRealOnChainPosition(p);
      const mode = isReal ? 'REAL' : 'DEMO';
      return mode === modeToClose;
    });
    if (positionsToClose.length === 0) return;

    positionsToClose.forEach(p => {
      if (p.botId) {
        botCooldownsRef.current[p.botId] = Date.now() + 60000;
      }
    });

    // En mode DEMO uniquement, nettoyage optimiste instantané
    if (modeToClose === 'DEMO') {
      positionsToClose.forEach(p => {
        if (typeof window !== 'undefined' && p.id) {
          window.dispatchEvent(new CustomEvent('position_closed', { detail: { id: p.id } }));
        }
      });
      setActivePositions(prev => {
        const remaining = (Array.isArray(prev) ? prev : []).filter(p => {
          const isReal = isRealOnChainPosition(p);
          const mode = isReal ? 'REAL' : 'DEMO';
          return mode !== modeToClose;
        });
        if (typeof window !== 'undefined') {
          localStorage.setItem('trade_positions', JSON.stringify(remaining));
        }
        return remaining;
      });
    }

    for (const p of positionsToClose) {
      const current = resolveLivePrice(p.pair, livePricesRef.current) || (typeof p.currentPrice === 'number' && !isNaN(p.currentPrice) && p.currentPrice > 0 ? p.currentPrice : (p.entryPrice || getRealMarketBasePrice(p.pair) || 1));
      try {
        await closePositionByIdRef.current(p, current, "Clôture globale");
      } catch (e: any) {
        console.warn("[Close All] Erreur de clôture sur position:", p.id, e);
      }
    }
  };

  const handleCloseAllPositionsRef = useRef(handleCloseAllPositions);
  handleCloseAllPositionsRef.current = handleCloseAllPositions;

  useEffect(() => {
    const handlePanicKillSwitch = async (e: Event) => {
      const detail = (e as CustomEvent)?.detail;
      if (detail && typeof detail === 'object') {
        detail.handled = true;
      }
      const mode = detail?.mode;
      await handleCloseAllPositionsRef.current(mode);
    };
    if (typeof window !== 'undefined') {
      window.addEventListener('trigger_panic_kill_switch', handlePanicKillSwitch);
      return () => {
        window.removeEventListener('trigger_panic_kill_switch', handlePanicKillSwitch);
      };
    }
  }, []);

  closePositionByIdRef.current = closePositionById;
  addBotLogRef.current = addBotLog;

  return {
    isMounted,
    tradingMode,
    balance,
    setBalance,
    equity,
    activePositions,
    closedPositions,
    bots,
    botLogs,
    botLearnings,
    isAppLoading,
    livePrices,
    priceDirections,
    isLoadingPrice,
    selectedPosition,
    setSelectedPosition,
    solanaPubKey,
    solanaBalance,
    setSolanaBalance,
    evmBalance,
    walletChain,
    isSolanaWalletActive,
    rpcLatency,
    nodeBlockHeight,
    selectedPair,
    setSelectedPair,
    addBotLog,
    handleClosePosition,
    handleCloseAllPositions,
    resetDemoData
  };
}

export default useTradingEngine;

