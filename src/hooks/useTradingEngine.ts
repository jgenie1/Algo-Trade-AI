"use client";

import { useAppState } from '@/context/AppContext';
import { decryptSensitiveData,encryptSensitiveData } from '@/lib/cryptoStorage';
import { saveBotLearnings } from '@/lib/firebase';
import { resolveLivePrice } from '@/lib/symbolUtils';
import { formatSmartPnl,getRealMarketBasePrice,isRealOnChainPosition } from '@/lib/utils';
import { getSessionSolanaPrivateKey } from '@/lib/sessionKeyStore';
import { getLearningTelemetrySummary, getStrategyLearningProfile, getSymbolAdaptiveMultiplier, recordTradeTelemetry } from '@/services/aiClosedLoopLearningService';
import { evaluateSymbolIntelligence, type MarketIntelligenceSnapshot } from '@/services/marketIntelligenceService';
import { hydrateBinanceSecretFromVault } from '@/services/binanceMcpService';
import { closeRealMt5Position, fetchLiveMt5Status, hasConfiguredBinanceKeys, normalizeBinanceSpotSymbol, placeRealBinanceOrder, placeRealMt5Order } from '@/services/realExecutionRouter';
import { fetchCoinMarketCapQuotes } from '@/services/coinmarketcapService';
import {
  analyzePumpCoinWithSniperPrompt,
  calculatePumpCoinPriceInSol,
  checkSolanaNetworkHealth,
  disperseSolToSubWallets,
  executeJupiterSwap,
  executeRealPumpTrade,
  fetchLatestPumpCoins,
  fetchLiveWalletBalance,
  fetchPumpCoin,
  fetchRealPumpCoins,
  getMultipleSolanaBalances,
  getPumpFunWsUrl,
  SOLANA_TOKEN_MINTS,
  sweepSubWalletProfitToMaster
} from '@/services/pumpFunService';
import { calculateIndicators } from '@/services/technicalAnalysisService';
import { fetchLiveMarketData } from '@/services/yahooFinanceService';
import { calculateVolatilityPositionSize, evaluateStrategySignal } from '@/services/strategyEngine';
import { getMT5Bridge } from '@/services/mt5Service';
import { getExplorerTxUrl } from '@/utils/explorerLinks';
import { Keypair } from '@solana/web3.js';
import bs58 from 'bs58';
import { useEffect,useRef,useState } from 'react';

function getDerivedMasterPublicKey(): string {
  if (typeof window === 'undefined') return '';
  try {
    const stored = localStorage.getItem('connected_web3_wallet');
    if (stored) {
      const parsed = JSON.parse(stored);
      const candidate = parsed?.address || parsed?.publicKey || '';
      if (candidate && candidate.length >= 32 && candidate.length <= 44 && !candidate.startsWith('0x')) {
        return candidate;
      }
    }
  } catch (e) {}

  try {
    const manualAddr = localStorage.getItem('manual_solana_deposit_address');
    if (manualAddr && manualAddr.length >= 32 && manualAddr.length <= 44 && !manualAddr.startsWith('0x')) {
      return manualAddr;
    }
  } catch (e) {}

  const privKey = getSessionSolanaPrivateKey();
  if (privKey) {
    try {
      const trimmed = privKey.trim();
      let keyBytes: Uint8Array;
      if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
        keyBytes = new Uint8Array(JSON.parse(trimmed));
      } else {
        keyBytes = bs58.decode(trimmed);
      }
      const kp = Keypair.fromSecretKey(keyBytes);
      return kp.publicKey.toBase58();
    } catch (e) {}
  }
  return '';
}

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
  Position,
  SubWallet
} from '@/types';

export type { BotInstance,BotLearning,BotLog,ClosedPosition,Position,SubWallet };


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
  const [disperseAmount, setDisperseAmount] = useState<number>(0.02);
  const [isDispersing, setIsDispersing] = useState<boolean>(false);
  const [disperseTxHash, setDisperseTxHash] = useState<string>('');
  const [disperseError, setDisperseError] = useState<string>('');
  const [subWallets, setSubWallets] = useState<SubWallet[]>([]);
  const [isMounted, setIsMounted] = useState(false);
  const mt5LiveReadyRef = useRef(false);
  const marketIntelSnapshotRef = useRef<MarketIntelligenceSnapshot | null>(null);

  // Fast unconditional mount flag + live MT5 bridge readiness probe
  useEffect(() => {
    setIsMounted(true);
    if (typeof window === 'undefined') return;
    let active = true;
    const probeMt5 = () => {
      fetchLiveMt5Status()
        .then((st) => {
          if (active) mt5LiveReadyRef.current = Boolean(st.liveReady);
        })
        .catch(() => {
          if (active) mt5LiveReadyRef.current = false;
        });
    };
    const probeIntel = () => {
      fetch('/api/market-intelligence', { cache: 'no-store' })
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (active && d?.success && d.snapshot) {
            marketIntelSnapshotRef.current = d.snapshot;
          }
        })
        .catch(() => {});
    };
    hydrateBinanceSecretFromVault().catch(() => {});
    probeMt5();
    probeIntel();
    const mt5Interval = setInterval(probeMt5, 60000);
    const intelInterval = setInterval(probeIntel, 180000);
    return () => {
      active = false;
      clearInterval(mt5Interval);
      clearInterval(intelInterval);
    };
  }, []);

  // Load sub-wallets
  useEffect(() => {
    if (typeof window !== 'undefined') {
      const loadSubWallets = async () => {
        const storedSubs = localStorage.getItem('trade_sub_wallets');
        if (storedSubs) {
          try {
            const decrypted = await decryptSensitiveData(storedSubs);
            setSubWallets(JSON.parse(decrypted));
          } catch (e) {}
        } else {
          import('@solana/web3.js').then(async ({ Keypair }) => {
            const defaultSubs = Array.from({ length: 5 }).map(() => {
              const kp = Keypair.generate();
              // Store private key as Base58 (standard Solana format)
              const secretKeyBase58 = bs58.encode(kp.secretKey);
              return {
                publicKey: kp.publicKey.toBase58(),
                privateKey: secretKeyBase58,
                balance: 0
              };
            });
            const encrypted = await encryptSensitiveData(JSON.stringify(defaultSubs));
            localStorage.setItem('trade_sub_wallets', encrypted);
            setSubWallets(defaultSubs);
          }).catch(err => {
            console.warn("Could not load @solana/web3.js sub-wallets:", err);
            setSubWallets([]);
          });
        }
      };
      loadSubWallets();
    }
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

      // 5. Sub-wallet balances (Solana) & Auto-Arming Fleet
      const storedSubs = localStorage.getItem('trade_sub_wallets');
      if (storedSubs) {
        decryptSensitiveData(storedSubs).then(decrypted => {
          try {
            const subs = JSON.parse(decrypted) as SubWallet[];
            const pubKeys = subs.map(s => s.publicKey);
            getMultipleSolanaBalances(pubKeys).then(async balRes => {
              if (balRes && balRes.success && balRes.balances) {
                const updated = subs.map(s => ({
                  ...s,
                  balance: balRes.balances![s.publicKey] ?? 0
                }));
                const enc = await encryptSensitiveData(JSON.stringify(updated));
                localStorage.setItem('trade_sub_wallets', enc);
                setSubWallets(updated);

              // ─── Auto-Armement Automatique Flotte Réelle pour Sous-Wallet #1 ───
              const sub1 = updated[0];
              const sub1Bal = sub1?.balance || 0;
              const hasFundedSub = updated.some(s => (s.balance || 0) >= 0.002);

              if (tradingModeRef.current === 'REAL' && (sub1Bal >= 0.002 || hasFundedSub)) {
                setBots(prev => {
                  const currentBots = Array.isArray(prev) ? prev : [];
                  const realBots = currentBots.filter(b => b.mode === 'REAL');

                  // Si aucun bot réel n'est assigné au sous-wallet #1, créer le Sniper Bot en RUNNING
                  const sub1Bot = realBots.find(b => (b.subWallet || 1) === 1);
                  if (!sub1Bot) {
                    const capitalAlloc = Math.min(0.25, Math.max(0.005, (sub1Bal || 0.05) * 0.9));
                    const autoSniper: BotInstance = {
                      id: 'bot_sniper_real_1',
                      pair: 'SOL:MEME',
                      strategy: 'Pump.fun Sniper Bot',
                      timeframe: '0',
                      capital: parseFloat(capitalAlloc.toFixed(4)),
                      status: 'RUNNING',
                      createdAt: Date.now(),
                      totalTrades: 0,
                      winningTrades: 0,
                      consecutiveLosses: 0,
                      netProfit: 0,
                      selectivityMultiplier: 1.0,
                      pumpMode: 'PRECOCE',
                      priorityFee: 0.001,
                      subWallet: 1,
                      mode: 'REAL'
                    };
                    addBotLogRef.current('bot_sniper_real_1', 'Pump.fun Sniper', `[⚡ FLOTTE RÉELLE ARMÉE] Sous-Wallet #1 alimenté avec ${sub1Bal.toFixed(4)} SOL. Bot 1 (Sniper Pump.fun) activé automatiquement en statut RUNNING !`, 'trade');
                    return [autoSniper, ...currentBots];
                  } else if (sub1Bot.status !== 'RUNNING') {
                    // Si le bot existe déjà mais est arrêté, le passer en RUNNING
                    addBotLogRef.current(sub1Bot.id, sub1Bot.strategy, `[⚡ RÉVEIL BOT #1] Sous-Wallet #1 alimenté (${sub1Bal.toFixed(4)} SOL). Statut basculé en RUNNING pour prise de positions immédiate !`, 'trade');
                    return currentBots.map(b => b.id === sub1Bot.id ? { ...b, status: 'RUNNING' as const, mode: 'REAL' as const } : b);
                  }
                  return currentBots;
                });
              }
            }
          });
        } catch (e) {}
      });
    }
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
  const liveWsCoinsRef = useRef<any[]>([]);
  const botLearningsRef = useRef(botLearnings);
  const subWalletsRef = useRef(subWallets);
  const tradingModeRef = useRef(tradingMode);
  const balanceRef = useRef(balance);
  const reserveVaultRef = useRef(reserveVault);
  const reserveVaultSolRef = useRef(reserveVaultSol);
  const solanaBalanceRef = useRef(solanaBalance);
  const botCooldownsRef = useRef<Record<string, number>>({});
  const inFlightBotsRef = useRef<Record<string, boolean>>({});
  const closingPositionsRef = useRef<Record<string, boolean>>({});

  const closePositionByIdRef = useRef<(posIdOrPos: string | Position, exitPrice: number, reason: string) => void>(() => {});
  const refreshWalletRef = useRef<() => void>(() => {});
  const addBotLogRef = useRef<(botId: string, botName: string, message: string, type: 'info' | 'trade' | 'error') => void>(() => {});

  useEffect(() => {
    botsRef.current = bots;
    activePositionsRef.current = activePositions;
    livePricesRef.current = livePrices;
    botLearningsRef.current = botLearnings;
    subWalletsRef.current = subWallets;
    tradingModeRef.current = tradingMode;
    balanceRef.current = balance;
    reserveVaultRef.current = reserveVault;
    reserveVaultSolRef.current = reserveVaultSol;
    solanaBalanceRef.current = solanaBalance;
  }, [bots, activePositions, livePrices, botLearnings, subWallets, tradingMode, balance, reserveVault, reserveVaultSol, solanaBalance]);

  // Client-side WS
  useEffect(() => {
    let ws: WebSocket | null = null;
    let reconnectTimer: NodeJS.Timeout;

    // Global unhandled rejection guard to catch DOM Event objects
    if (typeof window !== 'undefined') {
      const handleUnhandled = (event: PromiseRejectionEvent) => {
        if (event.reason instanceof Event || (event.reason && typeof event.reason === 'object' && event.reason.type)) {
          event.preventDefault();
        }
      };
      window.addEventListener('unhandledrejection', handleUnhandled);
    }

    const connectWs = async () => {
      try {
        const url = await getPumpFunWsUrl();
        if (!url || (!url.startsWith('wss://') && !url.startsWith('ws://'))) {
          return;
        }

        ws = new WebSocket(url);

        ws.onopen = () => {
          try {
            ws?.send(JSON.stringify({ method: 'subscribeNewToken' }));
          } catch (e) {}
        };

        ws.onmessage = (event) => {
          try {
            const raw = JSON.parse(event.data);
            if (raw && raw.mint) {
              const formattedCoin = {
                mint: raw.mint,
                name: raw.name || raw.symbol || 'Unknown',
                symbol: raw.symbol || 'MEME',
                description: raw.description || '',
                image_uri: raw.image_uri || raw.uri || '',
                bonding_curve: raw.bonding_curve || raw.bondingCurveKey || '',
                complete: !!raw.complete,
                virtual_sol_reserves: raw.virtual_sol_reserves || raw.vSolReserves || 30000000000,
                virtual_token_reserves: raw.virtual_token_reserves || raw.vTokenReserves || 1073000000000000,
                created_timestamp: raw.created_timestamp || Date.now(),
                market_cap: raw.market_cap || raw.marketCapSol || 30,
                reply_count: raw.reply_count || raw.replies || 0
              };

              liveWsCoinsRef.current = [formattedCoin, ...liveWsCoinsRef.current].slice(0, 50);
            }
          } catch (e) {}
        };

        ws.onerror = (err) => {
          if (err && typeof err === 'object' && 'preventDefault' in err) {
            err.preventDefault();
          }
        };

        ws.onclose = () => {
          reconnectTimer = setTimeout(connectWs, 5000);
        };
      } catch (e) {}
    };

    connectWs();

    return () => {
      if (ws) ws.close();
      clearTimeout(reconnectTimer);
    };
  }, []);

  // Bot ticking simulation loop
  useEffect(() => {
    const botTick = async () => {
      const runningBots = botsRef.current.filter(b => b.status === 'RUNNING');
      if (runningBots.length === 0) return;

      for (const bot of runningBots) {
        try {
          if (botCooldownsRef.current[bot.id] && Date.now() < botCooldownsRef.current[bot.id]) {
            continue;
          }

          if (inFlightBotsRef.current[bot.id]) {
            continue;
          }

          const botPositions = activePositionsRef.current.filter(p => p.botId === bot.id);

          if (botPositions.length > 0) {
            for (const botPosition of botPositions) {
              // Surveillance active du trade ouvert (Protection anti-retournement précoce + DCA intelligent)
              const currentPrice = resolveLivePrice(botPosition.pair, livePricesRef.current) || botPosition.entryPrice;

              const maxDcaEntries = 3;
              const currentEntries = botPosition.dcaCount || 1;
              const isBotPosReal = botPosition.mode === 'REAL' || tradingModeRef.current === 'REAL';
              const targetAllocated = (!isBotPosReal && bot.capital <= 1) ? 1000 : bot.capital;
              const isLongPos = botPosition.type === 'BUY' || botPosition.type === 'LONG';
              const isAlreadyBreakEven = Boolean(
                botPosition.isBreakEvenLocked ||
                (botPosition.trailingTier && botPosition.trailingTier >= 1) ||
                (isLongPos
                  ? Boolean(botPosition.sl && botPosition.sl >= botPosition.entryPrice)
                  : Boolean(botPosition.sl && botPosition.sl <= botPosition.entryPrice))
              );

              // Gestion Institutionnelle du Break-Even : ne verrouille le Break-Even QUE si le trade a parcouru au moins +1.20% (Forex: +0.75%)
              // pour laisser respirer le trade et éviter de couper les positions gagnantes sur le spread de marché.
              // Ne s'applique JAMAIS si l'utilisateur a défini son propre Stop-Loss (isCustomSl).
              // Gestion Institutionnelle du Break-Even (Ratio 1:1+ atteint) :
              // Ne verrouille le Break-Even QUE si le trade a parcouru au moins +2.20% (Forex: +1.40%, Meme: +4.50%)
              // pour laisser respirer le trade et éviter de couper les positions gagnantes sur les replis normaux (pullbacks).
              const isMeme = botPosition.pair.startsWith('SOL:');
              const minBeGainThreshold = isMeme ? 4.50 : (botPosition.pair.startsWith('FX:') ? 1.40 : 2.20);
              if (!isAlreadyBreakEven && !botPosition.isCustomSl && bot.strategy !== 'Pump.fun Sniper Bot' && botPosition.entryPrice > 0) {
                const peakPrice = isLongPos
                  ? Math.max(botPosition.highestPrice || botPosition.entryPrice, currentPrice)
                  : Math.min(botPosition.lowestPrice || botPosition.entryPrice, currentPrice);
                const peakMovePct = isLongPos
                  ? ((peakPrice - botPosition.entryPrice) / botPosition.entryPrice) * 100
                  : ((botPosition.entryPrice - peakPrice) / botPosition.entryPrice) * 100;
                const currentMovePct = isLongPos
                  ? ((currentPrice - botPosition.entryPrice) / botPosition.entryPrice) * 100
                  : ((botPosition.entryPrice - currentPrice) / botPosition.entryPrice) * 100;

                // Seuil validé : progression réelle >= seuil ET cours toujours au-dessus de +0.70% (Forex: +0.40%)
                const minCurrentMove = botPosition.pair.startsWith('FX:') ? 0.40 : 0.70;
                if (peakMovePct >= minBeGainThreshold && currentMovePct >= minCurrentMove) {
                  const buffer = isMeme ? 0.0150 : (botPosition.pair.startsWith('FX:') ? 0.0040 : 0.0060);
                  const earlyBeSl = isLongPos
                    ? parseFloat((botPosition.entryPrice * (1 + buffer)).toFixed(5))
                    : parseFloat((botPosition.entryPrice * (1 - buffer)).toFixed(5));
                  const isSafeEarlyBe = isLongPos
                    ? earlyBeSl < currentPrice * 0.998
                    : earlyBeSl > currentPrice * 1.002;

                  if (isSafeEarlyBe) {
                    const applyEarlyBe = (p: Position): Position => {
                      if (p.id !== botPosition.id) return p;
                      return {
                        ...p,
                        currentPrice,
                        highestPrice: isLongPos ? peakPrice : p.highestPrice,
                        lowestPrice: !isLongPos ? peakPrice : p.lowestPrice,
                        sl: earlyBeSl,
                        trailingTier: Math.max(p.trailingTier || 0, 1),
                        isBreakEvenLocked: true
                      };
                    };
                    activePositionsRef.current = activePositionsRef.current.map(applyEarlyBe);
                    setActivePositions(prev => prev.map(applyEarlyBe));
                    const cleanPair = botPosition.pair.replace('FX:', '').replace('-USD', '').replace('=', '').replace('SOL:', '');
                    addBotLogRef.current(bot.id, bot.strategy, `[🛡️ Break-Even Sécurisé] Gain substantiel validé (+${peakMovePct.toFixed(2)}%) sur ${cleanPair} : Stop-Loss remonté au point d'entrée sécurisé (${earlyBeSl.toFixed(5)})`, 'trade');
                    continue;
                  }
                }
              }

              const hasLearningLossBlock = (botLearningsRef.current || []).some(
                l => l.pair === botPosition.pair && (!l.type || l.type === botPosition.type) && (l.lossAmount ?? 0) > 0
              );
              
              if (
                !isBotPosReal &&
                bot.strategy !== 'Pump.fun Sniper Bot' &&
                !isAlreadyBreakEven &&
                !hasLearningLossBlock &&
                !botPosition.isCustomSl &&
                bot.riskProfile !== 'CONSERVATIVE' &&
                currentEntries < maxDcaEntries &&
                botPosition.amount < targetAllocated
              ) {
                const isCrypto = !botPosition.pair.startsWith('FX:');
                const isCrash = isLongPos ? currentPrice < botPosition.entryPrice * 0.93 : currentPrice > botPosition.entryPrice * 1.07;
                // Seuil DCA adapté à la volatilité d'actif : ±2.5% sur Crypto, ±1.2% sur Forex
                const dcaThreshold = isCrypto ? 0.975 : 0.988;
                const priceReachedDca = isLongPos
                  ? currentPrice <= botPosition.entryPrice * dcaThreshold
                  : currentPrice >= botPosition.entryPrice * (2 - dcaThreshold);
                // Sécurité Anti-Couteau qui Tombe (Institutional Bounce Rule) :
                // Le DCA ne se déclenche que si le cours reste au-dessus du Stop-Loss de sécurité (+0.2% de marge) et n'est pas en chute libre
                const isAboveSafeStop = isLongPos
                  ? (!botPosition.sl || currentPrice > botPosition.sl * 1.002)
                  : (!botPosition.sl || currentPrice < botPosition.sl * 0.998);
                const shouldTriggerDca = priceReachedDca && isAboveSafeStop && !isCrash;
                
                if (shouldTriggerDca) {
                  const newEntryCount = currentEntries + 1;
                  const dcaAllocatable = Math.max(0, balanceRef.current - (reserveVaultRef.current || 0));
                  const remainingBudget = Math.max(0, targetAllocated - botPosition.amount);
                  const chunkAmount = parseFloat(Math.min(targetAllocated / maxDcaEntries, remainingBudget, dcaAllocatable).toFixed(2));
                  if (chunkAmount < Math.min(5, targetAllocated / maxDcaEntries)) {
                    continue;
                  }
                  const newAmount = botPosition.amount + chunkAmount;
                  const newAvgEntry = ((botPosition.entryPrice * botPosition.amount) + (currentPrice * chunkAmount)) / newAmount;

                  // Verrouiller la marge DCA immédiatement (synchro ref pour les bots suivants du même tick)
                  balanceRef.current = Math.max(0, balanceRef.current - chunkAmount);
                  setBalance(bal => Math.max(0, bal - chunkAmount));

                  // Calibration post-DCA : Stop-Loss protecteur à 1.5% et Take-Profit resserré (1.6% Crypto, 0.9% Forex)
                  // permettant d'encaisser le profit dès le premier rebond technique vers le nouveau P.R.U
                  const slDistance = isCrypto ? 0.015 : 0.009;
                  const tpDistance = isCrypto ? 0.016 : 0.010;
                  const nextSl = isLongPos
                    ? parseFloat((newAvgEntry * (1 - slDistance)).toFixed(5))
                    : parseFloat((newAvgEntry * (1 + slDistance)).toFixed(5));
                  const nextTp = isLongPos
                    ? parseFloat((newAvgEntry * (1 + tpDistance)).toFixed(5))
                    : parseFloat((newAvgEntry * (1 - tpDistance)).toFixed(5));

                  const applyDcaUpdate = (p: Position): Position => {
                    if (p.id !== botPosition.id) return p;
                    return {
                      ...p,
                      amount: newAmount,
                      entryPrice: newAvgEntry,
                      currentPrice,
                      dcaCount: newEntryCount,
                      // Réinitialiser les extrêmes de prix et paliers Trailing au nouveau P.R.U pour éviter toute auto-liquidation Break-Even
                      highestPrice: newAvgEntry,
                      lowestPrice: newAvgEntry,
                      trailingTier: 0,
                      isBreakEvenLocked: false,
                      highestPnlPct: 0,
                      sl: nextSl,
                      tp: nextTp
                    };
                  };

                  activePositionsRef.current = activePositionsRef.current.map(applyDcaUpdate);
                  setActivePositions(prev => prev.map(applyDcaUpdate));
                  
                  const cleanPair = botPosition.pair.replace('FX:', '').replace('-USD', '').replace('=', '').replace('SOL:', '');
                  addBotLogRef.current(bot.id, bot.strategy, `[DCA Accumulation ${newEntryCount}/${maxDcaEntries}] Position ${botPosition.type} renforcée de ${chunkAmount} $ sur ${cleanPair} à ${currentPrice.toFixed(5)} (P.R.U recalculé: ${newAvgEntry.toFixed(5)})`, 'trade');
                }
              }
            }

            // Si le bot est Multi-Actifs ('ALL') en DEMO et que sa 1ère position est déjà 100% Risk-Free (Break-Even verrouillé), autoriser un 2ème slot sur une autre paire
            const refreshedBotPositions = activePositionsRef.current.filter(p => p.botId === bot.id);
            const allRiskFree = refreshedBotPositions.every(p => {
              const isL = p.type === 'BUY' || p.type === 'LONG';
              return Boolean(
                p.isBreakEvenLocked ||
                (p.trailingTier && p.trailingTier >= 1) ||
                (isL ? (p.sl && p.sl >= p.entryPrice) : (p.sl && p.sl <= p.entryPrice))
              );
            });
            const canOpenRiskFreeSecondSlot =
              bot.pair === 'ALL' &&
              tradingModeRef.current === 'DEMO' &&
              bot.strategy !== 'Pump.fun Sniper Bot' &&
              refreshedBotPositions.length < 2 &&
              allRiskFree;

            if (!canOpenRiskFreeSecondSlot) {
              continue;
            }
          }

          // If no active position, look for new signals
          if (bot.strategy === 'Pump.fun Sniper Bot') {
            let latestCoins = [...liveWsCoinsRef.current];
            let usingWs = true;

            // Real mode: always use live API coins only (never mock mints)
            if (tradingModeRef.current === 'REAL') {
              try {
                latestCoins = await fetchRealPumpCoins();
                usingWs = false;
              } catch (apiErr: any) {
                addBotLogRef.current(bot.id, "Pump.fun Sniper", `[API RÉELLE INDISPONIBLE] ${apiErr.message || 'Impossible de récupérer les coins Pump.fun en direct.'}`, 'error');
                continue;
              }
            } else if (latestCoins.length === 0) {
              latestCoins = await fetchLatestPumpCoins();
              usingWs = false;
            }

            if (latestCoins.length === 0) {
              addBotLogRef.current(bot.id, "Pump.fun Sniper", "Aucun jeton trouvé sur le stream (attente de flux)...", "info");
              continue;
            }

            const mode = bot.pumpMode || 'PRECOCE';
            const modeLabel = mode === 'PRECOCE' ? 'Ultra-Précoce' : mode === 'MOMENTUM' ? 'Momentum' : 'Raydium Proche';

            // Filtrage des candidats selon le mode sélectionné (Sweet-Spot Bonding Curve & Traction Organique)
            let modeCandidates = latestCoins.filter(c => !c.complete);
            if (mode === 'PRECOCE') {
              modeCandidates = modeCandidates.filter(c => (c.virtual_sol_reserves / 1e9) >= 30.2 && (c.virtual_sol_reserves / 1e9) < 55 && (c.reply_count || 0) >= 3);
            } else if (mode === 'MOMENTUM') {
              modeCandidates = modeCandidates.filter(c => (c.reply_count || 0) >= 10 && (c.virtual_sol_reserves / 1e9) >= 32 && (c.virtual_sol_reserves / 1e9) < 75);
            } else if (mode === 'RAYDIUM') {
              modeCandidates = modeCandidates.filter(c => (c.virtual_sol_reserves / 1e9) >= 60 && (c.virtual_sol_reserves / 1e9) < 82 && (c.reply_count || 0) >= 10);
            }

            // Si aucun candidat strict en mode précoce/momentum, autoriser un scan élargi uniquement sur les jetons ayant de vrais achats sur la courbe (> 30.3 SOL)
            if (modeCandidates.length === 0 && latestCoins.length > 0) {
              modeCandidates = latestCoins.filter(c => !c.complete && (c.virtual_sol_reserves / 1e9) >= 30.3 && (c.reply_count || 0) >= 4);
            }

            // Élimination proactive des scams, créateurs invalides et tokens sans nom
            const safeCandidates = modeCandidates.filter(c => {
              const text = ((c.name || '') + ' ' + (c.description || '')).toLowerCase();
              const isScam = /(scam|rug|hack|fake|free sol|airdrop|claim.*sol|wallet.*drain|giveaway)/i.test(text);
              const safeCreator = c.creator !== '11111111111111111111111111111111' && !!c.creator && c.creator.length >= 5;
              return !isScam && safeCreator && !!c.name && !!c.symbol;
            });

            // Évaluation Experte 14-Points & Classement par conviction de gain
            const evaluatedCandidates = safeCandidates.map(c => {
              const analysis = analyzePumpCoinWithSniperPrompt(c);
              const isApproved = ['ACHAT SPECULATIF', 'ACHAT FORT', 'ACHAT EXCEPTIONNEL'].includes(analysis.recommendation);
              const scoreTier = analysis.recommendation === 'ACHAT EXCEPTIONNEL' ? 50 : analysis.recommendation === 'ACHAT FORT' ? 30 : 10;
              const compositeScore = scoreTier +
                (analysis.smartMoneyScore || 0) * 3 +
                (analysis.liquidityScore || 0) * 2 +
                (analysis.memeScore || 0) * 2 +
                Math.min(20, (c.reply_count || 0) * 0.5) -
                ((analysis.risks?.length || 0) * 6);
              return { coin: c, analysis, isApproved, compositeScore };
            }).filter(item => item.isApproved);

            // Trier par le meilleur score composite
            evaluatedCandidates.sort((a, b) => b.compositeScore - a.compositeScore);

            const topCandidate = evaluatedCandidates[0];

            if (!topCandidate) {
              addBotLogRef.current(bot.id, "Pump.fun Sniper", `Scan de ${latestCoins.length} jetons [Mode ${modeLabel}]. Aucun jeton n'atteint le seuil de rentabilité validé par l'analyse 14-points. Préservation du capital.`, "info");
              continue;
            }

            const matchingCoin = topCandidate.coin;
            const analysis = topCandidate.analysis;
            const details = `[Expert 14-Points] Recommandation: ${analysis.recommendation} (Prob x10: ${analysis.probabilities.x10}%, x20: ${analysis.probabilities.x20}%, x100: ${analysis.probabilities.x100}%).`;

            const targetPair = `SOL:${matchingCoin.mint}:${matchingCoin.symbol}`;
            let lastClose = 0;
            try {
              const dexRes = await fetch(`https://api.dexscreener.com/latest/dex/tokens/${matchingCoin.mint}`, { cache: 'no-store' });
              if (dexRes.ok) {
                const dexData = await dexRes.json();
                if (dexData && Array.isArray(dexData.pairs) && dexData.pairs.length > 0) {
                  const p = dexData.pairs[0];
                  const pNative = parseFloat(p.priceNative);
                  if (!isNaN(pNative) && pNative > 0) {
                    lastClose = pNative;
                  }
                }
              }
            } catch (e) {}

            if (!lastClose || isNaN(lastClose) || lastClose <= 0) {
              lastClose = calculatePumpCoinPriceInSol(matchingCoin);
            }

            if (usingWs) {
              liveWsCoinsRef.current = liveWsCoinsRef.current.filter(c => c.mint !== matchingCoin.mint);
            }

            const curveProgress = Math.max(0, Math.min(100, (((matchingCoin.virtual_sol_reserves / 1e9) - 30) / 55) * 100));
            const replies = matchingCoin.reply_count || 0;

            const signal = 'BUY';
            const reason = `[Sniper Mode: ${mode}] Jeton $${matchingCoin.symbol} - ${details}`;

            // Log du rapport d'analyse expert 14-Points
            addBotLogRef.current(bot.id, "Pump.fun Sniper", `🎯 RAPPORT D'ANALYSE EXPERT 14-POINTS pour $${matchingCoin.symbol} :\nScore: ${analysis.recommendation} | Smart Money: ${analysis.smartMoneyScore}/10 | Liquidité: ${analysis.liquidityScore}/10 | Meme Score: ${analysis.memeScore}/10`, 'trade');

              // Check AI Learning blockage (Losses) and Boost (Wins)
              let learningBlocked = false;
              let learningReason = '';
              let isWinningPatternMatch = false;
              let winningPatternReason = '';

              for (const l of botLearningsRef.current) {
                // 1. Protection Anti-Perte : blocage sur même jeton
                if (l.pair === targetPair && (l.lossAmount ?? 0) > 0) {
                  learningBlocked = true;
                  learningReason = l.learningEffect || `Blocage IA: perte passée enregistrée sur ${targetPair}.`;
                  break;
                }
                // 2. Protection Anti-Perte Structurelle : échec répété sur Bonding Curve & Engagement faible
                if (l.bondingCurveProgress !== undefined && (l.lossAmount ?? 0) > 0) {
                  const curveDelta = Math.abs(curveProgress - l.bondingCurveProgress);
                  const isLowReplies = replies <= (l.replyCount ?? 0) + 1;
                  if (curveDelta <= 8 && isLowReplies) {
                    learningBlocked = true;
                    learningReason = l.learningEffect || `Blocage IA structurel : configuration de perte passée (Curve ~${l.bondingCurveProgress.toFixed(0)}%, Réponses: ${replies} <= ${l.replyCount})`;
                    break;
                  }
                }
                // 3. Accélération Motif Gagnant : configuration historiquement rentable
                if ((l.gainAmount ?? 0) > 0 || (l.learningEffect && (l.learningEffect.includes('Gagnant') || l.learningEffect.includes('Gagnante')))) {
                  if (l.pair === targetPair) {
                    isWinningPatternMatch = true;
                    winningPatternReason = l.learningEffect || 'Motif gagnant confirmé sur ce jeton';
                  } else if (l.bondingCurveProgress !== undefined) {
                    const curveDelta = Math.abs(curveProgress - l.bondingCurveProgress);
                    if (curveDelta <= 12 && replies >= Math.max(5, (l.replyCount ?? 3))) {
                      isWinningPatternMatch = true;
                      winningPatternReason = `Configuration gagnante similaire (Bonding Curve ~${l.bondingCurveProgress.toFixed(0)}% avec forte traction)`;
                    }
                  }
                }
              }

              if (learningBlocked) {
                addBotLogRef.current(bot.id, bot.strategy, `Signal ${signal} sur $${matchingCoin.symbol} BLOQUÉ : ${learningReason}`, 'info');
                continue;
              }

              if (isWinningPatternMatch) {
                addBotLogRef.current(bot.id, bot.strategy, `[IA Apprentissage - Motif Gagnant] Signal ${signal} sur $${matchingCoin.symbol} OPTIMISÉ (+20% puissance) : ${winningPatternReason}`, 'info');
              }

              let posTradeAmount = bot.capital;

              if (tradingModeRef.current === 'DEMO') {
                const effectiveBotCapital = bot.capital <= 1 ? 1000 : bot.capital;
                if (bot.capital <= 1) {
                  setBots(prev => prev.map(item => item.id === bot.id ? { ...item, capital: 1000 } : item));
                }
                const allocatable = Math.max(0, balanceRef.current - (reserveVaultRef.current || 0));
                const dynamicSizing = calculateVolatilityPositionSize({
                  accountCapital: effectiveBotCapital,
                  riskPercentage: 0.015,
                  entryPrice: matchingCoin.priceSol || 0.0001,
                  stopLossPrice: (matchingCoin.priceSol || 0.0001) * 0.98,
                  assetClass: 'CRYPTO'
                }) || (effectiveBotCapital * 0.25);
                const minRequiredDemo = Math.max(2, Math.min(25, dynamicSizing));
                if (allocatable < minRequiredDemo) {
                  addBotLogRef.current(bot.id, bot.strategy, `Signal ${signal} sur $${matchingCoin.symbol} REJETÉ : Solde allocable insuffisant ($${allocatable.toFixed(2)} disponible, minimum requis : $${minRequiredDemo.toFixed(2)}, Coffre-Fort protégé : $${(reserveVaultRef.current || 0).toFixed(2)}).`, 'error');
                  continue;
                }
                const targetCapital = dynamicSizing * (isWinningPatternMatch ? 1.20 : 1.0);
                posTradeAmount = parseFloat(Math.min(targetCapital, allocatable).toFixed(2));
                if (posTradeAmount < minRequiredDemo) {
                  addBotLogRef.current(bot.id, bot.strategy, `Signal ${signal} sur $${matchingCoin.symbol} REJETÉ : Montant trop faible ($${posTradeAmount.toFixed(2)}).`, 'error');
                  continue;
                }
              } else {
                const botSubIndex = (bot.subWallet || 1) - 1;
                let subWalletObj = subWalletsRef.current[botSubIndex];
                let subWalletBal = subWalletObj?.balance || 0;
                const masterBal = solanaBalanceRef.current ?? 0;

                // Si le sous-wallet assigné n'a pas de fonds, router dynamiquement vers un sous-wallet alimenté (ex: Sous-Wallet #1)
                if (subWalletBal < 0.001 && subWalletsRef.current.length > 0) {
                  const fundedSub = subWalletsRef.current.find(s => (s.balance || 0) >= 0.002);
                  if (fundedSub) {
                    subWalletObj = fundedSub;
                    subWalletBal = fundedSub.balance || 0;
                  }
                }

                // Le capital disponible pour le bot est le solde de son sous-wallet (ou du wallet principal)
                const availableTradeBal = subWalletBal > 0.001 ? subWalletBal : masterBal;

                const minMarginSetting = typeof window !== 'undefined'
                  ? parseFloat(localStorage.getItem('settings_min_margin_sol') || '0.001')
                  : 0.001;
                const effectiveMinMargin = isNaN(minMarginSetting) || minMarginSetting <= 0 ? 0.001 : minMarginSetting;

                const reserveForGas = Math.max(0.0015, (bot.priorityFee || 0.001) * 2);
                const maxAffordable = Math.max(0, availableTradeBal - reserveForGas);

                if (maxAffordable < effectiveMinMargin) {
                  addBotLogRef.current(bot.id, bot.strategy, `Signal ${signal} sur $${matchingCoin.symbol} REJETÉ : Solde net disponible après réserve de gaz (${maxAffordable.toFixed(4)} SOL) inférieur au minimum requis (${effectiveMinMargin.toFixed(4)} SOL, ${reserveForGas.toFixed(4)} SOL protégés pour les frais de gaz).`, 'info');
                  continue;
                }
                const targetCapital = bot.capital * (isWinningPatternMatch ? 1.20 : 1.0);
                posTradeAmount = parseFloat(Math.min(targetCapital, maxAffordable).toFixed(4));
                if (posTradeAmount > availableTradeBal) {
                  addBotLogRef.current(bot.id, bot.strategy, `Signal ${signal} sur $${matchingCoin.symbol} REJETÉ : Marge requise (${posTradeAmount.toFixed(4)} SOL) supérieure au solde du sous-wallet (${availableTradeBal.toFixed(4)} SOL).`, 'error');
                  continue;
                }
              }

              const orderId = 'pos_' + Math.random().toString(36).substring(2, 9);
              const slDistance = isWinningPatternMatch ? 0.065 : 0.075;
              const isExceptionalGem = analysis.recommendation === 'ACHAT EXCEPTIONNEL';
              const isStrongGem = analysis.recommendation === 'ACHAT FORT';
              let tpDistance = isExceptionalGem ? 0.28 : isStrongGem ? 0.20 : 0.14;
              if (isWinningPatternMatch) {
                tpDistance = parseFloat((tpDistance * 1.20).toFixed(3));
              }

              livePricesRef.current = { ...livePricesRef.current, [targetPair]: lastClose };
              setLivePrices(prev => ({ ...prev, [targetPair]: lastClose }));

              const slPrice = lastClose * (1 - slDistance);
              const tpPrice = lastClose * (1 + tpDistance);

              const newPos = {
                id: orderId,
                pair: targetPair,
                type: 'BUY' as const,
                entryPrice: lastClose,
                currentPrice: lastClose,
                amount: posTradeAmount,
                leverage: 1,
                sl: slPrice,
                tp: tpPrice,
                timestamp: Date.now(),
                botId: bot.id,
                highestPrice: lastClose,
                lowestPrice: lastClose,
                dcaCount: 1,
                bondingCurveProgress: curveProgress,
                replyCount: replies,
                isAiPatternBoosted: isWinningPatternMatch,
                aiBoostReason: isWinningPatternMatch ? winningPatternReason : undefined,
                mode: (tradingModeRef.current === 'REAL' ? 'REAL' : 'DEMO') as 'DEMO' | 'REAL'
              };

              // isBotReal: execute real transaction if the CURRENT mode is REAL
              const isBotReal = tradingModeRef.current === 'REAL';
              if (isBotReal) {
                const priority = bot.priorityFee || (typeof window !== 'undefined' ? parseFloat(localStorage.getItem('settings_priority_fee') || '0.001') : 0.001);
                const botSubIndex = (bot.subWallet || 1) - 1;
                let subWalletObj = subWalletsRef.current[botSubIndex];
                let subWalletBal = subWalletObj?.balance || 0;
                if (subWalletBal < 0.001 && subWalletsRef.current.length > 0) {
                  const fundedSub = subWalletsRef.current.find(s => (s.balance || 0) >= 0.002);
                  if (fundedSub) {
                    subWalletObj = fundedSub;
                    subWalletBal = fundedSub.balance || 0;
                  }
                }
                const masterKey = getSessionSolanaPrivateKey();

                if (subWalletBal < 0.001 && !masterKey) {
                  addBotLogRef.current(
                    bot.id,
                    bot.strategy,
                    `[⚠️ SOUS-WALLET #${bot.subWallet || 1} NON RENFLOUÉ] Solde: ${subWalletBal.toFixed(4)} SOL. Le Bot est en attente d'approvisionnement.`,
                    'info'
                  );
                  continue;
                }

                const botSubWalletKey = (subWalletBal > 0.001)
                  ? subWalletObj?.privateKey
                  : (masterKey || subWalletObj?.privateKey);

                addBotLogRef.current(bot.id, bot.strategy, `Envoi transaction d'achat réelle SOL pour $${matchingCoin.symbol} (${posTradeAmount.toFixed(4)} SOL)...`, 'info');
                
                inFlightBotsRef.current[bot.id] = true;
                executeRealPumpTrade({
                  action: 'buy',
                  mint: matchingCoin.mint,
                  amount: posTradeAmount,
                  denominatedInSol: true,
                  slippage: 15,
                  priorityFee: priority,
                  customPrivateKey: botSubWalletKey
                }).then((res) => {
                  if (res && res.success && res.txHash) {
                    addBotLogRef.current(bot.id, bot.strategy, `[ACHAT RÉEL ON-CHAIN CONFIRMÉ] Hash: ${res.txHash.slice(0, 16)}... Solscan: ${getExplorerTxUrl('SOL', res.txHash)}`, 'trade');
                    const posWithTx = { ...newPos, txHash: res.txHash, mode: 'REAL' as const };
                    setActivePositions(prev => {
                      if (prev.some(x => x.id === posWithTx.id)) return prev;
                      return [...prev, posWithTx];
                    });

                    // Synchronisation immédiate du solde sous-wallet
                    if (subWalletsRef.current[botSubIndex]) {
                      subWalletsRef.current[botSubIndex].balance = Math.max(0, (subWalletsRef.current[botSubIndex].balance || 0) - posTradeAmount);
                      setSubWallets([...subWalletsRef.current]);
                    }

                    // Déduction immédiate du solde SOL d'affichage
                    setSolanaBalance(prev => {
                      const next = prev !== null ? Math.max(0, prev - posTradeAmount) : null;
                      if (typeof window !== 'undefined' && next !== null) {
                        localStorage.setItem('trade_solana_balance', next.toString());
                      }
                      return next;
                    });

                    if (typeof window !== 'undefined') {
                      window.dispatchEvent(new Event('web3_wallet_updated'));
                      window.dispatchEvent(new Event('storage'));
                    }

                    if (refreshWalletRef.current) {
                      setTimeout(() => refreshWalletRef.current(), 1500);
                      setTimeout(() => refreshWalletRef.current(), 4000);
                    }
                  } else {
                    addBotLogRef.current(bot.id, bot.strategy, `[ÉCHEC ACHAT RÉEL ON-CHAIN] ${res?.error || 'Transaction refusée sur le réseau Solana.'}`, 'error');
                  }
                }).catch((err: any) => {
                  addBotLogRef.current(bot.id, bot.strategy, `[ERREUR ACHAT RÉEL] ${err?.message || 'Erreur réseau Solana'}`, 'error');
                }).finally(() => {
                  inFlightBotsRef.current[bot.id] = false;
                });
              } else {
                const demoPos = { ...newPos, mode: 'DEMO' as const };
                setActivePositions(prev => {
                  if (prev.some(x => x.id === demoPos.id)) return prev;
                  return [...prev, demoPos];
                });
                balanceRef.current = Math.max(0, balanceRef.current - posTradeAmount);
                setBalance(bal => Math.max(0, bal - posTradeAmount));
                addBotLogRef.current(bot.id, bot.strategy, `Ordre BUY ouvert sur $${matchingCoin.symbol} (${posTradeAmount} $) à ${lastClose.toFixed(5)}. Raison: ${reason}`, 'trade');
              }
            } else {
            // Standard quant strategy bot evaluation (with support for 'ALL' pairs scanning)
            const isRealMode = tradingModeRef.current === 'REAL';
            const allAvailablePairs = currencyPairs.map(cp => cp.value).filter(v => v !== 'ALL');

            // In REAL Mode: scan Solana on-chain tokens, Binance Spot pairs (if configured), and Forex/Metals (if live MT5 bridge is active)
            const pairsToScan = (bot.pair === 'ALL')
              ? (isRealMode
                  ? allAvailablePairs.filter(p => {
                      const sym = p.replace('FX:', '').replace('-USD', '').replace('=X', '').replace('SOL:', '').split(':').pop()?.split('/')[0]?.toUpperCase() || '';
                      const isSol = !p.startsWith('FX:') && !!SOLANA_TOKEN_MINTS[sym];
                      const isMt5 = mt5LiveReadyRef.current && (p.startsWith('FX:') || ['GOLD', 'SILVER', 'OIL', 'XAUUSD'].includes(sym));
                      const isBin = hasConfiguredBinanceKeys() && !!normalizeBinanceSpotSymbol(p);
                      return isSol || isMt5 || isBin;
                    })
                  : allAvailablePairs)
              : [bot.pair];

            let signalOpened = false;

            for (const currentPair of pairsToScan) {
              if (signalOpened) break;

              // In REAL Mode, allow Solana on-chain tokens, Binance Spot pairs (when keys configured), or Forex/Metals when live MT5 bridge is active
              const pairSymbol = currentPair.replace('FX:', '').replace('-USD', '').replace('=X', '').replace('SOL:', '').split(':').pop()?.split('/')[0]?.toUpperCase() || '';
              const isCryptoOnChain = !!SOLANA_TOKEN_MINTS[pairSymbol];
              const isMt5LiveEligible = mt5LiveReadyRef.current && (currentPair.startsWith('FX:') || ['GOLD', 'SILVER', 'OIL', 'XAUUSD'].includes(pairSymbol));
              const isBinanceLiveEligible = hasConfiguredBinanceKeys() && !!normalizeBinanceSpotSymbol(currentPair);
              if (isRealMode && !isCryptoOnChain && !isMt5LiveEligible && !isBinanceLiveEligible) {
                continue;
              }

              // Prevent opening multiple positions on the exact same pair for the same bot
              if (activePositionsRef.current.some(p => p.pair === currentPair && p.botId === bot.id)) {
                continue;
              }

              const fetchedCandles = await fetchLiveMarketData(currentPair, bot.timeframe || '15');
              if (!fetchedCandles || fetchedCandles.length < 15) continue;
              
              const indicators = calculateIndicators(fetchedCandles, ['RSI', 'EMA', 'MACD', 'Bollinger Bands', 'Candlestick Patterns', 'SuperTrend', 'VWAP', 'ATR', 'ADX', 'MT5']) || {};
              const rsiValues = indicators.rsi || [];
              if (!rsiValues || rsiValues.length === 0) continue;

              const lastRsi = rsiValues[rsiValues.length - 1];
              const prevRsi = rsiValues.length >= 2 ? rsiValues[rsiValues.length - 2] : lastRsi;
              const emaValues = indicators.ema || [];
              const lastCandle = fetchedCandles[fetchedCandles.length - 1];
              const prevCandle = fetchedCandles.length >= 2 ? fetchedCandles[fetchedCandles.length - 2] : lastCandle;
              const lastClose = lastCandle?.close || 0;
              if (!lastClose || lastClose <= 0) continue;

              // Confirmation directionnelle de la bougie en cours (ne jamais acheter sur une bougie rouge en chute ni vendre sur une bougie verte)
              const isGreenCandle = lastCandle.close >= lastCandle.open;
              const isRedCandle = lastCandle.close <= lastCandle.open;

              // Indicateurs de volatilité (ATR 14) et de force de tendance (ADX 14 + DI)
              const atrValues = indicators.atr || [];
              const lastAtr = atrValues.length > 0 ? atrValues[atrValues.length - 1] : 0;
              const adxValues = indicators.adx?.adx || [];
              const plusDIValues = indicators.adx?.plusDI || [];
              const minusDIValues = indicators.adx?.minusDI || [];
              const lastAdx = adxValues.length > 0 ? adxValues[adxValues.length - 1] : 20;
              const lastPlusDI = plusDIValues.length > 0 ? plusDIValues[plusDIValues.length - 1] : 20;
              const lastMinusDI = minusDIValues.length > 0 ? minusDIValues[minusDIValues.length - 1] : 20;

              const macdHist = indicators.macd?.histogram || [];
              const lastHist = macdHist.length > 0 ? macdHist[macdHist.length - 1] : 0;
              const prevHist = macdHist.length > 1 ? macdHist[macdHist.length - 2] : 0;

              let signal: 'BUY' | 'SELL' | null = null;
              let reason = '';
              let aiConfidenceScore = 0;

              const mult = bot.selectivityMultiplier || 1.0;
              const closes = fetchedCandles.map(c => c.close);
              const volumes = fetchedCandles.map(c => c.volume || 0);

              const getEMA = (values: number[], period: number): number[] => {
                const ema: number[] = [];
                const k = 2 / (period + 1);
                let lastEma = values[0] || 0;
                ema.push(lastEma);
                for (let i = 1; i < values.length; i++) {
                  lastEma = values[i] * k + lastEma * (1 - k);
                  ema.push(lastEma);
                }
                return ema;
              };

              const ema50Series = getEMA(closes, 50);
              const lastEma50 = ema50Series[ema50Series.length - 1] || lastClose;
              const ema200Series = getEMA(closes, 200);
              const lastEma200 = ema200Series[ema200Series.length - 1] || lastEma50;
              const isMacroBullish = lastClose >= lastEma200 && lastEma50 >= lastEma200 * 0.995;
              const isMacroBearish = lastClose <= lastEma200 && lastEma50 <= lastEma200 * 1.005;
              const telemetrySummary = getLearningTelemetrySummary();
              const telemetryRsiOffset = telemetrySummary.totalTradesRecorded >= 3 ? telemetrySummary.suggestedRsiAdjustment : 0;

              if (bot.strategy === 'RSI Pullback' && closes.length >= 2) {
                const buyThreshold = 38 - (mult - 1.0) * 4 - telemetryRsiOffset;
                const sellThreshold = 62 + (mult - 1.0) * 4 + telemetryRsiOffset;
                const isBullishReversal = closes[closes.length - 1] > closes[closes.length - 2] && isGreenCandle && lastRsi > prevRsi;
                const isBearishReversal = closes[closes.length - 1] < closes[closes.length - 2] && isRedCandle && lastRsi < prevRsi;

                // Filtre de tendance EMA 50 & 200 : évite d'acheter en pleine capitulation ou de shorter un breakout haussier
                const isTrendFavorableBuy = lastClose >= lastEma50 * 0.985 && (closes.length < 35 || isMacroBullish || lastClose >= lastEma200 * 0.99);
                const isTrendFavorableSell = lastClose <= lastEma50 * 1.015 && (closes.length < 35 || isMacroBearish || lastClose <= lastEma200 * 1.01);

                // Confirmation de volume : évite les mèches creuses
                const lastVol = volumes[volumes.length - 1] || 0;
                const avgVol = volumes.slice(-5).reduce((s, v) => s + v, 0) / 5 || 1;
                const hasReversalVolume = lastVol >= avgVol * 0.85;

                // Protection anti-capitulation extrême (RSI trop bas = risque de chute libre)
                const isSafeRsiBounds = lastRsi >= 22 && lastRsi <= 78;

                if (lastRsi <= buyThreshold && isBullishReversal && isTrendFavorableBuy && hasReversalVolume && isSafeRsiBounds) {
                  signal = 'BUY';
                  reason = `RSI Pullback Haussier (${lastRsi.toFixed(1)} ↗) confirmé par bougie verte, volume et tendance Macro 200 EMA`;
                } else if (lastRsi >= sellThreshold && isBearishReversal && isTrendFavorableSell && hasReversalVolume && isSafeRsiBounds) {
                  signal = 'SELL';
                  reason = `RSI Pullback Baissier (${lastRsi.toFixed(1)} ↘) confirmé par bougie rouge, volume et tendance Macro 200 EMA`;
                }
              } else if (bot.strategy === 'EMA Cross' && closes.length >= 20) {
                const fastEma = getEMA(closes, 9);
                const slowEma = getEMA(closes, 20);

                const lastIdx = closes.length - 1;
                const prevIdx = closes.length - 2;

                const fastLast = fastEma[lastIdx];
                const slowLast = slowEma[lastIdx];
                const fastPrev = fastEma[prevIdx];
                const slowPrev = slowEma[prevIdx];

                const goldenCross = fastPrev <= slowPrev && fastLast > slowLast;
                const deathCross = fastPrev >= slowPrev && fastLast < slowLast;

                const lastVol = volumes[lastIdx] || 0;
                const avgVol = volumes.slice(-5).reduce((s, v) => s + v, 0) / 5 || 1;
                const volumeConfirm = lastVol >= avgVol * 0.95;

                // Filtre de momentum de pente + ADX : élimine les faux croisements en marché plat (sideways chop)
                const emaSlope = (slowLast - slowPrev) / (slowPrev || 1);
                const hasTrendMomentum = Math.abs(emaSlope) > 0.00012 && lastAdx >= 16;

                // Filtre de tendance Macro EMA 50 & 200 + RSI non-épuisé
                const isMacroAlignedBuy = lastClose >= lastEma50 * 0.99 && isGreenCandle && lastRsi >= 46 && lastRsi <= 70 && lastHist >= prevHist && (closes.length < 35 || isMacroBullish || lastClose >= lastEma200 * 0.995);
                const isMacroAlignedSell = lastClose <= lastEma50 * 1.01 && isRedCandle && lastRsi <= 54 && lastRsi >= 30 && lastHist <= prevHist && (closes.length < 35 || isMacroBearish || lastClose <= lastEma200 * 1.005);

                if (goldenCross && volumeConfirm && hasTrendMomentum && isMacroAlignedBuy) {
                  signal = 'BUY';
                  reason = `Crossover haussier EMA 9/20 confirmé par tendance Macro 200 EMA, ADX (${lastAdx.toFixed(0)}) et MACD`;
                } else if (deathCross && volumeConfirm && hasTrendMomentum && isMacroAlignedSell) {
                  signal = 'SELL';
                  reason = `Crossover baissier EMA 9/20 confirmé par tendance Macro 200 EMA, ADX (${lastAdx.toFixed(0)}) et MACD`;
                }
              } else if (bot.strategy === 'BB Mean Reversion') {
                const bbInds = indicators.bollingerBands ? indicators : (calculateIndicators(fetchedCandles, ['Bollinger Bands']) || {});
                if (bbInds.bollingerBands && bbInds.bollingerBands.lower && bbInds.bollingerBands.upper && closes.length >= 2) {
                  const mean = closes.slice(-20).reduce((s, v) => s + v, 0) / Math.min(20, closes.length);
                  let varianceSum = 0;
                  const slice = closes.slice(-20);
                  slice.forEach(v => { varianceSum += Math.pow(v - mean, 2); });
                  const stdDev = Math.sqrt(varianceSum / slice.length) || 1e-5;
                  
                  const lower = mean - 2.0 * stdDev;
                  const upper = mean + 2.0 * stdDev;
                  
                  const isBullishRebound = closes[closes.length - 1] > closes[closes.length - 2] && isGreenCandle && lastRsi > prevRsi;
                  const isBearishRebound = closes[closes.length - 1] < closes[closes.length - 2] && isRedCandle && lastRsi < prevRsi;

                  // Protection anti-chute libre & anti-breakout : ne jamais contre-trader si ADX > 32 (forte cassure directionnelle)
                  const isSafeRsiBuy = lastRsi >= 25 && lastRsi <= 45 && lastAdx < 32 && (closes.length < 35 || lastClose >= lastEma200 * 0.98);
                  const isSafeRsiSell = lastRsi <= 75 && lastRsi >= 55 && lastAdx < 32 && (closes.length < 35 || lastClose <= lastEma200 * 1.02);

                  // Filtre de compression (Squeeze) : ne pas trader si les bandes sont ultra-serrées (explosion imminente)
                  const bbBandwidth = (upper - lower) / (mean || 1);
                  const isNormalVolatility = bbBandwidth >= 0.005;

                  if ((lastClose <= lower || prevCandle.low <= lower) && isBullishRebound && isSafeRsiBuy && isNormalVolatility) {
                    signal = 'BUY';
                    reason = `Rebond BB basse validé par bougie verte (Prix: ${lastClose.toFixed(5)} | RSI: ${lastRsi.toFixed(1)} ↗)`;
                  } else if ((lastClose >= upper || prevCandle.high >= upper) && isBearishRebound && isSafeRsiSell && isNormalVolatility) {
                    signal = 'SELL';
                    reason = `Rejet BB haute validé par bougie rouge (Prix: ${lastClose.toFixed(5)} | RSI: ${lastRsi.toFixed(1)} ↘)`;
                  }
                }
              } else if (bot.strategy === 'SuperTrend Momentum') {
                const stInds = indicators.superTrend ? indicators : (calculateIndicators(fetchedCandles, ['SuperTrend']) || {});
                if (stInds.superTrend && stInds.superTrend.direction && stInds.superTrend.direction.length >= 2) {
                  const dirs = stInds.superTrend.direction;
                  const lastDir = dirs[dirs.length - 1];
                  const prevDir = dirs[dirs.length - 2];
                  const isBullishConfirm = isGreenCandle && lastClose >= lastEma50 * 0.995 && lastHist >= prevHist && lastRsi >= 48 && lastRsi <= 70 && lastAdx >= 16 && (closes.length < 35 || isMacroBullish || lastClose >= lastEma200 * 0.995);
                  const isBearishConfirm = isRedCandle && lastClose <= lastEma50 * 1.005 && lastHist <= prevHist && lastRsi <= 52 && lastRsi >= 30 && lastAdx >= 16 && (closes.length < 35 || isMacroBearish || lastClose <= lastEma200 * 1.005);

                  if (prevDir === 'DOWN' && lastDir === 'UP' && isBullishConfirm) {
                    signal = 'BUY';
                    reason = `Retournement SuperTrend Haussier confirmé par EMA 50/200, MACD et ADX (${lastAdx.toFixed(0)})`;
                  } else if (prevDir === 'UP' && lastDir === 'DOWN' && isBearishConfirm) {
                    signal = 'SELL';
                    reason = `Retournement SuperTrend Baissier confirmé par EMA 50/200, MACD et ADX (${lastAdx.toFixed(0)})`;
                  }
                }
              } else if (bot.strategy === 'VWAP Breakout') {
                const vwapInds = indicators.vwap ? indicators : (calculateIndicators(fetchedCandles, ['VWAP']) || {});
                if (vwapInds.vwap && vwapInds.vwap.length >= 2) {
                  const vwapVals = vwapInds.vwap;
                  const lastVwap = vwapVals[vwapVals.length - 1];
                  const prevClose = closes[closes.length - 2];
                  const lastEma20 = emaValues.length > 0 ? (emaValues[emaValues.length - 1] || lastClose) : lastClose;
                  const lastVol = volumes[volumes.length - 1] || 0;
                  const avgVol = volumes.slice(-5).reduce((s, v) => s + v, 0) / 5 || 1;
                  const hasBreakoutVol = lastVol >= avgVol * 0.95;

                  if (prevClose < lastVwap && lastClose > lastVwap && isGreenCandle && lastClose >= lastEma20 && lastHist >= 0 && lastRsi >= 48 && lastRsi <= 70 && hasBreakoutVol && (closes.length < 35 || isMacroBullish || lastClose >= lastEma200 * 0.99)) {
                    signal = 'BUY';
                    reason = `Cassure haussière du VWAP (${lastClose.toFixed(5)} > ${lastVwap.toFixed(5)}) validée par EMA 20/200, MACD et volume`;
                  } else if (prevClose > lastVwap && lastClose < lastVwap && isRedCandle && lastClose <= lastEma20 && lastHist <= 0 && lastRsi <= 52 && lastRsi >= 30 && hasBreakoutVol && (closes.length < 35 || isMacroBearish || lastClose <= lastEma200 * 1.01)) {
                    signal = 'SELL';
                    reason = `Cassure baissière du VWAP (${lastClose.toFixed(5)} < ${lastVwap.toFixed(5)}) validée par EMA 20/200, MACD et volume`;
                  }
                }
              } else if (bot.strategy === 'MT5 Smart Money (SMC) & Order Block Sniper' && closes.length >= 10) {
                const fvgs = indicators.fairValueGaps || [];
                const obs = indicators.orderBlocks || [];
                const highs = fetchedCandles.map(c => c.high);
                const lows = fetchedCandles.map(c => c.low);

                // Liquidity sweep: previous candle took out a 10-period high/low then current closed inside
                const lookbackWindow = Math.min(10, closes.length - 2);
                const recentMinLow = Math.min(...lows.slice(-lookbackWindow - 1, -1));
                const recentMaxHigh = Math.max(...highs.slice(-lookbackWindow - 1, -1));

                const isBullishSweep = prevCandle.low <= recentMinLow && lastClose > prevCandle.open && isGreenCandle;
                const isBearishSweep = prevCandle.high >= recentMaxHigh && lastClose < prevCandle.open && isRedCandle;

                // FVG & Order Block mitigation zones (within last 4 candles)
                const recentBullishFvg = fvgs.slice(-4).find(f => f.type === 'BULLISH' && lastClose >= f.bottom * 0.998 && lastClose <= f.top * 1.015);
                const recentBearishFvg = fvgs.slice(-4).find(f => f.type === 'BEARISH' && lastClose <= f.top * 1.002 && lastClose >= f.bottom * 0.985);
                const recentBullishOb = obs.slice(-4).find(o => o.type === 'BULLISH' && lastClose >= o.low * 0.998 && lastClose <= o.high * 1.015);
                const recentBearishOb = obs.slice(-4).find(o => o.type === 'BEARISH' && lastClose <= o.high * 1.002 && lastClose >= o.low * 0.985);

                const isSafeSmcRsiBuy = lastRsi >= 34 && lastRsi <= 66 && (closes.length < 35 || isMacroBullish || lastClose >= lastEma200 * 0.995);
                const isSafeSmcRsiSell = lastRsi <= 66 && lastRsi >= 34 && (closes.length < 35 || isMacroBearish || lastClose <= lastEma200 * 1.005);

                if ((isBullishSweep || recentBullishFvg || recentBullishOb) && isGreenCandle && isSafeSmcRsiBuy) {
                  signal = 'BUY';
                  const setupName = recentBullishOb ? 'Order Block Acheteur' : recentBullishFvg ? 'Fair Value Gap (FVG)' : 'Balayage de Liquidité';
                  reason = `[🏛️ MT5 Institutional SMC] Atténuation ${setupName} validée par bougie verte (RSI ${lastRsi.toFixed(1)} ↗ | ADX ${lastAdx.toFixed(0)}) & Structure Haussière`;
                } else if ((isBearishSweep || recentBearishFvg || recentBearishOb) && isRedCandle && isSafeSmcRsiSell) {
                  signal = 'SELL';
                  const setupName = recentBearishOb ? 'Order Block Vendeur' : recentBearishFvg ? 'Fair Value Gap (FVG)' : 'Balayage de Liquidité';
                  reason = `[🏛️ MT5 Institutional SMC] Rejet ${setupName} validé par bougie rouge (RSI ${lastRsi.toFixed(1)} ↘ | ADX ${lastAdx.toFixed(0)}) & Structure Baissière`;
                }
              } else if (bot.strategy === 'MT5 Triple Confluence Pro (Multi-Timeframe)' && closes.length >= 20) {
                const keltner = indicators.keltnerChannels;
                const stoch = indicators.stochRSI;
                const stochK = stoch && stoch.k.length > 0 ? stoch.k[stoch.k.length - 1] : 50;
                const stochD = stoch && stoch.d.length > 0 ? stoch.d[stoch.d.length - 1] : 50;
                const prevStochK = stoch && stoch.k.length > 1 ? stoch.k[stoch.k.length - 2] : stochK;
                const prevStochD = stoch && stoch.d.length > 1 ? stoch.d[stoch.d.length - 2] : stochD;

                const isTrendAlignedBuy = lastClose >= lastEma50 * 0.992 && lastClose >= (keltner?.middle[keltner.middle.length - 1] || lastClose) * 0.99 && (closes.length < 35 || isMacroBullish || lastClose >= lastEma200 * 0.995);
                const isTrendAlignedSell = lastClose <= lastEma50 * 1.008 && lastClose <= (keltner?.middle[keltner.middle.length - 1] || lastClose) * 1.01 && (closes.length < 35 || isMacroBearish || lastClose <= lastEma200 * 1.005);

                const isStochOversoldCross = prevStochK <= prevStochD && stochK > stochD && stochK <= 45;
                const isStochOverboughtCross = prevStochK >= prevStochD && stochK < stochD && stochK >= 55;

                const lastVol = volumes[volumes.length - 1] || 0;
                const avgVol = volumes.slice(-5).reduce((s, v) => s + v, 0) / 5 || 1;
                const isVolumeHealthy = lastVol >= avgVol * 0.85;

                if (isTrendAlignedBuy && isStochOversoldCross && isGreenCandle && lastAdx >= 16 && isVolumeHealthy) {
                  signal = 'BUY';
                  reason = `[🏛️ MT5 Triple Confluence Pro] Croisement Stoch-RSI (${stochK.toFixed(0)} > ${stochD.toFixed(0)}) aligné avec Keltner/EMA200 et ADX (${lastAdx.toFixed(0)})`;
                } else if (isTrendAlignedSell && isStochOverboughtCross && isRedCandle && lastAdx >= 16 && isVolumeHealthy) {
                  signal = 'SELL';
                  reason = `[🏛️ MT5 Triple Confluence Pro] Croisement Stoch-RSI (${stochK.toFixed(0)} < ${stochD.toFixed(0)}) aligné avec Keltner/EMA200 et ADX (${lastAdx.toFixed(0)})`;
                }
              } else if (bot.strategy === 'MT5 London/NY Session Liquidity Breakout' && closes.length >= 15) {
                const highs = fetchedCandles.map(c => c.high);
                const lows = fetchedCandles.map(c => c.low);
                const boxHigh = Math.max(...highs.slice(-11, -1));
                const boxLow = Math.min(...lows.slice(-11, -1));
                const boxRange = boxHigh - boxLow;

                const lastVol = volumes[volumes.length - 1] || 0;
                const avgVol = volumes.slice(-5).reduce((s, v) => s + v, 0) / 5 || 1;
                const isVolumeSurging = lastVol >= avgVol * 1.15;
                const isSufficientVolatility = boxRange >= lastAtr * 0.75;

                if (lastClose > boxHigh && isGreenCandle && isVolumeSurging && isSufficientVolatility && lastRsi >= 50 && lastRsi <= 74) {
                  signal = 'BUY';
                  reason = `[🏛️ MT5 Session Breakout] Cassure haussière du box institutionnel (${boxLow.toFixed(4)} - ${boxHigh.toFixed(4)}) avec pic de volume (+ ${((lastVol / avgVol - 1) * 100).toFixed(0)}%)`;
                } else if (lastClose < boxLow && isRedCandle && isVolumeSurging && isSufficientVolatility && lastRsi <= 50 && lastRsi >= 26) {
                  signal = 'SELL';
                  reason = `[🏛️ MT5 Session Breakout] Cassure baissière du box institutionnel (${boxLow.toFixed(4)} - ${boxHigh.toFixed(4)}) avec pic de volume (+ ${((lastVol / avgVol - 1) * 100).toFixed(0)}%)`;
                }
              } else if (bot.strategy === 'AI Autopilot (Machine à Cash)' && closes.length >= 10) {
                const ema9 = getEMA(closes, 9);
                const ema20 = indicators.ema || getEMA(closes, 20);

                const lastEma9 = ema9[ema9.length - 1] || lastClose;
                const lastEma20 = ema20.length > 0 ? (ema20[ema20.length - 1] || lastClose) : lastClose;

                // 1. Alignement de tendance multi-périodes (Stack EMA 9/20/50 + Macro EMA 200)
                const isBullishEmaStack = lastClose >= lastEma9 && lastEma9 >= lastEma20 && lastEma20 >= lastEma50;
                const isBearishEmaStack = lastClose <= lastEma9 && lastEma9 <= lastEma20 && lastEma20 <= lastEma50;
                const isBullishEma = lastClose > lastEma20 && lastEma20 >= lastEma50 * 0.995;
                const isBearishEma = lastClose < lastEma20 && lastEma20 <= lastEma50 * 1.005;

                let trendAlignmentScore = isBullishEmaStack ? 30 : isBearishEmaStack ? -30 : (isBullishEma ? 16 : isBearishEma ? -16 : 0);
                if (isMacroBullish) trendAlignmentScore += 10;
                else if (isMacroBearish) trendAlignmentScore -= 10;
                else if (lastClose < lastEma200 * 0.99) trendAlignmentScore -= 15;
                else if (lastClose > lastEma200 * 1.01) trendAlignmentScore += 15;

                // 2. Confluence RSI Régime-Adaptative (Ne pénalise plus le momentum haussier sain 50-68 !)
                let rsiScore = 0;
                if ((isBullishEmaStack || isBullishEma) && lastRsi >= 48 && lastRsi <= 68 && lastRsi >= prevRsi) {
                  // Momentum haussier sain dans le sens de la tendance
                  rsiScore = 26;
                } else if (lastClose >= lastEma50 * 0.988 && lastRsi < 42 && lastRsi >= 24 && lastRsi > prevRsi && isGreenCandle) {
                  // Rebond sur repli (Buy the dip) uniquement si support macro intact et bougie verte
                  rsiScore = 24;
                } else if ((isBearishEmaStack || isBearishEma) && lastRsi <= 52 && lastRsi >= 32 && lastRsi <= prevRsi) {
                  // Momentum baissier sain dans le sens de la tendance
                  rsiScore = -26;
                } else if (lastClose <= lastEma50 * 1.012 && lastRsi > 58 && lastRsi <= 76 && lastRsi < prevRsi && isRedCandle) {
                  // Rejet sur rallye baissier confirmé par bougie rouge
                  rsiScore = -24;
                } else if (lastRsi > 74) {
                  // Zone de surachat extrême : bloque l'achat au sommet
                  rsiScore = -22;
                } else if (lastRsi < 26) {
                  // Zone de survente extrême : bloque la vente au plus bas
                  rsiScore = 22;
                }

                // 3. Force de tendance ADX (14) & Direction (+DI / -DI)
                let adxScore = 0;
                if (lastAdx >= 20) {
                  if (lastPlusDI > lastMinusDI) adxScore = 18;
                  else if (lastMinusDI > lastPlusDI) adxScore = -18;
                }

                const agentMathScore = trendAlignmentScore + rsiScore + adxScore;

                const priceTrend = closes[closes.length - 1] - closes[Math.max(0, closes.length - 5)];
                const lastVol = volumes[volumes.length - 1] || 0;
                const avgVol = volumes.slice(-5).reduce((s, v) => s + v, 0) / 5 || 1;
                const isVolumeSpiking = lastVol > avgVol * 1.15;

                // 4. Confirmation de momentum MACD (expansion de l'histogramme dans le sens de la tendance)
                const isMacdBullishExpansion = lastHist > 0 && lastHist >= prevHist;
                const isMacdBearishExpansion = lastHist < 0 && lastHist <= prevHist;
                const macdScore = isMacdBullishExpansion ? 22 : isMacdBearishExpansion ? -22 : (lastHist > 0 ? 8 : -8);

                // 5. Patterns de chandeliers japonais récents (Marteau, Avalement)
                let patternScore = 0;
                if (indicators.patterns && indicators.patterns.length > 0) {
                  const recentPatterns = indicators.patterns.filter(p => p.index >= closes.length - 2);
                  for (const pat of recentPatterns) {
                    if (pat.name === 'Marteau' || pat.name === 'Avalement Haussier') {
                      patternScore += 15;
                    } else if (pat.name === 'Avalement Baissier') {
                      patternScore -= 15;
                    }
                  }
                }

                const volumeDirectionalBoost = isVolumeSpiking ? (priceTrend >= 0 ? 15 : -15) : 0;
                const agentMomentumScore = (priceTrend > 0 ? 20 : -20) + volumeDirectionalBoost + macdScore + patternScore;

                // 6. Membre C du Conseil (Risk & Contrarian Guard — inspiration karpathy/llm-council) :
                // Vérifie que la bougie n'est pas en épuisement (mèche de rejet contraire > corps) ni bloquée contre VWAP
                const candleRange = Math.max(1e-8, lastCandle.high - lastCandle.low);
                const upperWickRatio = (lastCandle.high - Math.max(lastCandle.open, lastCandle.close)) / candleRange;
                const lowerWickRatio = (Math.min(lastCandle.open, lastCandle.close) - lastCandle.low) / candleRange;
                const vwapSeries = indicators.vwap || [];
                const currentVwap = vwapSeries.length > 0 ? vwapSeries[vwapSeries.length - 1] : lastClose;

                let agentRiskContrarianScore = 0;
                if (lastClose >= currentVwap && upperWickRatio < 0.45 && lastRsi >= 44 && lastRsi <= 68) {
                  agentRiskContrarianScore = 25;
                } else if (lastClose <= currentVwap && lowerWickRatio < 0.45 && lastRsi <= 56 && lastRsi >= 32) {
                  agentRiskContrarianScore = -25;
                } else if (upperWickRatio >= 0.55 || lastRsi > 72) {
                  // Forte mèche haute de rejet ou surachat : avis défavorable à l'achat
                  agentRiskContrarianScore = -20;
                } else if (lowerWickRatio >= 0.55 || lastRsi < 28) {
                  // Forte mèche basse de rejet ou survente : avis défavorable à la vente
                  agentRiskContrarianScore = 20;
                }

                let agentCustomScore = 0;
                let customLog = "";
                if (bot.customRules) {
                  const rules = bot.customRules.toLowerCase();
                  let matches = 0;
                  
                  if (rules.includes('rsi') && lastRsi !== 0) {
                    const hasLt = rules.includes('<') || rules.includes('inférieur') || rules.includes('sous');
                    const hasGt = rules.includes('>') || rules.includes('supérieur') || rules.includes('sur');
                    
                    if (hasLt && lastRsi < 38) {
                      agentCustomScore += 35;
                      matches++;
                    } else if (hasGt && lastRsi > 62) {
                      agentCustomScore -= 35;
                      matches++;
                    }
                  }
                  
                  if (rules.includes('volume') || rules.includes('vol')) {
                    if (isVolumeSpiking) {
                      agentCustomScore += (priceTrend >= 0 ? 30 : -30);
                      matches++;
                    }
                  }

                  if (rules.includes('ema') || rules.includes('trend')) {
                    if (isBullishEma) {
                      agentCustomScore += 25;
                      matches++;
                    } else if (isBearishEma) {
                      agentCustomScore -= 25;
                      matches++;
                    }
                  }

                  if (rules.includes('macd')) {
                    if (isMacdBullishExpansion) {
                      agentCustomScore += 30;
                      matches++;
                    } else if (isMacdBearishExpansion) {
                      agentCustomScore -= 30;
                      matches++;
                    }
                  }
                  
                  if (matches > 0) {
                    customLog = ` • Règle Vibe-Trading complétée (Score: ${agentCustomScore > 0 ? '+' : ''}${agentCustomScore})`;
                  }
                }

                // Stage 2 (Peer Review Anonymisé du LLM Council) : évalue la concordance entre Membre A (Math/Trend), Membre B (Momentum) et Membre C (Risk/VWAP)
                const councilVotes = [
                  Math.sign(agentMathScore),
                  Math.sign(agentMomentumScore),
                  Math.sign(agentRiskContrarianScore)
                ];
                const bullishVotes = councilVotes.filter(v => v > 0).length;
                const bearishVotes = councilVotes.filter(v => v < 0).length;
                const maxConcordantVotes = Math.max(bullishVotes, bearishVotes);
                const hasDirectConflict = (agentMathScore > 15 && agentMomentumScore < -15) || (agentMathScore < -15 && agentMomentumScore > 15);
                const peerReviewFactor = hasDirectConflict ? 0.55 : maxConcordantVotes === 3 ? 1.15 : maxConcordantVotes === 2 ? 1.0 : 0.70;

                // Filtre anti-chop (marché plat sans tendance) : amortir si volatilité faible ou ADX < 15
                const avgClose10 = closes.slice(-10).reduce((s, c) => s + c, 0) / 10;
                const stdDev10 = Math.sqrt(closes.slice(-10).reduce((s, c) => s + Math.pow(c - avgClose10, 2), 0) / 10);
                const volRatio = stdDev10 / (avgClose10 || 1);
                const chopDamping = (volRatio < 0.0006 || lastAdx < 15) ? 0.55 : 1.0;

                // Stage 3 (Chairman Synthesis) : synthèse pondérée par la revue par les pairs et le filtre de régime
                const rawCouncilSynthesis =
                  agentMathScore * 0.42 +
                  agentMomentumScore * 0.38 +
                  agentRiskContrarianScore * 0.20 +
                  (bot.customRules ? agentCustomScore * 0.20 : 0);
                const finalScore = (rawCouncilSynthesis * peerReviewFactor * chopDamping) / mult;
                aiConfidenceScore = Math.abs(finalScore);
                const risk = bot.riskProfile || 'MODERATE';
                const reqScore = risk === 'CONSERVATIVE' ? 38 : risk === 'AGGRESSIVE' ? 26 : 32;

                const assetLabel = currencyPairs.find(c => c.value === currentPair)?.label || currentPair;

                // Validation stricte par le Chairman : au moins 2 membres sur 3 alignés + bougie courante directionnelle + alignement macro 200 EMA
                if (finalScore > reqScore && bullishVotes >= 2 && isGreenCandle && lastClose >= prevCandle.close && lastRsi <= 72 && (closes.length < 35 || isMacroBullish || lastClose >= lastEma200 * 0.99)) {
                  signal = 'BUY';
                  reason = `[LLM Council ${bullishVotes}/3 • Synthèse Chairman: +${finalScore.toFixed(0)}% | ADX ${lastAdx.toFixed(0)} | RSI ${lastRsi.toFixed(0)}] Impulsion haussière validée sur ${assetLabel}.${customLog}`;
                } else if (finalScore < -reqScore && bearishVotes >= 2 && isRedCandle && lastClose <= prevCandle.close && lastRsi >= 28 && (closes.length < 35 || isMacroBearish || lastClose <= lastEma200 * 1.01)) {
                  signal = 'SELL';
                  reason = `[LLM Council ${bearishVotes}/3 • Synthèse Chairman: ${finalScore.toFixed(0)}% | ADX ${lastAdx.toFixed(0)} | RSI ${lastRsi.toFixed(0)}] Impulsion baissière validée sur ${assetLabel}.${customLog}`;
                } else {
                  if (Math.random() < 0.15) {
                    addBotLogRef.current(bot.id, "IA Autopilot", `Scan Council de ${assetLabel} (Votes: ${maxConcordantVotes}/3 | Score: ${finalScore.toFixed(0)}% / Requis: ±${reqScore}% | ADX: ${lastAdx.toFixed(0)})${customLog}. Attente de consensus.`, 'info');
                  }
                }
              }

              if (signal) {
                const cleanPairPre = currentPair.replace('FX:', '').replace('-USD', '').replace('=', '').replace('SOL:', '');

                // 0. Adaptive Closed-Loop Cooldown (90m pause after 3 consecutive losses on this pair)
                const learningProfile = getStrategyLearningProfile(bot.strategy, cleanPairPre);
                if (learningProfile.isOnCooldown) {
                  addBotLogRef.current(bot.id, bot.strategy, `[IA Apprentissage - Cooldown] Signal ${signal} sur ${cleanPairPre} SUSPENDU : ${learningProfile.cooldownReason}.`, 'info');
                  continue;
                }

                // 0b. Live Sector Intelligence Gate (ForexFactory Blackout, Critical News, Sentiment Alignment)
                const liveIntelSnap = marketIntelSnapshotRef.current;
                if (liveIntelSnap) {
                  const symIntel = evaluateSymbolIntelligence(cleanPairPre, liveIntelSnap);
                  if (symIntel.eventBlackout) {
                    const evNames = symIntel.blackoutEvents.map(e => `${e.country} ${e.title}`).join(', ');
                    addBotLogRef.current(bot.id, bot.strategy, `[Calendrier Éco - Blackout] Signal ${signal} sur ${cleanPairPre} BLOQUÉ (±30m autour de : ${evNames}).`, 'info');
                    continue;
                  }
                  if (signal === 'BUY' && symIntel.hardBlockBuy) {
                    addBotLogRef.current(bot.id, bot.strategy, `[Alerte News Secteur] Achat sur ${cleanPairPre} BLOQUÉ : ${symIntel.hardBlockReason}.`, 'error');
                    continue;
                  }
                  if ((signal === 'BUY' && symIntel.sentimentScore <= -40) || (signal === 'SELL' && symIntel.sentimentScore >= 40)) {
                    addBotLogRef.current(bot.id, bot.strategy, `[Sentiment Secteur] Signal ${signal} sur ${cleanPairPre} filtré (news opposées : ${symIntel.bias}, score ${symIntel.sentimentScore}).`, 'info');
                    continue;
                  }
                  if ((signal === 'BUY' && symIntel.sentimentScore >= 20) || (signal === 'SELL' && symIntel.sentimentScore <= -20)) {
                    aiConfidenceScore = Math.min(100, aiConfidenceScore * 1.1);
                  }
                }

                let learningBlocked = false;
                let learningReason = '';
                let isWinningPatternMatch = false;
                let winningPatternReason = '';

                const currentEmaTrend = emaValues && emaValues.length > 0 ? (lastClose > emaValues[emaValues.length - 1] ? 'ABOVE' : 'BELOW') : undefined;
                const relevantLearnings = botLearningsRef.current.filter(l => l.botId === bot.id || l.botId === 'manual' || l.pair === currentPair);
                
                for (const learning of relevantLearnings) {
                  if (learning.pair === currentPair && (learning.type === signal || !learning.type)) {
                    if (learning.entryRsi !== undefined) {
                      const rsiDiff = Math.abs(lastRsi - learning.entryRsi);
                      const isTrendMatch = !learning.entryEmaTrend || learning.entryEmaTrend === currentEmaTrend;
                      if (rsiDiff < 7 && isTrendMatch) {
                        if ((learning.lossAmount ?? 0) > 0) {
                          learningBlocked = true;
                          learningReason = learning.learningEffect || `Règle de perte passée (RSI ~${learning.entryRsi.toFixed(0)}, EMA ${learning.entryEmaTrend || 'alignée'})`;
                          break;
                        } else if ((learning.gainAmount ?? 0) > 0 || (learning.learningEffect && (learning.learningEffect.includes('Gagnant') || learning.learningEffect.includes('Gagnante')))) {
                          isWinningPatternMatch = true;
                          winningPatternReason = learning.learningEffect || `Motif gagnant validé (RSI ~${learning.entryRsi.toFixed(0)})`;
                        }
                      }
                    } else if ((learning.gainAmount ?? 0) > 0 || (learning.learningEffect && (learning.learningEffect.includes('Gagnant') || learning.learningEffect.includes('Gagnante')))) {
                      isWinningPatternMatch = true;
                      winningPatternReason = learning.learningEffect;
                    }
                  }
                }

                if (learningBlocked) {
                  const cleanPair = currentPair.replace('FX:', '').replace('-USD', '').replace('=', '').replace('SOL:', '');
                  addBotLogRef.current(bot.id, bot.strategy, `[IA Apprentissage - Protection] Signal ${signal} sur ${cleanPair} BLOQUÉ : Règle de perte passée (${learningReason}).`, 'info');
                  continue;
                }

                if (isWinningPatternMatch) {
                  const cleanPair = currentPair.replace('FX:', '').replace('-USD', '').replace('=', '').replace('SOL:', '');
                  addBotLogRef.current(bot.id, bot.strategy, `[IA Apprentissage - Motif Gagnant] Signal ${signal} sur ${cleanPair} OPTIMISÉ (+25% puissance) : ${winningPatternReason}.`, 'info');
                }

                const cleanPair = currentPair.replace('FX:', '').replace('-USD', '').replace('=', '').replace('SOL:', '');
                const isRealMode = (bot.mode || tradingModeRef.current) === 'REAL';
                const learningBooster = isWinningPatternMatch ? 1.25 : 1.0;
                let calculatedTradeAmt = 0;

                if (isRealMode) {
                  const adaptiveSymbolMult = getSymbolAdaptiveMultiplier(cleanPair);
                  const convictionMult = ((bot.strategy === 'AI Autopilot (Machine à Cash)' && aiConfidenceScore >= 35) ? 1.2 : 1.0) * learningBooster * adaptiveSymbolMult;
                  const dynamicRealSize = calculateVolatilityPositionSize({
                    accountCapital: bot.capital,
                    riskPercentage: 0.015,
                    entryPrice: lastClose || 100,
                    stopLossPrice: (lastClose || 100) * 0.985,
                    assetClass: 'CRYPTO'
                  }) || (bot.capital * 0.25);
                  calculatedTradeAmt = parseFloat((dynamicRealSize * convictionMult).toFixed(4));
                  const botSubIdx = (bot.subWallet || 1) - 1;
                  let subWalletObj = subWalletsRef.current[botSubIdx];
                  let subWalletBal = subWalletObj?.balance || 0;
                  const masterBal = solanaBalanceRef.current ?? 0;

                  // Si le sous-wallet assigné est vide, router vers un sous-wallet alimenté (ex: Sous-Wallet #1)
                  if (subWalletBal < 0.001 && subWalletsRef.current.length > 0) {
                    const fundedSub = subWalletsRef.current.find(s => (s.balance || 0) >= 0.002);
                    if (fundedSub) {
                      subWalletObj = fundedSub;
                      subWalletBal = fundedSub.balance || 0;
                    }
                  }

                  // Le capital disponible pour le bot est le solde de son sous-wallet (ou du wallet principal)
                  const availableTradeBal = subWalletBal > 0.001 ? subWalletBal : masterBal;

                  const minMarginSetting = typeof window !== 'undefined'
                    ? parseFloat(localStorage.getItem('settings_min_margin_sol') || '0.001')
                    : 0.001;
                  const effectiveMinMargin = isNaN(minMarginSetting) || minMarginSetting <= 0 ? 0.001 : minMarginSetting;

                  if (availableTradeBal < effectiveMinMargin) {
                    addBotLogRef.current(bot.id, bot.strategy, `Signal ${signal} sur ${cleanPair} REJETÉ : Solde du Sous-Wallet #${bot.subWallet || 1} insuffisant (${availableTradeBal.toFixed(4)} SOL disponible, minimum requis: ${effectiveMinMargin.toFixed(4)} SOL).`, 'error');
                    continue;
                  }
                  
                  const reserveForGas = Math.max(0.002, (bot.priorityFee || 0.001) * 2);
                  const maxAffordable = Math.max(0, availableTradeBal - reserveForGas);
                  if (maxAffordable < effectiveMinMargin) {
                    addBotLogRef.current(bot.id, bot.strategy, `Signal ${signal} sur ${cleanPair} REJETÉ : Solde net disponible après réserve de gaz (${maxAffordable.toFixed(4)} SOL) inférieur au minimum requis (${effectiveMinMargin.toFixed(4)} SOL, ${reserveForGas.toFixed(4)} SOL protégés pour les frais de gaz).`, 'info');
                    continue;
                  }
                  calculatedTradeAmt = Math.min(calculatedTradeAmt > 0 ? calculatedTradeAmt : maxAffordable, maxAffordable);
                  if (calculatedTradeAmt > availableTradeBal) {
                    addBotLogRef.current(bot.id, bot.strategy, `Signal ${signal} sur ${cleanPair} REJETÉ : Marge requise (${calculatedTradeAmt.toFixed(4)} SOL) supérieure au solde disponible (${availableTradeBal.toFixed(4)} SOL).`, 'error');
                    continue;
                  }
                } else {
                  const effectiveBotCapital = bot.capital <= 1 ? 1000 : bot.capital;
                  if (bot.capital <= 1) {
                    setBots(prev => prev.map(item => item.id === bot.id ? { ...item, capital: 1000 } : item));
                  }
                  const allocatable = Math.max(0, balanceRef.current - (reserveVaultRef.current || 0));
                  const adaptiveDemoMult = getSymbolAdaptiveMultiplier(cleanPair);
                  const dynamicDemoSize = (calculateVolatilityPositionSize({
                    accountCapital: effectiveBotCapital,
                    riskPercentage: 0.015,
                    entryPrice: lastClose || 100,
                    stopLossPrice: (lastClose || 100) * 0.985,
                    assetClass: cleanPair.includes('EUR') ? 'FOREX' : cleanPair.includes('GOLD') ? 'COMMODITY' : 'CRYPTO'
                  }) || (effectiveBotCapital * 0.25)) * adaptiveDemoMult;
                  const minRequiredDemo = Math.max(2, Math.min(25, dynamicDemoSize));
                  if (allocatable < minRequiredDemo) {
                    addBotLogRef.current(bot.id, bot.strategy, `Signal ${signal} sur ${cleanPair} REJETÉ : Solde allocable insuffisant ($${allocatable.toFixed(2)} disponible, minimum requis : $${minRequiredDemo.toFixed(2)}, Coffre-Fort protégé : $${(reserveVaultRef.current || 0).toFixed(2)}).`, 'error');
                    continue;
                  }
                  // En Démo : dimensionnement adaptatif basé sur ATR / volatilité avec réserves DCA
                  const adaptiveSymbolMult = getSymbolAdaptiveMultiplier(cleanPair);
                  const convictionMult = ((bot.strategy === 'AI Autopilot (Machine à Cash)' && aiConfidenceScore >= 35) ? 1.2 : 1.0) * learningBooster * adaptiveSymbolMult;
                  const baseTradeAmt = dynamicDemoSize * convictionMult;
                  calculatedTradeAmt = parseFloat(Math.min(baseTradeAmt, allocatable).toFixed(2));
                  if (calculatedTradeAmt < minRequiredDemo) {
                    addBotLogRef.current(bot.id, bot.strategy, `Signal ${signal} sur ${cleanPair} REJETÉ : Montant disponible insuffisant ($${calculatedTradeAmt.toFixed(2)}).`, 'error');
                    continue;
                  }
                }

                // Synchronisation stricte du prix d'exécution avec le flux temps réel (évite tout écart initial avec checkStops)
                const executionPrice = resolveLivePrice(currentPair, livePricesRef.current) || lastClose;
                livePricesRef.current = { ...livePricesRef.current, [currentPair]: executionPrice };
                setLivePrices(prev => ({ ...prev, [currentPair]: executionPrice }));

                const orderId = 'pos_' + Math.random().toString(36).substring(2, 9);
                const isForexOrMetal = currentPair.startsWith('FX:') || ['GOLD', 'SILVER', 'OIL'].includes(pairSymbol);

                const closesForVol = fetchedCandles.map(c => c.close);
                const avg = closesForVol.slice(-15).reduce((s, val) => s + val, 0) / Math.min(15, closesForVol.length);
                const stdDev = Math.sqrt(closesForVol.slice(-15).reduce((s, val) => s + Math.pow(val - avg, 2), 0) / Math.min(15, closesForVol.length));
                const volatilityPct = stdDev / (avg || 1) || 0.002;
                const atrPct = (lastAtr > 0 && executionPrice > 0) ? (lastAtr / executionPrice) : (volatilityPct * 1.3);

                // Stop-Loss calibré sur 1.8x ATR (avec plancher anti-bruit de 1.2% sur Crypto et 0.6% sur Forex)
                // Take-Profit avec Ratio institutionnel Minimum 1:2.0 pour une espérance mathématique positive
                // Stop-Loss calibré sur 1.8x ATR (avec plancher anti-bruit de 1.4% sur Crypto et 0.7% sur Forex)
                // Take-Profit avec Ratio institutionnel Minimum 1:2.2+ pour une espérance mathématique hautement profitable
                const minSl = isForexOrMetal ? 0.007 : 0.014;
                const maxSl = isForexOrMetal ? 0.016 : 0.028;
                let slDistance = Math.min(maxSl, Math.max(minSl, atrPct * 1.8));
                let tpDistance = Math.max(isForexOrMetal ? 0.018 : 0.035, slDistance * 2.25);

                // Optimisation Risk/Reward par Apprentissage IA sur motif gagnant (Ratio 1:2.5)
                if (isWinningPatternMatch) {
                  slDistance = Math.max(minSl * 0.9, slDistance * 0.90);
                  tpDistance = parseFloat((slDistance * 2.5).toFixed(4));
                }

                const slPrice = signal === 'BUY' ? executionPrice * (1 - slDistance) : executionPrice * (1 + slDistance);
                const tpPrice = signal === 'BUY' ? executionPrice * (1 + tpDistance) : executionPrice * (1 - tpDistance);

                const newPos = {
                  id: orderId,
                  pair: currentPair,
                  type: signal,
                  entryPrice: executionPrice,
                  currentPrice: executionPrice,
                  amount: calculatedTradeAmt,
                  leverage: isRealMode ? 1 : (bot.strategy === 'AI Autopilot (Machine à Cash)'
                    ? (bot.riskProfile === 'CONSERVATIVE' ? 5 : bot.riskProfile === 'AGGRESSIVE' ? 20 : 10)
                    : 10),
                  sl: slPrice,
                  tp: tpPrice,
                  timestamp: Date.now(),
                  botId: bot.id,
                  highestPrice: executionPrice,
                  lowestPrice: executionPrice,
                  dcaCount: 1,
                  entryRsi: lastRsi !== 0 ? lastRsi : undefined,
                  entryEmaTrend: currentEmaTrend,
                  isAiPatternBoosted: isWinningPatternMatch,
                  aiBoostReason: isWinningPatternMatch ? winningPatternReason : undefined,
                  isCustomSl: false,
                  isCustomTp: false,
                  mode: (isRealMode ? 'REAL' : 'DEMO') as 'DEMO' | 'REAL'
                };

                // Determine if this pair has a Solana on-chain token (crypto) or is Forex (virtual only)
                const isCryptoPair = !!SOLANA_TOKEN_MINTS[pairSymbol];

                if (isRealMode && isCryptoPair && signal === 'BUY') {
                  // Execute real on-chain Jupiter swap for crypto pairs
                  const botSubIdx = (bot.subWallet || 1) - 1;
                  let subWalletObj = subWalletsRef.current[botSubIdx];
                  let subWalletBal = subWalletObj?.balance || 0;

                  if (subWalletBal < 0.001 && subWalletsRef.current.length > 0) {
                    const fundedSub = subWalletsRef.current.find(s => (s.balance || 0) >= 0.002);
                    if (fundedSub) {
                      subWalletObj = fundedSub;
                      subWalletBal = fundedSub.balance || 0;
                    }
                  }

                  const masterKey = getSessionSolanaPrivateKey();

                  if (subWalletBal < 0.001 && !masterKey) {
                    addBotLogRef.current(
                      bot.id,
                      bot.strategy,
                      `[⚠️ SOUS-WALLET #${bot.subWallet || 1} NON RENFLOUÉ] Solde: ${subWalletBal.toFixed(4)} SOL. Ordre ${pairSymbol} mis en attente.`,
                      'info'
                    );
                    continue;
                  }

                  const botSubKey = (subWalletBal > 0.001)
                    ? subWalletObj?.privateKey
                    : (masterKey || subWalletObj?.privateKey);

                  addBotLogRef.current(bot.id, bot.strategy, `[JUPITER SWAP RÉEL] Achat on-chain ${pairSymbol} via Jupiter (${calculatedTradeAmt.toFixed(4)} SOL)...`, 'info');

                  inFlightBotsRef.current[bot.id] = true;
                  executeJupiterSwap({
                    action: 'buy',
                    symbol: pairSymbol,
                    amountSol: calculatedTradeAmt,
                    customPrivateKey: botSubKey,
                    slippageBps: 150
                  }).then(res => {
                    if (res && res.success && res.txHash) {
                      addBotLogRef.current(bot.id, bot.strategy, `[JUPITER ACHAT RÉEL CONFIRMÉ] Hash: ${res.txHash.slice(0, 16)}... Solscan: ${getExplorerTxUrl('SOL', res.txHash)}`, 'trade');
                      setActivePositions(prev => {
                        if (prev.some(x => x.id === newPos.id)) return prev;
                        return [...prev, { ...newPos, txHash: res.txHash, mode: 'REAL' as const }];
                      });
                      signalOpened = true;

                      // Synchronisation immédiate du solde sous-wallet
                      if (subWalletsRef.current[botSubIdx]) {
                        subWalletsRef.current[botSubIdx].balance = Math.max(0, (subWalletsRef.current[botSubIdx].balance || 0) - calculatedTradeAmt);
                        setSubWallets([...subWalletsRef.current]);
                      }

                      // Déduction immédiate du solde SOL d'affichage
                      setSolanaBalance(prev => {
                        const next = prev !== null ? Math.max(0, prev - calculatedTradeAmt) : null;
                        if (typeof window !== 'undefined' && next !== null) {
                          localStorage.setItem('trade_solana_balance', next.toString());
                        }
                        return next;
                      });

                      if (typeof window !== 'undefined') {
                        window.dispatchEvent(new Event('web3_wallet_updated'));
                        window.dispatchEvent(new Event('storage'));
                      }

                      if (refreshWalletRef.current) {
                        setTimeout(() => refreshWalletRef.current(), 1500);
                        setTimeout(() => refreshWalletRef.current(), 4000);
                      }
                    } else {
                      addBotLogRef.current(bot.id, bot.strategy, `[ÉCHEC JUPITER ACHAT RÉEL] ${res?.error || 'Erreur swap DEX/Solana.'}`, 'error');
                    }
                  }).catch((err: any) => {
                    addBotLogRef.current(bot.id, bot.strategy, `[ERREUR JUPITER RÉEL] ${err?.message || 'Erreur swap Solana'}`, 'error');
                  }).finally(() => {
                    inFlightBotsRef.current[bot.id] = false;
                  });
                } else if (isRealMode && isForexOrMetal && mt5LiveReadyRef.current) {
                  // Execute REAL order through live MT5 bridge (/api/mt5) — strictly fail-closed if simulated or rejected
                  const mt5Lots = Math.max(0.01, Number(((bot.capital || 100) / 1000).toFixed(2)));
                  addBotLogRef.current(bot.id, bot.strategy, `[MT5 RÉEL] Envoi ordre ${signal} ${cleanPair} (${mt5Lots} lots) vers MT5 Bridge...`, 'info');
                  inFlightBotsRef.current[bot.id] = true;
                  placeRealMt5Order({
                    symbol: cleanPair,
                    type: signal === 'BUY' ? 'BUY' : 'SELL',
                    lots: mt5Lots,
                    price: executionPrice,
                    stopLoss: newPos.sl,
                    takeProfit: newPos.tp,
                    comment: `AlgoTrade-${bot.strategy}`,
                  }).then((mt5Res) => {
                    if (mt5Res.success && mt5Res.ticket && !mt5Res.isSimulated) {
                      addBotLogRef.current(bot.id, bot.strategy, `[MT5 RÉEL CONFIRMÉ] Ticket #${mt5Res.ticket} (${cleanPair}) à ${mt5Res.price || executionPrice}.`, 'trade');
                      setActivePositions((prev) => {
                        if (prev.some((x) => x.id === newPos.id)) return prev;
                        return [...prev, { ...newPos, txHash: `mt5_${mt5Res.ticket}`, mt5Ticket: mt5Res.ticket, executionVenue: 'MT5' as const, mode: 'REAL' as const }];
                      });
                      signalOpened = true;
                    } else {
                      addBotLogRef.current(bot.id, bot.strategy, `[ÉCHEC MT5 RÉEL] ${mt5Res.error || 'Ordre rejeté par MT5 Bridge.'}`, 'error');
                    }
                  }).finally(() => {
                    inFlightBotsRef.current[bot.id] = false;
                  });
                } else if (isRealMode && isCryptoPair && hasConfiguredBinanceKeys() && normalizeBinanceSpotSymbol(cleanPair)) {
                  // Execute REAL order through Binance Spot (/api/binance) when Binance API keys are configured
                  const quoteAmt = Math.max(10, Number((bot.capital || 50).toFixed(2)));
                  addBotLogRef.current(bot.id, bot.strategy, `[BINANCE RÉEL] Envoi ordre Spot ${signal} ${cleanPair} (${quoteAmt} USDT)...`, 'info');
                  inFlightBotsRef.current[bot.id] = true;
                  placeRealBinanceOrder({
                    pair: cleanPair,
                    side: signal === 'BUY' ? 'BUY' : 'SELL',
                    quoteOrderQty: quoteAmt,
                  }).then((binRes) => {
                    if (binRes.success && binRes.orderId) {
                      addBotLogRef.current(bot.id, bot.strategy, `[BINANCE RÉEL CONFIRMÉ] OrderId #${binRes.orderId} sur ${cleanPair}.`, 'trade');
                      setActivePositions((prev) => {
                        if (prev.some((x) => x.id === newPos.id)) return prev;
                        return [...prev, { ...newPos, txHash: `binance_${binRes.orderId}`, binanceOrderId: binRes.orderId, executionVenue: 'BINANCE' as const, mode: 'REAL' as const }];
                      });
                      signalOpened = true;
                    } else {
                      addBotLogRef.current(bot.id, bot.strategy, `[ÉCHEC BINANCE RÉEL] ${binRes.error || 'Ordre Binance rejeté.'}`, 'error');
                    }
                  }).finally(() => {
                    inFlightBotsRef.current[bot.id] = false;
                  });
                } else if (!isRealMode) {
                  // Route Forex & Commodities to MT5 bridge (SimulatedMT5Bridge) in DEMO mode
                  if (isForexOrMetal || cleanPair === 'EURUSD' || cleanPair === 'GOLD') {
                    getMT5Bridge().placeOrder({
                      symbol: cleanPair === 'GOLD' ? 'XAUUSD' : cleanPair,
                      type: signal === 'BUY' ? 'BUY' : 'SELL',
                      lots: Math.max(0.01, Number((calculatedTradeAmt / 1000).toFixed(2))),
                      price: executionPrice,
                      stopLoss: newPos.sl,
                      takeProfit: newPos.tp,
                      comment: `AlgoTrade-${bot.strategy}`
                    }).catch(() => {});
                  }

                  // Virtual execution strictly in DEMO mode
                  const demoPos = { ...newPos, mode: 'DEMO' as const };
                  setActivePositions(prev => {
                    if (prev.some(x => x.id === demoPos.id || (x.botId === bot.id && x.pair === demoPos.pair))) return prev;
                    return [...prev, demoPos];
                  });
                  balanceRef.current = Math.max(0, balanceRef.current - calculatedTradeAmt);
                  setBalance(bal => Math.max(0, bal - calculatedTradeAmt));
                  addBotLogRef.current(bot.id, bot.strategy, `Ordre ${signal} ouvert sur ${cleanPair} (${calculatedTradeAmt} $) à ${executionPrice.toFixed(5)}. Raison: ${reason}`, 'trade');
                  signalOpened = true;
                }
                break;
              }
            }
          }

        } catch (e: any) {
          const isMarketDataErr = e?.message && e.message.includes('[MarketDataError]');
          if (isMarketDataErr) {
            addBotLogRef.current(bot.id, bot.strategy, `Synchronisation du flux de marché réel en cours (${bot.pair.replace('FX:', '')})...`, 'info');
          } else {
            addBotLogRef.current(bot.id, bot.strategy, `Erreur d'analyse: ${e.message}`, 'error');
          }
        }
      }
    };

    let timerId: NodeJS.Timeout;
    const runTick = async () => {
      await botTick();
      timerId = setTimeout(runTick, 2500);
    };
    runTick();
    return () => clearTimeout(timerId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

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

  const handleDisperseSOL = async () => {
    if (subWallets.length === 0) return;
    setIsDispersing(true);
    setDisperseTxHash('');
    setDisperseError('');
    
    try {
      const pubKeys = subWallets.map(w => w.publicKey);
      const res = await disperseSolToSubWallets({
        subWalletPubKeys: pubKeys,
        amountPerWallet: disperseAmount
      });
      
      if (res && res.success && res.txHash) {
        setDisperseTxHash(res.txHash);
        addBotLog("system", "System", `[DISPERSE RÉUSSI] SOL distribué vers les 5 sous-portefeuilles ! Tx: ${res.txHash.slice(0, 12)}...`, 'trade');
      } else {
        setDisperseError(res.error || "Une erreur est survenue lors de la distribution.");
      }
    } catch (e: any) {
      setDisperseError(e.message || "Erreur de distribution");
    } finally {
      setIsDispersing(false);
    }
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
      const botSubIndex = (botConfig?.subWallet || 1) - 1;
      const masterKey = getSessionSolanaPrivateKey();
      const botSubWalletKey = subWalletsRef.current[botSubIndex]?.privateKey || masterKey || '';

      addBotLog(sourceLabel, botOrManualName, `[JUPITER VENTE RÉELLE] Vente on-chain ${pairSymbolForSell} via Jupiter...`, 'info');

      try {
        const res = await executeJupiterSwap({
          action: 'sell',
          symbol: pairSymbolForSell,
          amountSol: p.amount,
          customPrivateKey: botSubWalletKey,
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

      const botSubIndex = (botConfig?.subWallet || 1) - 1;
      const masterKey = getSessionSolanaPrivateKey();
      const botSubWalletKey = subWalletsRef.current[botSubIndex]?.privateKey || masterKey || '';

      addBotLog(sourceLabel, botOrManualName, `[VENTE RÉELLE SOL] Clôture de position pour $${cleanSymbol}...`, 'info');

      try {
        const res = await executeRealPumpTrade({
          action: 'sell',
          mint: mintAddress,
          amount: '100%',
          denominatedInSol: false,
          slippage: 15,
          priorityFee: priority,
          customPrivateKey: botSubWalletKey,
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

        // 3. Auto-sweep profit on-chain if sub-wallet is funded
        const botObj = p.botId ? botsRef.current.find(b => b.id === p.botId) : null;
        const subIndex = botObj ? (botObj.subWallet || 1) - 1 : 0;
        const subWalletKey = subWalletsRef.current[subIndex]?.privateKey || getSessionSolanaPrivateKey();
        const masterPubKey = getDerivedMasterPublicKey();

        if (subWalletKey && masterPubKey && masterPubKey.length >= 32 && netProfitSol > 0.000001) {
          sweepSubWalletProfitToMaster({
            subWalletPrivateKey: subWalletKey,
            masterPublicKey: masterPubKey,
            netProfitSol
          }).then(sweepRes => {
            const txId = sweepRes?.txHash || sweepRes?.signature;
            if (sweepRes && sweepRes.success && txId) {
              const logMsg = `[✅ PROFIT ON-CHAIN CONFIRMÉ] ${netProfitSol.toFixed(6)} SOL transféré au wallet ${masterPubKey.slice(0, 8)}... Tx: ${txId.slice(0, 16)}... (Solscan: ${getExplorerTxUrl('SOL', txId)})`;
              if (p.botId) {
                addBotLog(p.botId, botObj?.strategy || 'Bot', logMsg, 'trade');
              }
            } else if (sweepRes && sweepRes.error) {
              const errMsg = `[ℹ️ PROFIT CRÉDITÉ AU WALLET] +${netProfitSol < 0.001 ? netProfitSol.toFixed(6) : netProfitSol.toFixed(4)} SOL ajoutés au solde. Sweep on-chain: ${sweepRes.error}`;
              if (p.botId) {
                addBotLog(p.botId, botObj?.strategy || 'Bot', errMsg, 'info');
              }
            }
          }).catch(err => {
            console.warn("[SOLANA PROFIT SWEEP ERROR]", err);
          });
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

  const handleToggleBot = (botId: string) => {
    const bot = botsRef.current.find(b => b.id === botId);
    if (!bot) return;

    const nextStatus = bot.status === 'RUNNING' ? 'STOPPED' : 'RUNNING';

    if (nextStatus === 'RUNNING') {
      const isRealBot = bot.mode === 'REAL';
      
      let allocatable = 0;
      if (isRealBot) {
        const botSubIndex = (bot.subWallet || 1) - 1;
        const subWalletObj = subWalletsRef.current[botSubIndex];
        const subWalletBal = subWalletObj?.balance || 0;
        const masterBal = Math.max(0, (solanaBalanceRef.current ?? 0) - (reserveVaultSolRef.current ?? 0));
        allocatable = subWalletBal > 0.001 ? subWalletBal : masterBal;
      } else {
        allocatable = Math.max(0, balanceRef.current - (reserveVaultRef.current ?? 0));
      }

      const minRequired = isRealBot ? 0.001 : 1;

      if (allocatable < minRequired) {
        const currency = isRealBot ? 'SOL' : '$';
        const msg = `Relance impossible : Solde disponible insuffisant (${isRealBot ? allocatable.toFixed(4) : allocatable.toFixed(2)} ${currency} disponible, minimum requis : ${minRequired} ${currency}).`;
        addBotLog(bot.id, bot.strategy, msg, 'error');
        alert(msg);
        return;
      }

      // Si le capital précédent du bot dépasse le solde disponible actuel, on le réajuste strictement au solde disponible
      let newCapital = bot.capital;
      if (bot.capital > allocatable) {
        newCapital = isRealBot 
          ? parseFloat(Math.min(allocatable * 0.95, bot.capital).toFixed(4))
          : parseFloat(allocatable.toFixed(2));
        addBotLog(bot.id, bot.strategy, `Bot redémarré : Capital réajusté de ${bot.capital} à ${newCapital} ${isRealBot ? 'SOL' : '$'} pour respecter le solde disponible du compte.`, 'info');
      } else {
        addBotLog(bot.id, bot.strategy, `Bot redémarré avec ${newCapital} ${isRealBot ? 'SOL' : '$'}.`, 'info');
      }

      setBots(prev => prev.map(b => {
        if (b.id === botId) {
          const isResetLoss = (b.pnl ?? 0) <= -newCapital || (b.netProfit ?? 0) <= -newCapital;
          return {
            ...b,
            status: 'RUNNING',
            capital: newCapital,
            ...(isResetLoss ? { pnl: 0, netProfit: 0, pnlPercent: 0, consecutiveLosses: 0 } : {})
          };
        }
        return b;
      }));
    } else {
      addBotLog(bot.id, bot.strategy, `Bot mis en pause.`, 'info');
      setBots(prev => prev.map(b => b.id === botId ? { ...b, status: 'STOPPED' } : b));
    }
  };

  const handleDeleteBot = (botId: string) => {
    const pos = activePositionsRef.current.find(p => p.botId === botId);
    if (pos) {
      const current = livePrices[pos.pair] || pos.entryPrice;
      closePositionById(pos.id, current, "Suppression du Bot");
    }
    const targetBot = bots.find(b => b.id === botId);
    if (targetBot) {
      const isRealBot = targetBot.mode === 'REAL';
      if (isRealBot) {
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new Event('web3_wallet_updated'));
        }
      }
    }
    setBots(prev => prev.filter(b => b.id !== botId));
    setBotLogs(prev => prev.filter(l => l.botId !== botId));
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
    disperseAmount,
    setDisperseAmount,
    isDispersing,
    disperseTxHash,
    disperseError,
    subWallets,
    setSubWallets,
    selectedPair,
    setSelectedPair,
    addBotLog,
    handleToggleBot,
    handleDeleteBot,
    handleDisperseSOL,
    handleClosePosition,
    handleCloseAllPositions,
    resetDemoData
  };
}

export default useTradingEngine;

