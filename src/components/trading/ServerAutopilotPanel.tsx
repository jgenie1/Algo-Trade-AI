"use client";

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { cn } from '@/lib/utils';
import type { LearningTelemetrySummary } from '@/services/aiClosedLoopLearningService';
import type { MarketIntelligenceSnapshot } from '@/services/marketIntelligenceService';
import type { ServerAutopilotState, ServerVenueReadiness } from '@/services/serverAutopilotEngine';
import {
  Activity,
  AlertTriangle,
  BrainCircuit,
  CalendarClock,
  ExternalLink,
  Newspaper,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  TrendingDown,
  TrendingUp,
  X,
} from 'lucide-react';
import React, { useCallback, useEffect, useState } from 'react';

interface AutopilotApiResponse {
  success: boolean;
  state: ServerAutopilotState;
  venues: ServerVenueReadiness;
  learningSummary: LearningTelemetrySummary;
  error?: string;
}

export default function ServerAutopilotPanel({ compact = false }: { compact?: boolean }) {
  const [data, setData] = useState<AutopilotApiResponse | null>(null);
  const [intel, setIntel] = useState<MarketIntelligenceSnapshot | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const loadAll = useCallback(async () => {
    try {
      const [apRes, intelRes] = await Promise.all([
        fetch('/api/autopilot', { cache: 'no-store' }),
        fetch('/api/market-intelligence', { cache: 'no-store' }),
      ]);
      if (apRes.ok) {
        const apJson = (await apRes.json()) as AutopilotApiResponse;
        if (apJson?.success) setData(apJson);
      }
      if (intelRes.ok) {
        const intelJson = await intelRes.json();
        if (intelJson?.success && intelJson.snapshot) setIntel(intelJson.snapshot);
      }
    } catch {
      // Keep previous snapshot silently
    }
  }, []);

  useEffect(() => {
    loadAll();
    const id = setInterval(loadAll, 20_000);
    return () => clearInterval(id);
  }, [loadAll]);

  const sendAction = async (payload: Record<string, unknown>, label: string) => {
    setBusyAction(label);
    setFeedback(null);
    try {
      const res = await fetch('/api/autopilot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        cache: 'no-store',
        body: JSON.stringify(payload),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.success) {
        setFeedback({ type: 'err', text: json?.error || `Échec action (${label})` });
      } else {
        setData({
          success: true,
          state: json.state,
          venues: json.venues,
          learningSummary: json.learningSummary,
        });
        setFeedback({ type: 'ok', text: `Action « ${label} » effectuée.` });
      }
    } catch (err: any) {
      setFeedback({ type: 'err', text: err?.message || 'Erreur réseau vers /api/autopilot' });
    } finally {
      setBusyAction(null);
      setTimeout(() => setFeedback(null), 5000);
    }
  };

  if (!data) {
    return null;
  }

  const { state, venues, learningSummary } = data;
  const fg = intel?.fearGreed;
  const now = Date.now();
  const hasActiveBlackout = (intel?.upcomingHighImpactEvents || []).some(
    (ev) => Math.abs(ev.timestamp - now) <= 30 * 60 * 1000
  );
  const nextEvents = (intel?.upcomingHighImpactEvents || []).slice(0, 3);
  const topHeadlines = (intel?.headlines || []).slice(0, 5);

  if (compact) {
    return (
      <div className="rounded-2xl bg-[#120a1c]/95 border border-white/10 px-4 py-3 flex flex-wrap items-center justify-between gap-3 shadow-lg">
        <div className="flex items-center gap-3 min-w-0 flex-wrap">
          <div className="flex items-center gap-2">
            <span
              className={cn(
                'h-2.5 w-2.5 rounded-full shrink-0',
                state.enabled ? 'bg-[#c2ff0c] animate-pulse' : 'bg-amber-400'
              )}
            />
            <span className="text-[11px] font-black uppercase tracking-wider text-white font-headline">
              Moteur 24/7 Serveur
            </span>
            <Badge
              className={cn(
                'text-[10px] font-mono border',
                state.mode === 'REAL'
                  ? 'bg-purple-500/20 text-purple-200 border-purple-400/40'
                  : 'bg-amber-500/15 text-amber-300 border-amber-500/30'
              )}
            >
              {state.mode}
            </Badge>
            <span className="text-[10px] text-slate-400 font-mono">
              {state.stats.cyclesCompleted} cycles • {state.positions.length}/{state.maxConcurrentPositions} pos. • PnL{' '}
              <strong className={state.stats.totalPnlUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                {state.stats.totalPnlUsd >= 0 ? '+' : ''}${state.stats.totalPnlUsd.toFixed(2)}
              </strong>
            </span>
          </div>

          {fg && (
            <span
              className={cn(
                'text-[10px] font-bold px-2 py-0.5 rounded-full border font-mono',
                fg.value <= 25
                  ? 'bg-rose-500/15 text-rose-300 border-rose-500/30'
                  : fg.value >= 75
                    ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                    : 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30'
              )}
            >
              Fear &amp; Greed: {fg.value} ({fg.classification})
            </span>
          )}

          {hasActiveBlackout && (
            <span className="text-[10px] font-black px-2 py-0.5 rounded-full bg-rose-600/25 text-rose-300 border border-rose-500/40 flex items-center gap-1 animate-pulse">
              <AlertTriangle className="h-3 w-3" />
              BLACKOUT ÉCO ACTIF
            </span>
          )}
        </div>

        <div className="flex items-center gap-2 text-[10px] font-mono">
          <span className="text-slate-400">
            News live: <strong className="text-white">{intel?.headlines.length || 0}</strong>
          </span>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => sendAction({ action: 'scan_now' }, 'Scan')}
            disabled={busyAction !== null}
            className="h-7 px-2.5 text-[10px] bg-white/5 hover:bg-white/10 text-[#c2ff0c] border border-[#c2ff0c]/30 rounded-lg"
          >
            <RefreshCw className={cn('h-3 w-3 mr-1', busyAction === 'Scan' && 'animate-spin')} />
            Scanner
          </Button>
        </div>
      </div>
    );
  }

  return (
    <Card className="bg-[#120a1c]/95 border border-white/15 rounded-2xl p-5 space-y-5 shadow-2xl">
      {/* Header & Controls */}
      <div className="flex flex-col lg:flex-row justify-between items-start lg:items-center gap-4 border-b border-white/10 pb-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2.5 flex-wrap">
            <Activity className="h-5 w-5 text-[#c2ff0c]" />
            <h2 className="text-lg font-black uppercase tracking-wide text-white font-headline">
              Moteur Autonome 24/7 (Serveur)
            </h2>
            <Badge
              className={cn(
                'text-[10px] font-black uppercase border',
                state.enabled
                  ? 'bg-[#c2ff0c]/15 text-[#c2ff0c] border-[#c2ff0c]/40'
                  : 'bg-amber-500/15 text-amber-300 border-amber-500/40'
              )}
            >
              {state.enabled ? 'ACTIF 24/7' : 'EN PAUSE'}
            </Badge>
            <Badge
              className={cn(
                'text-[10px] font-mono border',
                venues.mt5Live ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30' : 'bg-white/5 text-slate-400 border-white/10'
              )}
            >
              MT5: {venues.mt5Live ? 'LIVE' : 'OFF'}
            </Badge>
            <Badge
              className={cn(
                'text-[10px] font-mono border',
                venues.binanceServerConfigured
                  ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                  : 'bg-white/5 text-slate-400 border-white/10'
              )}
            >
              Binance Env: {venues.binanceServerConfigured ? venues.binanceRegion : 'OFF'}
            </Badge>
          </div>
          <p className="text-xs text-slate-400 font-body">
            Scanne Binance/Yahoo en multi-timeframes (15m + H1), consulte ForexFactory, Fear &amp; Greed et les RSS sectoriels, puis applique breakeven (+1R), trailing ATR (+1.5R) et cooldown adaptatif (90m).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Button
            size="sm"
            onClick={() => sendAction({ action: 'toggle', enabled: !state.enabled }, state.enabled ? 'Pause' : 'Démarrer')}
            disabled={busyAction !== null}
            className={cn(
              'h-9 px-3.5 text-xs font-extrabold rounded-xl border-none',
              state.enabled ? 'bg-amber-500/20 text-amber-300 hover:bg-amber-500/30' : 'bg-[#c2ff0c] text-black hover:bg-[#b0e80a]'
            )}
          >
            {state.enabled ? <Pause className="h-3.5 w-3.5 mr-1.5" /> : <Play className="h-3.5 w-3.5 mr-1.5" />}
            {state.enabled ? 'Mettre en pause' : 'Activer 24/7'}
          </Button>

          <Button
            size="sm"
            variant="outline"
            onClick={() =>
              sendAction(
                { action: 'configure', mode: state.mode === 'DEMO' ? 'REAL' : 'DEMO' },
                state.mode === 'DEMO' ? 'Mode RÉEL' : 'Mode DÉMO'
              )
            }
            disabled={busyAction !== null}
            className={cn(
              'h-9 px-3 text-xs font-bold rounded-xl border',
              state.mode === 'REAL'
                ? 'bg-purple-600/25 border-purple-400/50 text-purple-200'
                : 'bg-white/5 border-white/15 text-slate-200 hover:bg-white/10'
            )}
          >
            {state.mode === 'DEMO' ? 'Passer en RÉEL' : 'Retour DÉMO'}
          </Button>

          <Button
            size="sm"
            variant="outline"
            onClick={() => sendAction({ action: 'scan_now' }, 'Scan')}
            disabled={busyAction !== null}
            className="h-9 px-3 text-xs font-bold rounded-xl bg-white/5 border-white/15 text-[#c2ff0c] hover:bg-white/10"
          >
            <RefreshCw className={cn('h-3.5 w-3.5 mr-1.5', busyAction === 'Scan' && 'animate-spin')} />
            Scanner maintenant
          </Button>

          {state.mode === 'DEMO' && (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => sendAction({ action: 'reset_demo' }, 'Reset DÉMO')}
              disabled={busyAction !== null}
              className="h-9 px-2.5 text-xs text-slate-400 hover:text-white rounded-xl"
              title="Réinitialiser le capital Démo 24/7 à $10,000 (conserve l’apprentissage IA)"
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </Button>
          )}
        </div>
      </div>

      {feedback && (
        <div
          className={cn(
            'p-2.5 rounded-xl text-xs font-bold border',
            feedback.type === 'ok'
              ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
              : 'bg-rose-500/15 border-rose-500/30 text-rose-300'
          )}
        >
          {feedback.text}
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
        <div className="rounded-xl bg-black/30 border border-white/10 p-3">
          <div className="text-[10px] uppercase text-slate-400 font-bold">Solde Démo 24/7</div>
          <div className="text-base font-black text-white font-mono">${state.demoBalance.toFixed(2)}</div>
        </div>
        <div className="rounded-xl bg-black/30 border border-white/10 p-3">
          <div className="text-[10px] uppercase text-slate-400 font-bold">PnL Total</div>
          <div className={cn('text-base font-black font-mono', state.stats.totalPnlUsd >= 0 ? 'text-emerald-400' : 'text-rose-400')}>
            {state.stats.totalPnlUsd >= 0 ? '+' : ''}${state.stats.totalPnlUsd.toFixed(2)}
          </div>
        </div>
        <div className="rounded-xl bg-black/30 border border-white/10 p-3">
          <div className="text-[10px] uppercase text-slate-400 font-bold">PnL Jour (UTC)</div>
          <div className={cn('text-base font-black font-mono', state.stats.dailyPnlUsd >= 0 ? 'text-emerald-400' : 'text-rose-400')}>
            {state.stats.dailyPnlUsd >= 0 ? '+' : ''}${state.stats.dailyPnlUsd.toFixed(2)}
          </div>
        </div>
        <div className="rounded-xl bg-black/30 border border-white/10 p-3">
          <div className="text-[10px] uppercase text-slate-400 font-bold">Win Rate</div>
          <div className="text-base font-black text-white font-mono">{state.stats.winRatePct.toFixed(1)}%</div>
        </div>
        <div className="rounded-xl bg-black/30 border border-white/10 p-3">
          <div className="text-[10px] uppercase text-slate-400 font-bold">Trades Clôturés</div>
          <div className="text-base font-black text-white font-mono">
            {state.stats.totalTrades} <span className="text-[10px] text-slate-400">({state.stats.wins}W/{state.stats.losses}L)</span>
          </div>
        </div>
        <div className="rounded-xl bg-black/30 border border-white/10 p-3">
          <div className="text-[10px] uppercase text-slate-400 font-bold flex items-center gap-1">
            <BrainCircuit className="h-3 w-3 text-purple-300" /> Cycles IA
          </div>
          <div className="text-base font-black text-purple-200 font-mono">
            {state.stats.cyclesCompleted}{' '}
            <span className="text-[10px] text-slate-400">({learningSummary.totalTradesRecorded} év.)</span>
          </div>
        </div>
      </div>

      {/* Sector Intelligence Ribbon */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-5 rounded-xl bg-black/30 border border-white/10 p-3.5 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-extrabold uppercase text-cyan-300 font-headline flex items-center gap-1.5">
              <CalendarClock className="h-4 w-4" />
              Calendrier Éco &amp; Sentiment
            </span>
            {fg && (
              <Badge
                className={cn(
                  'text-[10px] font-mono border',
                  fg.value <= 25
                    ? 'bg-rose-500/15 text-rose-300 border-rose-500/30'
                    : fg.value >= 75
                      ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                      : 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30'
                )}
              >
                F&amp;G: {fg.value} • {fg.classification}
              </Badge>
            )}
          </div>

          {hasActiveBlackout && (
            <div className="p-2 rounded-lg bg-rose-600/20 border border-rose-500/40 text-[11px] font-bold text-rose-200 flex items-center gap-1.5">
              <AlertTriangle className="h-4 w-4 text-rose-400 shrink-0" />
              Blackout macro actif (±30m autour d’une annonce High-Impact) — entrées suspendues.
            </div>
          )}

          {nextEvents.length > 0 ? (
            <div className="space-y-1.5">
              {nextEvents.map((ev, idx) => {
                const isLiveWindow = Math.abs(ev.timestamp - now) <= 30 * 60 * 1000;
                return (
                  <div
                    key={`${ev.country}-${ev.title}-${idx}`}
                    className={cn(
                      'flex items-center justify-between gap-2 text-[11px] rounded-lg px-2.5 py-1.5 border',
                      isLiveWindow ? 'bg-rose-500/15 border-rose-500/30 text-rose-200' : 'bg-white/[0.03] border-white/5 text-slate-300'
                    )}
                  >
                    <div className="min-w-0 truncate">
                      <span className="font-mono font-bold text-amber-300 mr-1.5">{ev.country}</span>
                      <span>{ev.title}</span>
                    </div>
                    <span className="text-[10px] font-mono text-slate-400 shrink-0">
                      {new Date(ev.timestamp).toLocaleString('fr-FR', { weekday: 'short', hour: '2-digit', minute: '2-digit' })}
                    </span>
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="text-[11px] text-slate-400 flex items-center gap-1.5">
              <ShieldCheck className="h-4 w-4 text-emerald-400" />
              Aucune annonce High-Impact imminente sur ForexFactory.
            </p>
          )}
        </div>

        <div className="lg:col-span-7 rounded-xl bg-black/30 border border-white/10 p-3.5 space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-extrabold uppercase text-amber-300 font-headline flex items-center gap-1.5">
              <Newspaper className="h-4 w-4" />
              Flux Actualités Sectorielles (Live)
            </span>
            <span className="text-[10px] text-slate-400 font-mono">Yahoo • Cointelegraph • Decrypt • FXStreet</span>
          </div>

          {topHeadlines.length > 0 ? (
            <div className="space-y-1.5 max-h-40 overflow-y-auto pr-1">
              {topHeadlines.map((h, i) => (
                <a
                  key={`${h.source}-${i}`}
                  href={h.link || '#'}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-start justify-between gap-2 text-[11px] rounded-lg px-2.5 py-1.5 bg-white/[0.03] hover:bg-white/[0.07] border border-white/5 transition-colors"
                >
                  <div className="min-w-0 flex-1">
                    <div className="text-slate-200 truncate font-medium">{h.title}</div>
                    <div className="text-[9px] text-slate-400 font-mono mt-0.5 flex items-center gap-1.5">
                      <span>{h.source}</span>
                      {h.tags.slice(0, 3).map((t) => (
                        <span key={t} className="px-1 rounded bg-white/10 text-slate-300">
                          {t}
                        </span>
                      ))}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <span
                      className={cn(
                        'text-[9px] font-black px-1.5 py-0.5 rounded font-mono flex items-center gap-0.5',
                        h.sentiment === 'BULLISH'
                          ? 'bg-emerald-500/20 text-emerald-300'
                          : h.sentiment === 'BEARISH'
                            ? 'bg-rose-500/20 text-rose-300'
                            : 'bg-white/10 text-slate-300'
                      )}
                    >
                      {h.sentiment === 'BULLISH' && <TrendingUp className="h-2.5 w-2.5" />}
                      {h.sentiment === 'BEARISH' && <TrendingDown className="h-2.5 w-2.5" />}
                      {h.sentiment}
                    </span>
                    <ExternalLink className="h-3 w-3 text-slate-500" />
                  </div>
                </a>
              ))}
            </div>
          ) : (
            <p className="text-[11px] text-slate-400">Collecte des flux sectoriels en cours...</p>
          )}
        </div>
      </div>

      {/* Open Server Positions + Recent Logs */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-6 rounded-xl bg-black/30 border border-white/10 p-3.5 space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-extrabold uppercase text-white font-headline">
              Positions 24/7 Ouvertes ({state.positions.length}/{state.maxConcurrentPositions})
            </span>
            <span className="text-[10px] text-slate-400 font-mono">
              Watchlist: {state.watchlist.join(', ')}
            </span>
          </div>

          {state.positions.length === 0 ? (
            <p className="text-xs text-slate-400 py-3">
              Aucune position ouverte — le moteur attend un signal multi-timeframes validé par l’actualité.
            </p>
          ) : (
            <div className="space-y-2">
              {state.positions.map((pos) => (
                <div
                  key={pos.id}
                  className="p-2.5 rounded-lg bg-white/[0.03] border border-white/10 flex items-center justify-between gap-2 text-xs"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span
                        className={cn(
                          'text-[10px] font-black px-1.5 py-0.5 rounded',
                          pos.side === 'BUY' ? 'bg-emerald-500/20 text-emerald-300' : 'bg-rose-500/20 text-rose-300'
                        )}
                      >
                        {pos.side}
                      </span>
                      <span className="font-bold text-white font-mono">{pos.pair}</span>
                      <span className="text-[9px] text-slate-400 font-mono">[{pos.venue}]</span>
                      {pos.trailingActive && (
                        <span className="text-[9px] px-1 rounded bg-cyan-500/20 text-cyan-300 font-bold">TRAIL</span>
                      )}
                      {!pos.trailingActive && pos.breakevenMoved && (
                        <span className="text-[9px] px-1 rounded bg-amber-500/20 text-amber-300 font-bold">BE</span>
                      )}
                    </div>
                    <div className="text-[10px] text-slate-400 font-mono">
                      Entrée {pos.entryPrice.toFixed(pos.entryPrice > 10 ? 2 : 5)} • SL {pos.stopLoss.toFixed(pos.entryPrice > 10 ? 2 : 5)} • TP{' '}
                      {pos.takeProfit.toFixed(pos.entryPrice > 10 ? 2 : 5)}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <div className={cn('text-right font-mono font-bold text-xs', pos.unrealizedPnlUsd >= 0 ? 'text-emerald-400' : 'text-rose-400')}>
                      <div>{pos.unrealizedPnlUsd >= 0 ? '+' : ''}${pos.unrealizedPnlUsd.toFixed(2)}</div>
                      <div className="text-[9px]">{pos.unrealizedPnlPct >= 0 ? '+' : ''}{pos.unrealizedPnlPct.toFixed(1)}%</div>
                    </div>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => sendAction({ action: 'close_position', positionId: pos.id }, `Clôture ${pos.pair}`)}
                      disabled={busyAction !== null}
                      className="h-7 w-7 p-0 text-slate-400 hover:text-rose-400 hover:bg-rose-500/15"
                      title="Clôturer la position"
                    >
                      <X className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="lg:col-span-6 rounded-xl bg-black/30 border border-white/10 p-3.5 space-y-2.5">
          <span className="text-xs font-extrabold uppercase text-purple-200 font-headline block">
            Journal Décisions IA &amp; Apprentissage (24/7)
          </span>
          {state.logs.length === 0 ? (
            <p className="text-xs text-slate-400 py-3">Premier cycle serveur en attente de démarrage...</p>
          ) : (
            <div className="space-y-1 max-h-40 overflow-y-auto pr-1 font-mono text-[10px]">
              {state.logs.slice(0, 15).map((lg) => (
                <div
                  key={lg.id}
                  className={cn(
                    'rounded px-2 py-1 border border-white/5',
                    lg.level === 'trade'
                      ? 'bg-emerald-500/10 text-emerald-200'
                      : lg.level === 'error'
                        ? 'bg-rose-500/10 text-rose-200'
                        : lg.level === 'warn'
                          ? 'bg-amber-500/10 text-amber-200'
                          : 'bg-white/[0.02] text-slate-300'
                  )}
                >
                  <span className="text-slate-500 mr-1.5">
                    {new Date(lg.timestamp).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                  </span>
                  {lg.message}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </Card>
  );
}
