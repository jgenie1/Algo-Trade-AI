"use client";

import { Button } from '@/components/ui/button';
import { cn, formatUsdToHtg } from '@/lib/utils';
import { useAppState } from '@/context/AppContext';
import { Activity, PlusCircle, RefreshCw, RotateCcw, ShieldCheck, Wallet } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';

interface PortfolioStatsHeaderProps {
  tradingMode: 'DEMO' | 'REAL';
  setTradingMode: (mode: 'DEMO' | 'REAL') => void;
  balance: number;
  equity: number;
  activePositions: any[];
  handleResetDemo: () => void;
}

export default function PortfolioStatsHeader({
  tradingMode,
  setTradingMode,
  balance,
  equity,
  activePositions,
  handleResetDemo
}: PortfolioStatsHeaderProps) {
  const isDemo = tradingMode === 'DEMO';
  const safeActivePositions = Array.isArray(activePositions) ? activePositions : [];
  const modePositions = safeActivePositions.filter(
    (p) => p && (p.mode === 'REAL' ? 'REAL' : 'DEMO') === tradingMode
  );
  const unrealizedPnL = equity - balance;
  const { brokerStatus, refreshBrokerBalance, addDemoFunds, withdrawFunds, reserveVault } = useAppState();
  const [wdAmount, setWdAmount] = useState('');
  const [wdSource, setWdSource] = useState<'AVAILABLE' | 'VAULT'>('AVAILABLE');
  const [wdMsg, setWdMsg] = useState('');
  const handleWithdraw = () => {
    const res = withdrawFunds(parseFloat(wdAmount), wdSource);
    setWdMsg(res.message);
    if (res.ok) setWdAmount('');
  };
  const [showFunds, setShowFunds] = useState(false);
  const [customAmount, setCustomAmount] = useState('');
  const [fundsMsg, setFundsMsg] = useState('');

  const handleAdd = (amt: number) => {
    setFundsMsg(addDemoFunds(amt) ? '+' + amt.toLocaleString('fr-FR') + ' $ ajoutés au solde démo.' : 'Montant invalide (0 < montant ≤ 1 000 000).');
    setCustomAmount('');
  };

  return (
    <div className="flex flex-col xl:flex-row items-stretch xl:items-center justify-between gap-4 bg-gradient-to-b from-[#160e29]/95 via-[#110a20]/95 to-[#0d0718]/95 border border-white/15 rounded-3xl p-4 sm:p-5 w-full shadow-[0_20px_50px_rgba(0,0,0,0.8),inset_0_1px_1px_rgba(255,255,255,0.15)] relative overflow-hidden backdrop-blur-2xl transition-all duration-300">
      <div className="absolute top-0 left-0 right-0 h-[2px] bg-gradient-to-r from-amber-400 via-purple-500 to-[#c2ff0c] opacity-80" />

      <div className="flex items-center justify-between sm:justify-start bg-black/60 border border-white/12 p-1.5 rounded-2xl gap-1.5 shrink-0 w-full xl:w-auto shadow-inner">
        <Button
          variant="ghost"
          onClick={() => setTradingMode('DEMO')}
          className={cn(
            "flex-1 sm:flex-initial px-4 py-2 h-10 text-xs font-black uppercase rounded-xl transition-all duration-200 font-headline flex items-center justify-center gap-2 border cursor-pointer select-none active:scale-95",
            isDemo
              ? "bg-gradient-to-r from-amber-500/30 to-amber-600/20 text-amber-300 border-amber-500/50 shadow-[0_0_20px_rgba(245,158,11,0.3)]"
              : "text-slate-400 hover:text-white hover:bg-white/5 border-transparent"
          )}
        >
          <span className={cn("h-2 w-2 rounded-full", isDemo ? "bg-amber-400 animate-pulse" : "bg-slate-500")} />
          <span>Paper / Démo</span>
        </Button>

        <Button
          variant="ghost"
          onClick={() => setTradingMode('REAL')}
          className={cn(
            "flex-1 sm:flex-initial px-4 py-2 h-10 text-xs font-black uppercase rounded-xl transition-all duration-200 font-headline flex items-center justify-center gap-2 border cursor-pointer select-none active:scale-95",
            !isDemo
              ? "bg-gradient-to-r from-emerald-600/40 to-teal-600/30 text-emerald-200 border-emerald-400/60 shadow-[0_0_25px_rgba(16,185,129,0.35)]"
              : "text-slate-400 hover:text-white hover:bg-white/5 border-transparent"
          )}
        >
          <span className={cn("h-2 w-2 rounded-full", !isDemo ? "bg-[#c2ff0c] animate-pulse" : "bg-slate-500")} />
          <span>Réel (MT5 / Binance)</span>
        </Button>

        {isDemo && (
          <Button
            variant="ghost"
            onClick={handleResetDemo}
            title="Réinitialiser le solde à 10 000 $, effacer les bots & positions démo."
            className="px-3 py-2 h-10 text-[11px] font-black uppercase rounded-xl transition-all duration-200 font-headline flex items-center justify-center gap-1.5 bg-rose-500/20 text-rose-300 border border-rose-500/40 hover:bg-rose-500/30 ml-0.5 cursor-pointer select-none shrink-0 active:scale-95"
          >
            <RotateCcw className="h-3.5 w-3.5 text-rose-300" />
            <span className="hidden sm:inline">Reset</span>
          </Button>
        )}
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 flex-1 justify-end">
        <div className="p-3 bg-black/40 hover:bg-white/[0.04] border border-white/10 hover:border-amber-500/40 rounded-2xl space-y-1 transition-all duration-200 shadow-md">
          <div className="text-[10px] uppercase font-black text-amber-400/90 font-headline tracking-wider flex items-center gap-1.5">
            <Wallet className="h-3.5 w-3.5 text-amber-400" />
            {isDemo ? 'Solde Paper' : 'Solde Broker'}
          </div>
          <div className="text-lg sm:text-xl font-black text-amber-300 font-headline tracking-tight tabular-nums truncate">
            {balance.toLocaleString('fr-FR', { minimumFractionDigits: 2 })} $
          </div>
          <div className="text-[11px] text-purple-300 font-mono font-bold truncate">
            ≈ {formatUsdToHtg(balance)}
          </div>
        </div>

        <div className="p-3 bg-black/40 hover:bg-white/[0.04] border border-white/10 hover:border-purple-500/40 rounded-2xl space-y-1 transition-all duration-200 shadow-md">
          <div className="text-[10px] uppercase font-black text-purple-300 font-headline tracking-wider flex items-center gap-1.5">
            <ShieldCheck className="h-3.5 w-3.5 text-purple-400" />
            Équité Totale
          </div>
          <div className="text-lg sm:text-xl font-black text-white font-headline tracking-tight tabular-nums truncate">
            {equity.toLocaleString('fr-FR', { minimumFractionDigits: 2 })} $
          </div>
          <div className={cn("text-[11px] font-mono font-bold truncate", unrealizedPnL >= 0 ? "text-emerald-400" : "text-rose-400")}>
            PnL latent : {unrealizedPnL >= 0 ? '+' : ''}{unrealizedPnL.toFixed(2)} $
          </div>
        </div>

        <div className="p-3 bg-black/40 hover:bg-white/[0.04] border border-white/10 hover:border-emerald-500/40 rounded-2xl space-y-1 transition-all duration-200 shadow-md">
          <div className="text-[10px] uppercase font-black text-emerald-400 font-headline tracking-wider flex items-center gap-1.5">
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
            Coffre Sécurisé (10%)
          </div>
          <div className="text-lg sm:text-xl font-black text-emerald-300 font-headline tracking-tight tabular-nums truncate">
            {reserveVault.toLocaleString('fr-FR', { minimumFractionDigits: 2 })} $
          </div>
          <div className="text-[11px] text-white/50 font-mono truncate">Non réutilisé par les trades</div>
        </div>

        <div className="p-3 bg-black/40 hover:bg-white/[0.04] border border-white/10 hover:border-cyan-500/40 rounded-2xl space-y-1 transition-all duration-200 shadow-md col-span-2 sm:col-span-1">
          <div className="text-[10px] uppercase font-black text-cyan-400 font-headline tracking-wider flex items-center gap-1.5">
            <Activity className="h-3.5 w-3.5 text-cyan-400" />
            Positions Ouvertes
          </div>
          <div className="text-lg sm:text-xl font-black text-cyan-300 font-headline tracking-tight tabular-nums">
            {modePositions.length} active{modePositions.length > 1 ? 's' : ''}
          </div>
          <div className="text-[11px] text-emerald-400 font-mono font-bold truncate">
            {isDemo ? 'Flux Réel • Paper' : 'Exécution Broker'}
          </div>
        </div>
      </div>

      <div className="w-full xl:basis-full order-last">
        <Button
          variant="ghost"
          onClick={() => setShowFunds(v => !v)}
          className="h-9 px-3 text-[11px] font-black uppercase rounded-xl font-headline flex items-center gap-1.5 bg-emerald-500/15 text-emerald-300 border border-emerald-500/40 hover:bg-emerald-500/25 cursor-pointer"
        >
          <PlusCircle className="h-4 w-4" />
          <span>{isDemo ? 'Ajouter / Retirer des fonds' : 'Fonds du compte réel'}</span>
        </Button>

        {showFunds && isDemo && (
          <div className="mt-3 p-3 rounded-2xl bg-black/40 border border-white/10 flex flex-wrap items-center gap-2">
            {[1000, 5000, 10000, 50000].map(a => (
              <Button key={a} variant="ghost" onClick={() => handleAdd(a)} className="h-9 px-3 text-xs font-bold rounded-xl bg-white/5 border border-white/10 text-white hover:bg-white/10 cursor-pointer">
                +{a.toLocaleString('fr-FR')} $
              </Button>
            ))}
            <input
              type="number"
              min={1}
              max={1000000}
              value={customAmount}
              onChange={(e) => setCustomAmount(e.target.value)}
              placeholder="Montant libre"
              className="h-9 w-32 px-3 rounded-xl bg-white/5 border border-white/10 text-white text-xs font-mono"
            />
            <Button variant="ghost" onClick={() => handleAdd(parseFloat(customAmount))} className="h-9 px-3 text-xs font-bold rounded-xl bg-[#c2ff0c] text-black hover:bg-[#b0ec00] cursor-pointer">
              Ajouter
            </Button>
            {fundsMsg && <span className="text-[11px] text-emerald-300 font-mono">{fundsMsg}</span>}

            <div className="w-full border-t border-white/10 pt-3 mt-1 flex flex-wrap items-center gap-2">
              <span className="text-[11px] uppercase font-black text-rose-300 font-headline">Retirer</span>
              <select
                value={wdSource}
                onChange={(e) => setWdSource(e.target.value as 'AVAILABLE' | 'VAULT')}
                className="h-9 px-2 rounded-xl bg-white/5 border border-white/10 text-white text-xs"
              >
                <option value="AVAILABLE" className="bg-[#120d1d]">Solde disponible</option>
                <option value="VAULT" className="bg-[#120d1d]">Coffre sécurisé</option>
              </select>
              <input
                type="number"
                min={1}
                value={wdAmount}
                onChange={(e) => setWdAmount(e.target.value)}
                placeholder="Montant"
                className="h-9 w-28 px-3 rounded-xl bg-white/5 border border-white/10 text-white text-xs font-mono"
              />
              <Button variant="ghost" onClick={handleWithdraw} className="h-9 px-3 text-xs font-bold rounded-xl bg-rose-500/20 text-rose-200 border border-rose-500/40 hover:bg-rose-500/30 cursor-pointer">
                Retirer
              </Button>
              {wdMsg && <span className="text-[11px] text-slate-300 font-mono">{wdMsg}</span>}
            </div>
          </div>
        )}

        {showFunds && !isDemo && (
          <div className="mt-3 p-4 rounded-2xl bg-black/40 border border-white/10 space-y-2 text-xs text-slate-300">
            <div className="flex items-center gap-2 font-bold">
              <span className={cn("h-2 w-2 rounded-full", brokerStatus.connected ? "bg-emerald-400" : "bg-rose-500")} />
              {brokerStatus.connected ? 'Broker connecté (Binance) : le solde affiché est celui de votre compte.' : 'Broker non connecté : aucun ordre réel n\'est possible.'}
            </div>
            {!brokerStatus.connected && brokerStatus.error && <p className="text-rose-300 font-mono">{brokerStatus.error}</p>}
            <p className="text-white/60">
              L'argent réel ne transite pas par cette application : déposez vos fonds directement sur votre compte Binance (USDT spot). Le solde se met à jour automatiquement toutes les 30 s.
            </p>
            <div className="flex flex-wrap gap-2 pt-1">
              <Button variant="ghost" onClick={() => refreshBrokerBalance()} className="h-9 px-3 text-xs font-bold rounded-xl bg-white/5 border border-white/10 text-white hover:bg-white/10 cursor-pointer flex items-center gap-1.5">
                <RefreshCw className="h-3.5 w-3.5" /> Actualiser le solde
              </Button>
              <Link href="/settings">
                <Button variant="ghost" className="h-9 px-3 text-xs font-bold rounded-xl bg-[#c2ff0c] text-black hover:bg-[#b0ec00] cursor-pointer">
                  Connecter Binance (clés API)
                </Button>
              </Link>
            </div>
          </div>
        )}
      </div>    </div>
  );
}
