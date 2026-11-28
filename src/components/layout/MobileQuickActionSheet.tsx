"use client";

import PanicKillSwitch from '@/components/layout/PanicKillSwitch';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle
} from "@/components/ui/dialog";
import {
  BarChart3,
  LineChart,
  Settings,
  Zap
} from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';

export default function MobileQuickActionSheet() {
  const [isOpen, setIsOpen] = useState(false);

  return (
    <>
      <button
        onClick={() => setIsOpen(true)}
        className="flex flex-col items-center justify-center -mt-5 bg-gradient-to-tr from-purple-600 via-[#9945FF] to-[#c2ff0c] p-3.5 rounded-full shadow-[0_0_20px_rgba(153,69,255,0.6)] text-black active:scale-95 transition-all duration-200 border-2 border-white/20 select-none z-10"
        aria-label="Actions rapides"
      >
        <Zap className="h-6 w-6 text-black fill-black" />
      </button>

      <Dialog open={isOpen} onOpenChange={setIsOpen}>
        <DialogContent className="max-w-sm bg-[#0e0a1a]/95 border border-white/10 text-white backdrop-blur-2xl rounded-3xl p-5 shadow-[0_0_50px_rgba(153,69,255,0.2)]">
          <DialogHeader className="border-b border-white/10 pb-3">
            <DialogTitle className="text-base font-headline font-black text-white flex items-center gap-2">
              <Zap className="h-4 w-4 text-[#c2ff0c]" />
              <span>Actions Rapides & Navigation</span>
            </DialogTitle>
            <DialogDescription className="text-xs text-white/50 font-body">
              Accès direct au terminal quantitatif et au contrôle des risques
            </DialogDescription>
          </DialogHeader>

          <div className="grid grid-cols-2 gap-2.5 py-1 font-body">
            <Link
              href="/terminal"
              onClick={() => setIsOpen(false)}
              className="p-3 bg-[#c2ff0c]/15 hover:bg-[#c2ff0c]/25 border border-[#c2ff0c]/30 rounded-2xl flex flex-col items-start gap-1.5 active:scale-95 transition-all"
            >
              <div className="p-2 bg-[#c2ff0c]/20 text-[#c2ff0c] rounded-xl">
                <Zap className="h-4 w-4" />
              </div>
              <div className="min-w-0 w-full">
                <span className="text-xs font-bold text-[#c2ff0c] font-headline block truncate">Terminal Quant</span>
                <span className="text-[10px] text-white/60 block truncate">Graphiques & Bots</span>
              </div>
            </Link>

            <Link
              href="/analysis"
              onClick={() => setIsOpen(false)}
              className="p-3 bg-purple-600/20 hover:bg-purple-600/30 border border-purple-500/30 rounded-2xl flex flex-col items-start gap-1.5 active:scale-95 transition-all"
            >
              <div className="p-2 bg-purple-500/30 text-purple-200 rounded-xl">
                <LineChart className="h-4 w-4" />
              </div>
              <div className="min-w-0 w-full">
                <span className="text-xs font-bold text-purple-200 font-headline block truncate">Analyse IA</span>
                <span className="text-[10px] text-white/60 block truncate">Backtest & Signaux</span>
              </div>
            </Link>

            <Link
              href="/analytics"
              onClick={() => setIsOpen(false)}
              className="p-3 bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 rounded-2xl flex flex-col items-start gap-1.5 active:scale-95 transition-all"
            >
              <div className="p-2 bg-emerald-500/20 text-emerald-300 rounded-xl">
                <BarChart3 className="h-4 w-4" />
              </div>
              <div className="min-w-0 w-full">
                <span className="text-xs font-bold text-emerald-300 font-headline block truncate">Performance</span>
                <span className="text-[10px] text-white/60 block truncate">PnL & Export CSV</span>
              </div>
            </Link>

            <Link
              href="/settings"
              onClick={() => setIsOpen(false)}
              className="p-3 bg-white/5 hover:bg-white/10 border border-white/10 rounded-2xl flex flex-col items-start gap-1.5 active:scale-95 transition-all"
            >
              <div className="p-2 bg-white/10 text-slate-200 rounded-xl">
                <Settings className="h-4 w-4" />
              </div>
              <div className="min-w-0 w-full">
                <span className="text-xs font-bold text-slate-200 font-headline block truncate">Paramètres</span>
                <span className="text-[10px] text-white/60 block truncate">MT5 & Clés API</span>
              </div>
            </Link>
          </div>

          <div className="pt-3 border-t border-white/10 flex items-center justify-between">
            <span className="text-xs font-medium text-white/70 font-body">Arrêt d&apos;Urgence Global :</span>
            <PanicKillSwitch />
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
