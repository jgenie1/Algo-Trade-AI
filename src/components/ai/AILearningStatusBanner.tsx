"use client";

import { getLearningTelemetrySummary, type LearningTelemetrySummary } from '@/services/aiClosedLoopLearningService';
import { BrainCircuit, ShieldAlert, TrendingUp } from 'lucide-react';
import { useEffect, useState } from 'react';

export default function AILearningStatusBanner() {
  const [summary, setSummary] = useState<LearningTelemetrySummary | null>(null);

  useEffect(() => {
    const refresh = () => setSummary(getLearningTelemetrySummary());
    refresh();
    const id = setInterval(refresh, 15000);
    return () => clearInterval(id);
  }, []);

  if (!summary) return null;

  const best = summary.bestPerformingSymbols || [];
  const weak = summary.weakestSymbols || [];

  return (
    <div className="rounded-2xl bg-[#120a1c]/90 border border-white/10 px-4 py-3 flex flex-wrap items-center justify-between gap-3 shadow-lg">
      <div className="flex items-center gap-2.5 min-w-0">
        <div className="h-8 w-8 rounded-xl bg-purple-500/15 border border-purple-400/30 flex items-center justify-center shrink-0">
          <BrainCircuit className="h-4 w-4 text-purple-300" />
        </div>
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-[11px] font-black uppercase tracking-wider text-purple-200 font-headline">
              Apprentissage IA (24h)
            </span>
            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-white/5 border border-white/10 text-slate-300">
              {summary.totalTradesRecorded} trades • Win {summary.winRatePct.toFixed(1)}% • PnL moy. {summary.averagePnlPct >= 0 ? '+' : ''}{summary.averagePnlPct.toFixed(2)}%
            </span>
          </div>
          <p className="text-[11px] text-slate-400 truncate max-w-2xl">
            {summary.recommendedPromptTuning}
          </p>
        </div>
      </div>

      <div className="flex items-center gap-2 flex-wrap">
        {best.slice(0, 3).map((item) => (
          <span
            key={`best-${item.symbol}`}
            className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-1 rounded-lg bg-emerald-500/15 text-emerald-300 border border-emerald-500/30"
            title={`${item.winRatePct}% win rate (${item.trades} trades)`}
          >
            <TrendingUp className="h-3 w-3" />
            {item.symbol} +15%
          </span>
        ))}
        {weak.slice(0, 3).map((item) => (
          <span
            key={`weak-${item.symbol}`}
            className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-1 rounded-lg bg-amber-500/15 text-amber-300 border border-amber-500/30"
            title={`${item.winRatePct}% win rate (${item.trades} trades)`}
          >
            <ShieldAlert className="h-3 w-3" />
            {item.symbol} -35%
          </span>
        ))}
      </div>
    </div>
  );
}
