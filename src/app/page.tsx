"use client";

import LandingNavbar from '@/components/layout/LandingNavbar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { fetchLiveMarketData } from '@/services/yahooFinanceService';
import {
  Activity,
  ArrowRight,
  BarChart3,
  Bot,
  Brain,
  LineChart,
  Settings,
  ShieldCheck,
  Zap
} from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';

const LIVE_TICKERS = [
  { symbol: 'BTC', label: 'BTC / USD', type: 'Crypto' },
  { symbol: 'ETH', label: 'ETH / USD', type: 'Crypto' },
  { symbol: 'GOLD', label: 'XAU / USD (Or)', type: 'Métal' },
  { symbol: 'FX:EURUSD', label: 'EUR / USD', type: 'Forex' },
  { symbol: 'FX:USDJPY', label: 'USD / JPY', type: 'Forex' },
  { symbol: 'FX:GBPUSD', label: 'GBP / USD', type: 'Forex' },
];

export default function HomePage() {
  const [prices, setPrices] = useState<Record<string, { price: number; changePct: number }>>({});

  useEffect(() => {
    let active = true;
    const load = async () => {
      const results = await Promise.allSettled(
        LIVE_TICKERS.map(async (t) => {
          const candles = await fetchLiveMarketData(t.symbol, '15');
          if (!candles || candles.length < 2) return null;
          const last = candles[candles.length - 1].close;
          const prev = candles[0].open || last;
          const changePct = prev > 0 ? ((last - prev) / prev) * 100 : 0;
          return { symbol: t.symbol, price: last, changePct };
        })
      );
      if (!active) return;
      const next: Record<string, { price: number; changePct: number }> = {};
      for (const r of results) {
        if (r.status === 'fulfilled' && r.value) {
          next[r.value.symbol] = { price: r.value.price, changePct: r.value.changePct };
        }
      }
      setPrices(next);
    };
    load();
    const id = setInterval(load, 20000);
    return () => {
      active = false;
      clearInterval(id);
    };
  }, []);

  const features = [
    {
      icon: Zap,
      title: 'Terminal Quant & TradingView',
      desc: 'Graphiques TradingView temps réel, ordres manuels et exécution automatisée sur flux Binance & Yahoo Finance.',
      href: '/terminal',
      cta: 'Ouvrir le Terminal',
    },
    {
      icon: LineChart,
      title: 'Analyse IA & Backtest Réel',
      desc: 'Analyse technique multi-indicateurs Gemini et backtests réalistes (spreads, slippage, EMA 20/50/200, Break-Even 1.2R).',
      href: '/analysis',
      cta: 'Lancer une Analyse',
    },
    {
      icon: Brain,
      title: 'Apprentissage en Boucle Fermée',
      desc: 'Chaque gain et chaque perte alimente la mémoire IA des bots pour bloquer les setups perdants et renforcer les setups rentables.',
      href: '/analytics',
      cta: 'Voir les Performances',
    },
    {
      icon: Settings,
      title: 'Connecteurs MT5 & Binance',
      desc: 'Pont MetaTrader 5 typé, clés API Binance sécurisées localement et alertes temps réel sans données simulées.',
      href: '/settings',
      cta: 'Configurer les Brokers',
    },
  ];

  return (
    <div className="min-h-screen bg-[#08050e] text-white flex flex-col">
      <LandingNavbar />

      <main className="flex-1 max-w-6xl mx-auto w-full px-4 sm:px-6 lg:px-8 py-12 space-y-12">
        <section className="text-center space-y-6 max-w-3xl mx-auto">
          <Badge className="bg-[#c2ff0c]/15 text-[#c2ff0c] border border-[#c2ff0c]/30 px-3 py-1 text-xs font-mono uppercase">
            100% Marché Réel • Zéro Mock Data
          </Badge>

          <h1 className="text-4xl sm:text-5xl lg:text-6xl font-black tracking-tight font-headline leading-tight">
            Terminal de Trading <span className="text-[#c2ff0c]">Quantitatif Pur</span>
          </h1>

          <p className="text-sm sm:text-base text-slate-300 font-body leading-relaxed">
            Exécutez vos stratégies institutionnelles EMA 20/50/200, ATR et R:R ≥ 2.0 sur Forex, Crypto et Or avec graphiques TradingView temps réel, backtesting réaliste et routage MT5 / Binance.
          </p>

          <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
            <Link href="/terminal">
              <Button className="h-12 px-7 bg-[#c2ff0c] hover:bg-[#b0ec00] text-black font-headline font-black text-sm uppercase rounded-2xl shadow-[0_0_25px_rgba(194,255,12,0.35)] flex items-center gap-2 cursor-pointer">
                <Zap className="h-4 w-4 fill-black" />
                Ouvrir le Terminal
                <ArrowRight className="h-4 w-4" />
              </Button>
            </Link>
            <Link href="/analysis">
              <Button variant="outline" className="h-12 px-6 bg-white/5 hover:bg-white/10 text-white border-white/15 font-headline font-bold text-sm rounded-2xl cursor-pointer">
                Analyse IA & Backtest
              </Button>
            </Link>
          </div>
        </section>

        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-headline font-bold uppercase tracking-wider text-white/50 flex items-center gap-2">
              <Activity className="h-4 w-4 text-[#c2ff0c]" />
              Flux de Marché en Direct (Binance & Yahoo)
            </h2>
            <span className="text-[11px] font-mono text-white/40 flex items-center gap-1.5">
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
              Fail-Closed Strict
            </span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            {LIVE_TICKERS.map((t) => {
              const live = prices[t.symbol];
              const formattedPrice = live
                ? (live.price < 10 ? live.price.toFixed(4) : live.price.toLocaleString('fr-FR', { maximumFractionDigits: 2 }))
                : '...';
              const isPos = (live?.changePct ?? 0) >= 0;
              return (
                <Link key={t.symbol} href="/terminal" className="block">
                  <Card className="bg-[#120d1d] border-white/10 hover:border-[#c2ff0c]/40 rounded-2xl p-3.5 transition-all space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-headline font-bold text-white">{t.label}</span>
                      <span className="text-[9px] font-mono text-white/40 uppercase">{t.type}</span>
                    </div>
                    <div className="text-base font-mono font-black text-white tabular-nums">
                      {formattedPrice}
                    </div>
                    <div className={`text-[10px] font-mono font-bold ${live ? (isPos ? 'text-emerald-400' : 'text-rose-400') : 'text-white/30'}`}>
                      {live ? `${isPos ? '+' : ''}${live.changePct.toFixed(2)}%` : 'Synchro...'}
                    </div>
                  </Card>
                </Link>
              );
            })}
          </div>
        </section>

        <section className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {features.map((f) => {
            const Icon = f.icon;
            return (
              <Card key={f.href} className="bg-[#120d1d] border-white/10 rounded-2xl p-6 flex flex-col justify-between gap-4 hover:border-[#c2ff0c]/30 transition-all">
                <div className="space-y-2.5">
                  <div className="size-10 rounded-xl bg-[#c2ff0c]/15 text-[#c2ff0c] flex items-center justify-center">
                    <Icon className="h-5 w-5" />
                  </div>
                  <h3 className="text-lg font-headline font-bold text-white">{f.title}</h3>
                  <p className="text-xs text-slate-400 font-body leading-relaxed">{f.desc}</p>
                </div>
                <Link href={f.href} className="inline-flex items-center gap-1.5 text-xs font-headline font-bold text-[#c2ff0c] hover:underline">
                  {f.cta}
                  <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              </Card>
            );
          })}
        </section>

        <section className="grid grid-cols-1 sm:grid-cols-3 gap-4 border-t border-white/10 pt-8 text-center">
          <div className="p-4 rounded-2xl bg-white/[0.02] border border-white/5 space-y-1">
            <Bot className="h-5 w-5 text-[#c2ff0c] mx-auto" />
            <p className="text-xs font-headline font-bold text-white">9 Stratégies Quant</p>
            <p className="text-[11px] text-white/40">EMA 20/50/200, ADX, ATR & Filtres anti-sur-extension</p>
          </div>
          <div className="p-4 rounded-2xl bg-white/[0.02] border border-white/5 space-y-1">
            <BarChart3 className="h-5 w-5 text-emerald-400 mx-auto" />
            <p className="text-xs font-headline font-bold text-white">Risk Management Strict</p>
            <p className="text-[11px] text-white/40">R:R ≥ 2.0, sizing adaptatif ATR & Break-Even 1.2R</p>
          </div>
          <div className="p-4 rounded-2xl bg-white/[0.02] border border-white/5 space-y-1">
            <ShieldCheck className="h-5 w-5 text-cyan-400 mx-auto" />
            <p className="text-xs font-headline font-bold text-white">Architecture Épurée</p>
            <p className="text-[11px] text-white/40">Zéro mock, zéro bloat Web3, latence minimale</p>
          </div>
        </section>
      </main>
    </div>
  );
}
