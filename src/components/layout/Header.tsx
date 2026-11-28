"use client";

import PanicKillSwitch from '@/components/layout/PanicKillSwitch';
import PWAInstallBanner from '@/components/layout/PWAInstallBanner';
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { SidebarTrigger } from "@/components/ui/sidebar";
import BinanceAgentConnectModal from '@/components/wallet/BinanceAgentConnectModal';
import { useAppState } from '@/context/AppContext';
import { cn, fetchLiveUsdHtgRate, getUsdHtgRate } from '@/lib/utils';
import {
  AlertTriangle,
  Bell,
  Bot,
  CheckCircle2,
  Settings,
  ShieldCheck
} from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';

export default function Header() {
  const {
    tradingMode,
    setTradingMode,
    bots,
    closedPositions
  } = useAppState();

  const [isMounted, setIsMounted] = useState(false);
  const [liveHtgRate, setLiveHtgRate] = useState<number>(getUsdHtgRate());

  useEffect(() => {
    setIsMounted(true);
    fetchLiveUsdHtgRate().then(rate => {
      if (rate && rate > 0) setLiveHtgRate(rate);
    });
  }, []);

  const activeBotsCount = (Array.isArray(bots) ? bots : []).filter(
    b => b && b.status === 'RUNNING' && (b.mode === 'REAL' ? 'REAL' : 'DEMO') === tradingMode
  ).length;

  const recentClosed = (Array.isArray(closedPositions) ? closedPositions : [])
    .filter(p => p && (p.mode === 'REAL' ? 'REAL' : 'DEMO') === tradingMode)
    .slice(0, 6);

  return (
    <header
      suppressHydrationWarning
      className="sticky top-0 z-40 w-full h-16 px-3 sm:px-5 flex items-center justify-between gap-2 bg-[#0c0817]/90 backdrop-blur-2xl border-b border-white/10 shadow-[0_4px_25px_rgba(0,0,0,0.65)]"
    >
      <div className="flex items-center gap-2.5 min-w-0">
        <SidebarTrigger className="text-white/70 hover:text-[#c2ff0c] hover:bg-white/5 rounded-xl" />

        <div className="hidden sm:flex items-center bg-black/50 border border-white/10 p-1 rounded-xl gap-1">
          <button
            type="button"
            onClick={() => setTradingMode('DEMO')}
            className={cn(
              "px-2.5 py-1 rounded-lg text-[10px] font-black uppercase font-headline transition-all cursor-pointer",
              tradingMode === 'DEMO'
                ? "bg-amber-500/25 text-amber-300 border border-amber-500/40"
                : "text-white/50 hover:text-white"
            )}
          >
            Démo
          </button>
          <button
            type="button"
            onClick={() => setTradingMode('REAL')}
            className={cn(
              "px-2.5 py-1 rounded-lg text-[10px] font-black uppercase font-headline transition-all cursor-pointer",
              tradingMode === 'REAL'
                ? "bg-emerald-500/25 text-emerald-300 border border-emerald-500/40"
                : "text-white/50 hover:text-white"
            )}
          >
            Réel
          </button>
        </div>

        {isMounted && (
          <div className="hidden lg:flex items-center gap-2 px-2.5 py-1 rounded-xl bg-white/[0.04] border border-white/10 text-[10px] font-mono text-white/60">
            <Bot className="h-3.5 w-3.5 text-[#c2ff0c]" />
            <span>{activeBotsCount} bot{activeBotsCount > 1 ? 's' : ''} actif{activeBotsCount > 1 ? 's' : ''}</span>
            <span className="text-white/20">|</span>
            <span>1 USD = {liveHtgRate.toFixed(1)} HTG</span>
          </div>
        )}
      </div>

      <div className="flex items-center gap-2 shrink-0">
        <PWAInstallBanner />
        <BinanceAgentConnectModal />
        <PanicKillSwitch />

        <Popover>
          <PopoverTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              className="relative h-9 w-9 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-white/80"
              aria-label="Notifications"
            >
              <Bell className="h-4 w-4" />
              {isMounted && recentClosed.length > 0 && (
                <span className="absolute top-1.5 right-1.5 h-2 w-2 rounded-full bg-[#c2ff0c]" />
              )}
            </Button>
          </PopoverTrigger>
          <PopoverContent align="end" className="w-80 bg-[#120d1d] border border-white/10 text-white rounded-2xl p-4 shadow-2xl">
            <div className="flex items-center justify-between border-b border-white/10 pb-2 mb-3">
              <span className="text-xs font-headline font-bold uppercase tracking-wider text-white/80 flex items-center gap-1.5">
                <ShieldCheck className="h-4 w-4 text-[#c2ff0c]" />
                Activité Récente ({tradingMode})
              </span>
              <span className="text-[10px] font-mono text-white/40">{recentClosed.length} clôtures</span>
            </div>
            {recentClosed.length === 0 ? (
              <p className="text-xs text-white/40 font-body py-4 text-center">
                Aucune clôture enregistrée sur ce mode.
              </p>
            ) : (
              <div className="space-y-2 max-h-64 overflow-y-auto">
                {recentClosed.map((pos: any) => {
                  const win = (pos.profit || 0) >= 0;
                  return (
                    <div key={pos.id} className="p-2.5 rounded-xl bg-white/[0.04] border border-white/5 flex items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-2 min-w-0">
                        {win ? (
                          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
                        ) : (
                          <AlertTriangle className="h-3.5 w-3.5 text-rose-400 shrink-0" />
                        )}
                        <span className="font-bold truncate">{pos.pair}</span>
                      </div>
                      <span className={cn("font-mono font-bold shrink-0", win ? "text-emerald-400" : "text-rose-400")}>
                        {win ? '+' : ''}{(pos.profit || 0).toFixed(2)} $
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </PopoverContent>
        </Popover>

        <Link href="/settings">
          <Button
            variant="ghost"
            size="icon"
            className="h-9 w-9 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-white/80 hover:text-[#c2ff0c]"
            aria-label="Paramètres"
          >
            <Settings className="h-4 w-4" />
          </Button>
        </Link>
      </div>
    </header>
  );
}
