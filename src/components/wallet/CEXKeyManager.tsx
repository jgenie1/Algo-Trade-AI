"use client";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { decryptSensitiveData, encryptSensitiveData } from '@/lib/cryptoStorage';
import { saveBinanceAgentConfig } from '@/services/binanceMcpService';
import { dispatchAlert } from '@/services/notificationService';
import { CheckCircle2, Eye, EyeOff, KeyRound, RefreshCw, XCircle } from 'lucide-react';
import React, { useEffect, useState } from 'react';

export interface BinanceCredentials {
  apiKey: string;
  apiSecret: string;
  isTestnet: boolean;
  region: 'GLOBAL' | 'US' | 'TESTNET';
  isConnected: boolean;
}

export default function CEXKeyManager() {
  const [creds, setCreds] = useState<BinanceCredentials>({
    apiKey: '',
    apiSecret: '',
    isTestnet: false,
    region: 'GLOBAL',
    isConnected: false,
  });

  const [showSecret, setShowSecret] = useState(false);
  const [isTesting, setIsTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ success: boolean; message: string } | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const loadKeys = async () => {
      const saved = localStorage.getItem('algo_trade_cex_keys');
      if (!saved) return;
      try {
        const decrypted = await decryptSensitiveData(saved);
        const parsed = JSON.parse(decrypted);
        const b = parsed?.binance;
        if (b) {
          const region: 'GLOBAL' | 'US' | 'TESTNET' = b.region || (b.isTestnet ? 'TESTNET' : 'GLOBAL');
          setCreds({
            apiKey: b.apiKey || '',
            apiSecret: b.apiSecret || '',
            isTestnet: region === 'TESTNET' || Boolean(b.isTestnet),
            region,
            isConnected: Boolean(b.isConnected),
          });
        }
      } catch {}
    };
    loadKeys();
  }, []);

  const persistCreds = async (next: BinanceCredentials) => {
    if (typeof window === 'undefined') return;
    const encrypted = await encryptSensitiveData(JSON.stringify({ binance: { exchange: 'binance', ...next } }));
    localStorage.setItem('algo_trade_cex_keys', encrypted);
    saveBinanceAgentConfig({
      apiKey: next.apiKey.trim(),
      apiSecret: next.apiSecret.trim(),
      isTestnet: next.region === 'TESTNET',
      region: next.region,
    });
    window.dispatchEvent(new Event('storage'));
  };

  const handleSaveKeys = async (e: React.FormEvent) => {
    e.preventDefault();
    await persistCreds(creds);
    setTestResult({ success: true, message: 'Clés API Binance chiffrées (AES-GCM-256) et enregistrées.' });
    setTimeout(() => setTestResult(null), 3500);
  };

  const handleTestConnection = async () => {
    setIsTesting(true);
    setTestResult(null);

    if (!creds.apiKey.trim() || !creds.apiSecret.trim()) {
      setIsTesting(false);
      setTestResult({ success: false, message: 'Veuillez saisir votre API Key et API Secret Binance.' });
      return;
    }

    if (creds.apiKey.trim().length < 16 || creds.apiSecret.trim().length < 16) {
      setIsTesting(false);
      setTestResult({ success: false, message: 'Clé API ou Secret invalide (minimum 16 caractères).' });
      return;
    }

    try {
      const res = await fetch('/api/binance', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        cache: 'no-store',
        body: JSON.stringify({
          action: 'get_account',
          apiKey: creds.apiKey.trim(),
          apiSecret: creds.apiSecret.trim(),
          isTestnet: creds.region === 'TESTNET',
          region: creds.region,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) {
        throw new Error(data?.error || `Authentification Binance refusée (HTTP ${res.status})`);
      }

      const updated: BinanceCredentials = { ...creds, isConnected: true };
      setCreds(updated);
      await persistCreds(updated);

      const freeUsdt = Number(data.account?.freeBalanceUsdt ?? 0).toFixed(2);
      const canTrade = data.account?.canTrade ? 'Trading autorisé' : 'Lecture seule';
      setTestResult({
        success: true,
        message: `BINANCE (${creds.region}) authentifié via HMAC-SHA256 ! ${canTrade} | Solde libre: $${freeUsdt} USDT.`,
      });

      dispatchAlert(
        `Connexion Binance (${creds.region})`,
        `Authentification HMAC-SHA256 confirmée (${canTrade}, solde libre $${freeUsdt} USDT).`,
        'TEST'
      );
    } catch (err: any) {
      setTestResult({ success: false, message: `Échec Binance : ${err?.message || 'Serveur injoignable.'}` });
    } finally {
      setIsTesting(false);
    }
  };

  return (
    <Card className="bg-[#14101a] border-white/10 rounded-2xl p-6 space-y-5">
      <div className="border-b border-white/5 pb-4 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
        <div>
          <h3 className="text-base font-bold font-headline text-cyan-400 flex items-center gap-2">
            <KeyRound className="h-5 w-5" />
            Connexion API Binance Spot
            {creds.isConnected && <span className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse" />}
          </h3>
          <p className="text-xs text-white/40 mt-0.5 font-body">
            Authentification et signature HMAC-SHA256 effectuées côté serveur (le secret n&apos;est jamais stocké en clair).
          </p>
        </div>

        <Badge className="bg-cyan-500/15 text-cyan-300 font-mono text-[10px] uppercase border-none">
          AES-GCM-256
        </Badge>
      </div>

      <form onSubmit={handleSaveKeys} className="space-y-4 font-body">
        <div className="space-y-1.5">
          <label className="text-[10px] font-bold uppercase text-white/50 font-headline">
            Région / Environnement Binance
          </label>
          <div className="grid grid-cols-3 gap-2">
            {(['GLOBAL', 'US', 'TESTNET'] as const).map((reg) => (
              <button
                key={reg}
                type="button"
                onClick={() => setCreds((prev) => ({ ...prev, region: reg, isTestnet: reg === 'TESTNET' }))}
                className={`h-9 rounded-xl text-[11px] font-headline font-bold uppercase border transition-all ${
                  creds.region === reg
                    ? 'bg-cyan-500/20 text-cyan-300 border-cyan-500/40'
                    : 'bg-white/5 text-white/50 border-white/10 hover:text-white'
                }`}
              >
                {reg === 'GLOBAL' ? 'Binance Global' : reg === 'US' ? 'Binance.US' : 'Testnet'}
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-1.5">
          <label className="text-[10px] font-bold uppercase text-white/50 font-headline">API Key Binance</label>
          <Input
            type="text"
            value={creds.apiKey}
            onChange={(e) => setCreds((prev) => ({ ...prev, apiKey: e.target.value, isConnected: false }))}
            placeholder="Saisissez votre API Key Binance..."
            className="h-11 bg-white/5 border-white/10 rounded-xl text-xs font-mono text-white"
          />
        </div>

        <div className="space-y-1.5">
          <label className="text-[10px] font-bold uppercase text-white/50 font-headline">API Secret Binance</label>
          <div className="relative">
            <Input
              type={showSecret ? 'text' : 'password'}
              value={creds.apiSecret}
              onChange={(e) => setCreds((prev) => ({ ...prev, apiSecret: e.target.value, isConnected: false }))}
              placeholder="••••••••••••••••••••••••••••••••"
              className="h-11 bg-white/5 border-white/10 rounded-xl text-xs font-mono text-white pr-10"
            />
            <button
              type="button"
              onClick={() => setShowSecret((v) => !v)}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-white/40 hover:text-white"
            >
              {showSecret ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </div>
        </div>

        {testResult && (
          <div
            className={`p-3 rounded-xl border text-xs font-headline font-bold flex items-center gap-2 ${
              testResult.success
                ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-400'
                : 'bg-rose-500/15 border-rose-500/30 text-rose-400'
            }`}
          >
            {testResult.success ? <CheckCircle2 className="h-4 w-4 shrink-0" /> : <XCircle className="h-4 w-4 shrink-0" />}
            <span>{testResult.message}</span>
          </div>
        )}

        <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-2">
          <Button
            type="button"
            onClick={handleTestConnection}
            disabled={isTesting}
            variant="outline"
            className="w-full sm:w-auto h-10 px-5 bg-white/5 hover:bg-white/10 text-cyan-300 border-cyan-500/30 rounded-xl text-xs font-bold font-headline flex items-center gap-2"
          >
            <RefreshCw className={`h-4 w-4 ${isTesting ? 'animate-spin' : ''}`} />
            {isTesting ? 'Authentification...' : 'Tester & Authentifier'}
          </Button>

          <Button
            type="submit"
            className="w-full sm:w-auto h-10 px-6 bg-cyan-400 text-black font-extrabold font-headline rounded-xl text-xs uppercase"
          >
            Enregistrer Binance
          </Button>
        </div>
      </form>
    </Card>
  );
}
