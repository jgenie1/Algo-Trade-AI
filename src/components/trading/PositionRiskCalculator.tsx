"use client";

import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useAppState } from '@/context/AppContext';
import { Calculator } from 'lucide-react';
import { useState } from 'react';

interface PositionRiskCalculatorProps {
  currentPrice?: number;
}

export default function PositionRiskCalculator({ currentPrice }: PositionRiskCalculatorProps) {
  const { balance } = useAppState();
  const [riskPercent, setRiskPercent] = useState<number>(1.0);
  const [stopLossPct, setStopLossPct] = useState<number>(1.5);

  const maxRiskAmount = balance * (riskPercent / 100);
  const recommendedNotional = stopLossPct > 0 ? maxRiskAmount / (stopLossPct / 100) : 0;
  const estimatedUnits = currentPrice && currentPrice > 0 ? (recommendedNotional / currentPrice) : 0;

  return (
    <Card className="bg-[#14101a] border-white/10 rounded-2xl p-5 space-y-4 font-body">
      <div className="border-b border-white/5 pb-3 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Calculator className="h-5 w-5 text-[#c2ff0c]" />
          <h3 className="text-sm font-extrabold font-headline uppercase text-white">
            Calculateur de Risque (USD)
          </h3>
        </div>
        <span className="text-[9px] bg-[#c2ff0c]/15 text-[#c2ff0c] px-2 py-0.5 rounded font-mono font-bold uppercase">
          RISK MGMT 1% / 2%
        </span>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div className="space-y-1">
          <label className="text-[10px] font-bold uppercase text-white/50 font-headline">Risque Maximal (%)</label>
          <div className="relative">
            <Input
              type="number"
              step="0.25"
              min="0.25"
              max="5"
              value={riskPercent}
              onChange={(e) => setRiskPercent(parseFloat(e.target.value) || 1.0)}
              className="h-10 bg-white/5 border-white/10 rounded-xl text-xs font-mono text-white pr-7"
            />
            <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-white/40 text-xs">%</span>
          </div>
        </div>

        <div className="space-y-1">
          <label className="text-[10px] font-bold uppercase text-white/50 font-headline">Distance Stop Loss (%)</label>
          <Input
            type="number"
            step="0.25"
            min="0.1"
            max="20"
            value={stopLossPct}
            onChange={(e) => setStopLossPct(parseFloat(e.target.value) || 1.5)}
            className="h-10 bg-white/5 border-white/10 rounded-xl text-xs font-mono text-white"
          />
        </div>
      </div>

      <div className="grid grid-cols-3 gap-3 p-3 bg-white/[0.03] rounded-xl border border-white/5 font-mono text-center">
        <div>
          <span className="text-[9px] text-white/40 block font-headline uppercase">Risque Max</span>
          <span className="text-sm font-extrabold text-rose-400">${maxRiskAmount.toFixed(2)}</span>
        </div>
        <div>
          <span className="text-[9px] text-white/40 block font-headline uppercase">Exposition Reco.</span>
          <span className="text-sm font-extrabold text-[#c2ff0c]">${recommendedNotional.toFixed(2)}</span>
        </div>
        <div>
          <span className="text-[9px] text-white/40 block font-headline uppercase">Unités Est.</span>
          <span className="text-sm font-extrabold text-purple-300">
            {estimatedUnits > 0 ? estimatedUnits.toFixed(4) : '-'}
          </span>
        </div>
      </div>
    </Card>
  );
}
