"use client";

import PositionRiskCalculator from '@/components/trading/PositionRiskCalculator';
import { Button } from '@/components/ui/button';
import { Card, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select';
import { Slider } from '@/components/ui/slider';
import { useAppState } from '@/context/AppContext';
import { currencyPairs as allCurrencyPairs } from '@/hooks/useTradingEngine';
import { resolveLivePrice } from '@/lib/symbolUtils';
import { cn, getRealMarketBasePrice } from '@/lib/utils';
import type { Position } from '@/types';
import { AlertTriangle, TrendingDown, TrendingUp, Zap } from 'lucide-react';
import React, { useRef, useState } from 'react';

const currencyPairs = allCurrencyPairs.filter(c => c.value !== 'ALL');

interface ManualOrderFormProps {
  livePrices: { [key: string]: number };
  priceDirections: { [key: string]: 'up' | 'down' | 'flat' };
  addBotLog: (botId: string, botName: string, message: string, type: 'info' | 'trade' | 'error') => void;
  selectedPair: string;
  setSelectedPair: (pair: string) => void;
}

export default function ManualOrderForm({
  livePrices,
  priceDirections,
  addBotLog,
  selectedPair,
  setSelectedPair
}: ManualOrderFormProps) {
  const { tradingMode, balance, setBalance, setActivePositions, botLearnings } = useAppState();

  const [orderType, setOrderType] = useState<'BUY' | 'SELL'>('BUY');
  const [orderAmount, setOrderAmount] = useState<number>(250);
  const [leverage, setLeverage] = useState<number>(5);
  const [stopLoss, setStopLoss] = useState<string>('');
  const [takeProfit, setTakeProfit] = useState<string>('');
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const isSubmittingOrderRef = useRef(false);

  const currentPrice = resolveLivePrice(selectedPair, livePrices) || getRealMarketBasePrice(selectedPair);
  const priceDir = priceDirections[selectedPair] || 'flat';

  const safeLearnings = Array.isArray(botLearnings) ? botLearnings : [];
  const aiWarning = React.useMemo(() => {
    const lossMatch = safeLearnings.find(l => l.pair === selectedPair && (l.lossAmount ?? 0) > 0);
    return lossMatch?.learningEffect || null;
  }, [safeLearnings, selectedPair]);

  const handleApplyDefaultRR = () => {
    if (!currentPrice || currentPrice <= 0) return;
    const isForex = selectedPair.startsWith('FX:');
    const slPct = isForex ? 0.005 : 0.015;
    const tpPct = slPct * 2.2;
    const slPrice = orderType === 'BUY' ? currentPrice * (1 - slPct) : currentPrice * (1 + slPct);
    const tpPrice = orderType === 'BUY' ? currentPrice * (1 + tpPct) : currentPrice * (1 - tpPct);
    const decimals = currentPrice >= 100 ? 2 : 5;
    setStopLoss(slPrice.toFixed(decimals));
    setTakeProfit(tpPrice.toFixed(decimals));
  };

  const handleSubmitOrder = async (e: React.FormEvent) => {
    if (tradingMode === 'REAL') {
      e.preventDefault();
      alert('Mode RÉEL : l\'exécution des ordres sur Binance n\'est pas encore branchée. Aucun ordre simulé n\'est passé en réel. Utilisez le mode Démo.');
      return;
    }
    e.preventDefault();
    if (isSubmittingOrderRef.current) return;

    if (!currentPrice || currentPrice <= 0) {
      alert('Prix de marchÃ© rÃ©el indisponible pour cet actif. Attendez la synchronisation du flux.');
      return;
    }

    if (orderAmount <= 0 || orderAmount > balance) {
      alert(`Montant invalide. Solde disponible : $${balance.toFixed(2)}`);
      return;
    }

    const parsedSl = stopLoss.trim() ? parseFloat(stopLoss) : undefined;
    const parsedTp = takeProfit.trim() ? parseFloat(takeProfit) : undefined;

    if (parsedSl !== undefined) {
      if (isNaN(parsedSl) || parsedSl <= 0) {
        alert('Stop-Loss invalide.');
        return;
      }
      if (orderType === 'BUY' && parsedSl >= currentPrice) {
        alert('Pour un achat (LONG), le Stop-Loss doit Ãªtre infÃ©rieur au prix dâ€™entrÃ©e.');
        return;
      }
      if (orderType === 'SELL' && parsedSl <= currentPrice) {
        alert('Pour une vente (SHORT), le Stop-Loss doit Ãªtre supÃ©rieur au prix dâ€™entrÃ©e.');
        return;
      }
    }

    if (parsedTp !== undefined) {
      if (isNaN(parsedTp) || parsedTp <= 0) {
        alert('Take-Profit invalide.');
        return;
      }
      if (orderType === 'BUY' && parsedTp <= currentPrice) {
        alert('Pour un achat (LONG), le Take-Profit doit Ãªtre supÃ©rieur au prix dâ€™entrÃ©e.');
        return;
      }
      if (orderType === 'SELL' && parsedTp >= currentPrice) {
        alert('Pour une vente (SHORT), le Take-Profit doit Ãªtre infÃ©rieur au prix dâ€™entrÃ©e.');
        return;
      }
    }

    isSubmittingOrderRef.current = true;
    setIsSubmitting(true);

    try {
      const newPosition: Position = {
        id: `manual_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        pair: selectedPair,
        type: orderType,
        entryPrice: currentPrice,
        currentPrice,
        amount: orderAmount,
        leverage,
        sl: parsedSl,
        tp: parsedTp,
        pnl: 0,
        pnlPercent: 0,
        timestamp: Date.now(),
        mode: tradingMode
      };

      setBalance(prev => Math.max(0, prev - orderAmount));
      setActivePositions(prev => [newPosition, ...(prev || [])]);

      addBotLog(
        'manual',
        'Ordre Manuel',
        `${orderType} ${selectedPair} @ ${currentPrice.toFixed(currentPrice >= 100 ? 2 : 5)} ($${orderAmount.toFixed(2)}, ${leverage}x)`,
        'trade'
      );
    } finally {
      isSubmittingOrderRef.current = false;
      setIsSubmitting(false);
    }
  };

  return (
    <div className="space-y-4">
      <Card className="bg-[#150f21] border-white/15 rounded-2xl p-5 shadow-2xl space-y-5">
        <CardHeader className="p-0 pb-3 border-b border-white/10">
          <CardTitle className="text-base font-extrabold uppercase tracking-wider text-white font-headline flex items-center justify-between">
            <span className="flex items-center gap-2">
              <Zap className="h-4 w-4 text-[#c2ff0c]" />
              Passage d&apos;Ordre Manuel
            </span>
            <span className={cn(
              "text-sm font-mono font-black px-2.5 py-1 rounded-lg bg-black/50 border border-white/10",
              priceDir === 'up' ? 'text-emerald-400' : priceDir === 'down' ? 'text-rose-400' : 'text-white'
            )}>
              {currentPrice > 0 ? currentPrice.toFixed(currentPrice >= 100 ? 2 : 5) : '...'}
            </span>
          </CardTitle>
        </CardHeader>

        {aiWarning && (
          <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-200 text-xs flex items-start gap-2">
            <AlertTriangle className="h-4 w-4 text-amber-400 shrink-0 mt-0.5" />
            <span><strong>MÃ©moire IA :</strong> {aiWarning}</span>
          </div>
        )}

        <form onSubmit={handleSubmitOrder} className="space-y-4">
          <div className="grid grid-cols-2 gap-2">
            <Button
              type="button"
              onClick={() => setOrderType('BUY')}
              className={cn(
                "h-11 font-headline font-black uppercase text-xs rounded-xl border cursor-pointer",
                orderType === 'BUY'
                  ? "bg-emerald-500 text-black border-emerald-400 shadow-[0_0_15px_rgba(16,185,129,0.4)]"
                  : "bg-white/5 text-white/60 border-white/10 hover:text-white"
              )}
            >
              <TrendingUp className="h-4 w-4 mr-1.5" />
              Acheter (LONG)
            </Button>
            <Button
              type="button"
              onClick={() => setOrderType('SELL')}
              className={cn(
                "h-11 font-headline font-black uppercase text-xs rounded-xl border cursor-pointer",
                orderType === 'SELL'
                  ? "bg-rose-500 text-white border-rose-400 shadow-[0_0_15px_rgba(244,63,94,0.4)]"
                  : "bg-white/5 text-white/60 border-white/10 hover:text-white"
              )}
            >
              <TrendingDown className="h-4 w-4 mr-1.5" />
              Vendre (SHORT)
            </Button>
          </div>

          <div className="space-y-1.5">
            <label className="text-[11px] font-bold uppercase text-white/60 font-headline">Actif</label>
            <Select value={selectedPair} onValueChange={setSelectedPair}>
              <SelectTrigger className="h-11 bg-black/40 border-white/10 text-white rounded-xl">
                <SelectValue />
              </SelectTrigger>
              <SelectContent className="bg-[#140f1d] border-white/10 text-white">
                {currencyPairs.map((pair) => (
                  <SelectItem key={pair.value} value={pair.value}>
                    {pair.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label className="text-[11px] font-bold uppercase text-white/60 font-headline">Montant (USD)</label>
              <Input
                type="number"
                min="10"
                step="10"
                value={orderAmount}
                onChange={(e) => setOrderAmount(parseFloat(e.target.value) || 0)}
                className="h-11 bg-black/40 border-white/10 text-white font-mono rounded-xl"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-[11px] font-bold uppercase text-white/60 font-headline flex justify-between">
                <span>Levier</span>
                <span className="text-[#c2ff0c] font-mono">{leverage}x</span>
              </label>
              <div className="pt-3 px-1">
                <Slider
                  value={[leverage]}
                  onValueChange={(v) => setLeverage(v[0])}
                  min={1}
                  max={20}
                  step={1}
                />
              </div>
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold uppercase text-white/60 font-headline">Stop-Loss & Take-Profit</span>
              <button
                type="button"
                onClick={handleApplyDefaultRR}
                className="text-[10px] font-mono font-bold text-[#c2ff0c] hover:underline cursor-pointer"
              >
                Auto R:R 2.2
              </button>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Input
                type="number"
                step="any"
                placeholder="Stop Loss"
                value={stopLoss}
                onChange={(e) => setStopLoss(e.target.value)}
                className="h-10 bg-black/40 border-rose-500/30 text-white font-mono text-xs rounded-xl"
              />
              <Input
                type="number"
                step="any"
                placeholder="Take Profit"
                value={takeProfit}
                onChange={(e) => setTakeProfit(e.target.value)}
                className="h-10 bg-black/40 border-emerald-500/30 text-white font-mono text-xs rounded-xl"
              />
            </div>
          </div>

          <Button
            type="submit"
            disabled={isSubmitting || currentPrice <= 0}
            className={cn(
              "w-full h-12 font-headline font-black uppercase text-xs rounded-xl cursor-pointer",
              orderType === 'BUY'
                ? "bg-[#c2ff0c] hover:bg-[#b0ec00] text-black"
                : "bg-rose-500 hover:bg-rose-600 text-white"
            )}
          >
            {isSubmitting ? 'ExÃ©cution...' : `ExÃ©cuter ${orderType} ${selectedPair} (${tradingMode})`}
          </Button>
        </form>
      </Card>

      <PositionRiskCalculator currentPrice={currentPrice} />
    </div>
  );
}
