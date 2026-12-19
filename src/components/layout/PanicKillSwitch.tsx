"use client";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from "@/components/ui/dialog";
import { useAppState } from '@/context/AppContext';
import { getRealMarketBasePrice,isRealOnChainPosition } from '@/lib/utils';
import { getBinanceAgentConfig } from '@/services/binanceMcpService';
import { dispatchAlert } from '@/services/notificationService';
import { closeRealMt5Position } from '@/services/realExecutionRouter';
import { AlertOctagon,CheckCircle2,RefreshCw,ShieldAlert } from 'lucide-react';
import { useState } from 'react';

export default function PanicKillSwitch() {
  const { 
    tradingMode,
    setBalance,
    activePositions, 
    setActivePositions, 
    setClosedPositions, 
    bots, 
    setBots 
  } = useAppState();

  const [isOpen, setIsOpen] = useState(false);
  const [isExecuting, setIsExecuting] = useState(false);
  const [isDone, setIsDone] = useState(false);
  const [resultSummary, setResultSummary] = useState<string>('');

  const safePositions = Array.isArray(activePositions) ? activePositions : [];
  const modePositions = safePositions.filter(pos => (isRealOnChainPosition(pos) ? 'REAL' : 'DEMO') === tradingMode);
  const safeBots = Array.isArray(bots) ? bots : [];
  const modeRunningBots = safeBots.filter(b => b.status === 'RUNNING' && (!b.mode || b.mode === tradingMode));

  const handleExecuteKillSwitch = async () => {
    setIsExecuting(true);
    setResultSummary('');

    // 1. Déclencher la fermeture sécurisée via le moteur de trading (liquidation on-chain réelle + apprentissage IA)
    const eventDetail = { mode: tradingMode, handled: false };
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('trigger_panic_kill_switch', { detail: eventDetail }));
    }

    let summaryMsg = '';

    // Fallback de clôture locale uniquement pour le mode DEMO lorsque useTradingEngine n'est pas monté sur la page actuelle
    if (tradingMode === 'DEMO' && !eventDetail.handled) {
      const now = Date.now();
      let totalReturnedCapital = 0;
      const demoPositionsToClose = safePositions.filter(pos => !isRealOnChainPosition(pos)).map(pos => {
        const margin = typeof pos.amount === 'number' && !isNaN(pos.amount) ? pos.amount : 0;
        const entry = typeof pos.entryPrice === 'number' && !isNaN(pos.entryPrice) && pos.entryPrice > 0 ? pos.entryPrice : getRealMarketBasePrice(pos.pair);
        const current = pos.currentPrice || entry;
        const priceDiff = current - entry;
        const pctDiff = entry > 0 ? (priceDiff / entry) : 0;
        const lev = typeof pos.leverage === 'number' && !isNaN(pos.leverage) ? pos.leverage : 1;
        const isLong = pos.type === 'BUY' || (pos.type as string) === 'LONG';
        const pnlVal = pctDiff * margin * lev * (isLong ? 1 : -1);
        const returnedForPos = Math.max(0, margin + pnlVal);
        totalReturnedCapital += returnedForPos;
        return {
          ...pos,
          closedAt: now,
          closeTimestamp: now,
          status: 'CLOSED' as const,
          profit: pnlVal,
          pnl: pnlVal,
          mode: 'DEMO' as const
        };
      });

      if (totalReturnedCapital > 0) {
        setBalance(prev => Math.max(0, prev + totalReturnedCapital));
      }
      if (demoPositionsToClose.length > 0) {
        setClosedPositions(prev => [...demoPositionsToClose, ...prev]);
      }
      setActivePositions(prev => (Array.isArray(prev) ? prev : []).filter(pos => isRealOnChainPosition(pos)));
      summaryMsg = `${demoPositionsToClose.length} position(s) DÉMO fermée(s) et ${modeRunningBots.length} bot(s) mis en pause.`;
    } else if (tradingMode === 'REAL') {
      let mt5Closed = 0;
      let binanceStopped = false;
      const closedIds = new Set<string>();

      if (!eventDetail.handled) {
        const realOpen = safePositions.filter(pos => isRealOnChainPosition(pos));
        for (const pos of realOpen) {
          if (pos.mt5Ticket) {
            const res = await closeRealMt5Position(pos.mt5Ticket);
            if (res.success) {
              mt5Closed++;
              closedIds.add(pos.id);
            }
          }
        }
        if (closedIds.size > 0) {
          const now = Date.now();
          const justClosed = realOpen.filter(p => closedIds.has(p.id)).map(p => ({
            ...p,
            closedAt: now,
            closeTimestamp: now,
            status: 'CLOSED' as const,
            profit: typeof p.pnl === 'number' && !isNaN(p.pnl) ? p.pnl : 0,
            pnl: typeof p.pnl === 'number' && !isNaN(p.pnl) ? p.pnl : 0,
            mode: 'REAL' as const,
          }));
          setClosedPositions(prev => [...justClosed, ...prev]);
          setActivePositions(prev => (Array.isArray(prev) ? prev : []).filter(p => !closedIds.has(p.id)));
        }
      }

      // Annuler tous les ordres ouverts Binance Spot si des clés API sont configurées
      const binCfg = getBinanceAgentConfig();
      if (binCfg.apiKey && binCfg.apiSecret) {
        try {
          const res = await fetch('/api/binance', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              action: 'emergency_stop',
              apiKey: binCfg.apiKey.trim(),
              apiSecret: binCfg.apiSecret.trim(),
              isTestnet: Boolean(binCfg.isTestnet),
              region: binCfg.region || (binCfg.isTestnet ? 'TESTNET' : 'GLOBAL'),
            }),
          });
          const data = await res.json().catch(() => ({}));
          binanceStopped = Boolean(res.ok && data?.success);
        } catch {}
      }

      if (typeof window !== 'undefined') {
        window.dispatchEvent(new Event('web3_wallet_updated'));
      }

      const remainingOnChain = !eventDetail.handled
        ? safePositions.filter(pos => isRealOnChainPosition(pos) && !closedIds.has(pos.id)).length
        : 0;
      const parts: string[] = [`${modeRunningBots.length} bot(s) mis en pause`];
      if (eventDetail.handled) parts.push('demande de liquidation transmise au terminal actif');
      if (mt5Closed > 0) parts.push(`${mt5Closed} position(s) MT5 clôturée(s)`);
      if (binanceStopped) parts.push('ordres ouverts Binance annulés');
      if (remainingOnChain > 0) parts.push(`${remainingOnChain} position(s) on-chain restante(s) nécessitent une signature wallet sur /terminal`);
      summaryMsg = parts.join(' • ') + '.';
    } else {
      summaryMsg = `Demande de clôture transmise au terminal actif et ${modeRunningBots.length} bot(s) mis en pause.`;
    }

    // 2. Mettre en pause tous les bots actifs du mode courant
    const stoppedBots = safeBots.map(b => {
      if (!b.mode || b.mode === tradingMode) {
        return {
          ...b,
          status: 'PAUSED' as const
        };
      }
      return b;
    });
    setBots(stoppedBots);
    setResultSummary(summaryMsg);

    // 3. Envoyer une alerte d'urgence Telegram & Discord
    await dispatchAlert(
      "🚨 ARRÊT D'URGENCE EXÉCUTÉ (PANIC KILL SWITCH)",
      `Mode ${tradingMode} : ${summaryMsg}`,
      'STOP_LOSS'
    );

    setIsExecuting(false);
    setIsDone(true);

    setTimeout(() => {
      setIsDone(false);
      setIsOpen(false);
    }, 3500);
  };

  return (
    <>
      <Button
        onClick={() => setIsOpen(true)}
        className="h-10 px-3 bg-gradient-to-r from-rose-950/60 to-red-950/60 hover:from-rose-900/80 hover:to-red-900/80 border border-rose-500/40 text-rose-300 font-headline font-bold text-xs rounded-xl shadow-md flex items-center gap-2 transition-all hover:shadow-[0_0_15px_rgba(244,63,94,0.35)] shrink-0"
      >
        <AlertOctagon className="h-4 w-4 text-rose-400 animate-pulse" />
        <span className="hidden md:inline font-headline uppercase tracking-wide">Arrêt d&apos;Urgence</span>
      </Button>

      <Dialog open={isOpen} onOpenChange={setIsOpen}>
        <DialogContent className="bg-[#140b12] border-rose-500/30 text-white rounded-3xl p-6 max-w-md shadow-2xl space-y-4">
          <DialogHeader className="border-b border-rose-500/15 pb-3">
            <DialogTitle className="text-xl font-headline font-extrabold text-rose-400 flex items-center gap-2">
              <ShieldAlert className="h-6 w-6" />
              Arrêt d&apos;Urgence Général (Kill Switch)
            </DialogTitle>
            <DialogDescription className="text-xs text-white/50 font-body mt-1">
              Cette action clôturera <strong>immédiatement 100% de vos positions actives</strong> et suspendra l&apos;exécution de <strong>tous vos bots de trading</strong>.
            </DialogDescription>
          </DialogHeader>

          {isDone ? (
            <div className="py-6 text-center space-y-3 font-body">
              <div className="h-14 w-14 rounded-full bg-emerald-500/20 text-emerald-400 flex items-center justify-center mx-auto border border-emerald-500/30">
                <CheckCircle2 className="h-8 w-8" />
              </div>
              <h3 className="text-lg font-extrabold text-white font-headline">Arrêt d&apos;Urgence Exécuté</h3>
              <p className="text-xs text-white/70">
                {resultSummary || "Les bots ont été mis en pause et la demande de clôture a été traitée."}
              </p>
            </div>
          ) : (
            <div className="space-y-4 font-body py-2">
              <div className="p-3.5 bg-rose-500/10 border border-rose-500/20 rounded-2xl text-xs text-rose-300 space-y-1">
                <p className="font-bold">⚠️ Récapitulatif de l&apos;action d&apos;urgence :</p>
                <ul className="list-disc pl-4 space-y-1 text-[11px] text-white/70">
                  <li>Fermeture instantanée de {modePositions.length} position(s) ouverte(s) ({tradingMode}).</li>
                  <li>Mise en pause de {modeRunningBots.length} bot(s) en cours d&apos;exécution.</li>
                  <li>Envoi d&apos;une alerte prioritaire sur votre Telegram / Discord.</li>
                </ul>
              </div>

              <DialogFooter className="flex gap-2 pt-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setIsOpen(false)}
                  disabled={isExecuting}
                  className="flex-1 h-11 bg-white/5 hover:bg-white/10 border-white/10 rounded-2xl text-xs font-bold font-headline"
                >
                  Annuler
                </Button>
                <Button
                  type="button"
                  onClick={handleExecuteKillSwitch}
                  disabled={isExecuting}
                  className="flex-1 h-11 bg-rose-600 hover:bg-rose-500 text-white font-extrabold font-headline rounded-2xl text-xs uppercase shadow-[0_0_15px_rgba(244,63,94,0.4)] border-none"
                >
                  {isExecuting ? (
                    <span className="flex items-center gap-2">
                      <RefreshCw className="h-4 w-4 animate-spin" />
                      Fermeture...
                    </span>
                  ) : "Exécuter l'Arrêt d'Urgence"}
                </Button>
              </DialogFooter>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
