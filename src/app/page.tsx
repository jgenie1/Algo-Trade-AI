"use client";

import LandingNavbar from '@/components/layout/LandingNavbar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import {
  Activity,
  ArrowRight,
  BarChart3,
  BrainCircuit,
  LineChart,
  Newspaper,
  Settings,
  ShieldCheck,
  Zap,
} from 'lucide-react';
import Link from 'next/link';

const QUICK_MODULES = [
  {
    href: '/terminal?tab=bots',
    title: 'Moteur Autonome 24/7',
    desc: 'Tourne en continu côté serveur même onglet fermé : multi-timeframes 15m + H1, breakeven (+1R), trailing stop ATR (+1.5R) et cooldown adaptatif.',
    icon: Activity,
    accent: 'text-[#c2ff0c]',
  },
  {
    href: '/terminal?tab=manual',
    title: 'Terminal Manuel & Live',
    desc: 'Graphique TradingView en direct, exécution Binance Spot, MT5 Bridge ou Solana (Pump.fun / Jupiter) avec contrôle des passerelles actives.',
    icon: Zap,
    accent: 'text-amber-300',
  },
  {
    href: '/analysis',
    title: 'Analyse IA & Backtest',
    desc: 'Analyse technique multi-indicateurs assistée par IA et validation sur historiques de marché réels (zéro donnée synthétique).',
    icon: LineChart,
    accent: 'text-cyan-300',
  },
  {
    href: '/analytics',
    title: 'Statistiques & PnL Réel',
    desc: 'Suivi clair du Win Rate, du Profit Factor, du drawdown et de l’apprentissage accumulé sur vos gains et pertes.',
    icon: BarChart3,
    accent: 'text-emerald-300',
  },
  {
    href: '/terminal?tab=bots',
    title: 'Veille Sectorielle Live',
    desc: 'Calendrier ForexFactory (blackout ±30 min autour des annonces High-Impact), Fear & Greed et flux Yahoo, Cointelegraph, Decrypt et FXStreet.',
    icon: Newspaper,
    accent: 'text-purple-300',
  },
  {
    href: '/settings',
    title: 'Passerelles & Alertes',
    desc: 'Configurez Binance (Global / US / Testnet), le pont MT5, votre coffre BEP-20 personnel et vos notifications Telegram / Discord.',
    icon: Settings,
    accent: 'text-slate-200',
  },
];

export default function HomePage() {
  return (
    <div className="min-h-screen bg-[#07040d] text-white flex flex-col">
      <LandingNavbar />

      <main className="flex-1 max-w-6xl mx-auto w-full px-4 sm:px-6 lg:px-8 py-14 sm:py-20 space-y-14">
        {/* Hero */}
        <section className="text-center space-y-6 max-w-3xl mx-auto">
          <div className="flex items-center justify-center gap-2 flex-wrap">
            <Badge className="bg-[#c2ff0c]/15 text-[#c2ff0c] border border-[#c2ff0c]/30 text-[11px] font-bold uppercase px-3 py-1">
              Moteur 24/7 Actif • Zéro Mock Data
            </Badge>
            <Badge className="bg-white/5 text-slate-300 border border-white/15 text-[11px] font-mono px-3 py-1">
              Binance • MT5 • Solana
            </Badge>
          </div>

          <h1 className="text-4xl sm:text-5xl lg:text-6xl font-black tracking-tight font-headline leading-tight">
            Trading Algorithmique <span className="text-[#c2ff0c]">Simple, Réel</span> &amp; Autonome 24/7
          </h1>

          <p className="text-sm sm:text-base text-slate-300 leading-relaxed max-w-2xl mx-auto font-body">
            Une interface épurée centrée sur l’exécution : données de marché en direct, actualités et calendrier économique intégrés, gestion active du risque et apprentissage en boucle fermée.
          </p>

          <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-2">
            <Link href="/terminal?tab=bots" className="w-full sm:w-auto">
              <Button className="w-full sm:w-auto h-12 px-7 bg-[#c2ff0c] hover:bg-[#b0ec00] text-black font-headline font-black text-sm uppercase rounded-2xl shadow-[0_0_25px_rgba(194,255,12,0.35)]">
                Ouvrir le Terminal 24/7
                <ArrowRight className="h-4 w-4 ml-2" />
              </Button>
            </Link>
            <Link href="/analytics" className="w-full sm:w-auto">
              <Button
                variant="outline"
                className="w-full sm:w-auto h-12 px-6 bg-white/5 hover:bg-white/10 text-white border-white/15 font-headline font-bold text-sm rounded-2xl"
              >
                Voir Stats &amp; PnL
              </Button>
            </Link>
          </div>
        </section>

        {/* Focused Modules Grid */}
        <section className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {QUICK_MODULES.map((m) => {
            const Icon = m.icon;
            return (
              <Link key={m.title} href={m.href} className="group">
                <Card className="h-full bg-[#120c1c]/90 border-white/10 group-hover:border-[#c2ff0c]/40 rounded-2xl p-5 space-y-3 transition-all">
                  <div className="flex items-center justify-between">
                    <div className="h-10 w-10 rounded-xl bg-white/5 border border-white/10 flex items-center justify-center">
                      <Icon className={`h-5 w-5 ${m.accent}`} />
                    </div>
                    <ArrowRight className="h-4 w-4 text-slate-500 group-hover:text-[#c2ff0c] transition-colors" />
                  </div>
                  <h2 className="text-base font-extrabold font-headline text-white">{m.title}</h2>
                  <p className="text-xs text-slate-400 leading-relaxed font-body">{m.desc}</p>
                </Card>
              </Link>
            );
          })}
        </section>

        {/* Safety Notice */}
        <section className="rounded-2xl bg-white/[0.03] border border-white/10 p-5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <ShieldCheck className="h-5 w-5 text-emerald-400 shrink-0 mt-0.5" />
            <div className="text-xs text-slate-300 leading-relaxed">
              <strong className="text-white">Protection fail-closed active :</strong> le mode RÉEL refuse tout ordre tant que vos clés Binance, votre pont MT5 ou votre wallet Solana ne sont pas vérifiés. Aucune performance future n’est garantie.
            </div>
          </div>
          <div className="flex items-center gap-2 text-[11px] font-mono text-purple-300 shrink-0">
            <BrainCircuit className="h-4 w-4" />
            Apprentissage actif
          </div>
        </section>
      </main>
    </div>
  );
}
