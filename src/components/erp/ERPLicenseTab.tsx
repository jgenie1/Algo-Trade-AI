"use client";

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { auth, ensureFirebaseAuth } from '@/lib/firebase';
import { Check, CheckCircle2, Copy, Cpu, Server, ShieldCheck } from 'lucide-react';
import { useEffect, useState } from 'react';

interface ERPLicenseTabProps {
  selectedOrgName?: string;
  tradingMode: 'DEMO' | 'REAL';
}

export default function ERPLicenseTab({
  selectedOrgName = 'Workspace AlgoTrade AI',
  tradingMode,
}: ERPLicenseTabProps) {
  const [copied, setCopied] = useState(false);
  const [uid, setUid] = useState<string>('');
  const [health, setHealth] = useState<{
    status: string;
    latencyMs: number;
    services?: { binance: boolean; yahoo: boolean; coinmarketcapConfigured: boolean; mt5Configured: boolean };
  } | null>(null);

  useEffect(() => {
    ensureFirebaseAuth().then((u) => {
      if (u?.uid) setUid(u.uid);
      else if (auth.currentUser?.uid) setUid(auth.currentUser.uid);
    });
    fetch('/api/health', { cache: 'no-store' })
      .then((r) => r.json())
      .then((d) => setHealth(d))
      .catch(() => setHealth(null));
  }, []);

  const handleCopyUid = () => {
    if (!uid) return;
    navigator.clipboard.writeText(uid);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="space-y-6">
      <Card className="bg-[#120b1c] border-white/10 rounded-3xl p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/10 pb-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-5 w-5 text-[#c2ff0c]" />
              <h3 className="text-lg font-extrabold text-white font-headline">
                Session Authentifiée &amp; État Infrastructure ({selectedOrgName})
              </h3>
            </div>
            <p className="text-xs text-slate-400">
              Identifiant Firebase Auth réel (exigé par <code className="text-purple-300">firestore.rules</code>) et télémétrie en direct de <code className="text-purple-300">/api/health</code>.
            </p>
          </div>
          <Badge className={tradingMode === 'REAL' ? 'bg-red-500/20 text-red-300 border-red-500/30' : 'bg-[#c2ff0c]/20 text-[#c2ff0c] border-[#c2ff0c]/30'}>
            MODE {tradingMode}
          </Badge>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="p-4 rounded-2xl bg-white/5 border border-white/10 space-y-2">
            <div className="text-[11px] font-bold uppercase text-slate-400 flex items-center gap-1.5">
              <Cpu className="h-3.5 w-3.5 text-purple-400" />
              UID Firebase Auth actif
            </div>
            <div className="flex items-center gap-2">
              <code className="text-xs font-mono text-white bg-black/40 px-3 py-2 rounded-xl border border-white/10 flex-1 truncate">
                {uid || 'Initialisation Firebase Auth...'}
              </code>
              <Button size="sm" variant="outline" onClick={handleCopyUid} disabled={!uid} className="border-white/15">
                {copied ? <Check className="h-4 w-4 text-emerald-400" /> : <Copy className="h-4 w-4" />}
              </Button>
            </div>
          </div>

          <div className="p-4 rounded-2xl bg-white/5 border border-white/10 space-y-2">
            <div className="text-[11px] font-bold uppercase text-slate-400 flex items-center gap-1.5">
              <Server className="h-3.5 w-3.5 text-cyan-400" />
              Statut Temps Réel (/api/health)
            </div>
            {health ? (
              <div className="flex flex-wrap gap-2 text-[11px] font-bold">
                <span className="px-2.5 py-1 rounded-lg bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 inline-flex items-center gap-1">
                  <CheckCircle2 className="h-3 w-3" /> {health.status.toUpperCase()} ({health.latencyMs}ms)
                </span>
                <span className={`px-2.5 py-1 rounded-lg border ${health.services?.binance ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30' : 'bg-amber-500/15 text-amber-300 border-amber-500/30'}`}>
                  Binance: {health.services?.binance ? 'OK' : 'OFF'}
                </span>
                <span className={`px-2.5 py-1 rounded-lg border ${health.services?.yahoo ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30' : 'bg-amber-500/15 text-amber-300 border-amber-500/30'}`}>
                  Yahoo: {health.services?.yahoo ? 'OK' : 'OFF'}
                </span>
                <span className={`px-2.5 py-1 rounded-lg border ${health.services?.mt5Configured ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30' : 'bg-slate-500/15 text-slate-300 border-slate-500/30'}`}>
                  MT5 Bridge: {health.services?.mt5Configured ? 'LIVE' : 'DEMO'}
                </span>
              </div>
            ) : (
              <p className="text-xs text-slate-400">Chargement de l&apos;état serveur...</p>
            )}
          </div>
        </div>
      </Card>
    </div>
  );
}
