"use client";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { dispatchAlert } from '@/services/notificationService';
import { CheckCircle2, Eye, EyeOff, KeyRound, RefreshCw, XCircle } from 'lucide-react';
import React, { useEffect, useState } from 'react';

import { decryptSensitiveData, encryptSensitiveData } from '@/lib/cryptoStorage';
import { saveBinanceAgentConfig } from '@/services/binanceMcpService';

export interface CEXCredentials {
  exchange: 'binance' | 'bybit' | 'okx' | 'coinbase';
  apiKey: string;
  apiSecret: string;
  passphrase?: string;
  isTestnet: boolean;
  region?: 'GLOBAL' | 'US' | 'TESTNET';
  isConnected: boolean;
}

export default function CEXKeyManager() {
  const [exchangeKeys, setExchangeKeys] = useState<Record<string, CEXCredentials>>({
    binance: { exchange: 'binance', apiKey: '', apiSecret: '', isTestnet: false, region: 'GLOBAL', isConnected: false },
    bybit: { exchange: 'bybit', apiKey: '', apiSecret: '', isTestnet: false, isConnected: false },
    okx: { exchange: 'okx', apiKey: '', apiSecret: '', passphrase: '', isTestnet: false, isConnected: false },
    coinbase: { exchange: 'coinbase', apiKey: '', apiSecret: '', isTestnet: false, isConnected: false }
  });

  const [activeTab, setActiveTab] = useState<'binance' | 'bybit' | 'okx' | 'coinbase'>('binance');
  const [showSecret, setShowSecret] = useState<boolean>(false);
  const [isTesting, setIsTesting] = useState<boolean>(false);
  const [testResult, setTestResult] = useState<{ success: boolean; message: string } | null>(null);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const loadKeys = async () => {
        const saved = localStorage.getItem('algo_trade_cex_keys');
        if (saved) {
          try {
            const decrypted = await decryptSensitiveData(saved);
            setExchangeKeys(JSON.parse(decrypted));
          } catch (e) {}
        }
      };
      loadKeys();
    }
  }, []);

  const handleSaveKeys = async (e: React.FormEvent) => {
    e.preventDefault();
    if (typeof window !== 'undefined') {
      const encrypted = await encryptSensitiveData(JSON.stringify(exchangeKeys));
      localStorage.setItem('algo_trade_cex_keys', encrypted);
      if (exchangeKeys.binance) {
        const reg = exchangeKeys.binance.region || (exchangeKeys.binance.isTestnet ? 'TESTNET' : 'GLOBAL');
        saveBinanceAgentConfig({
          apiKey: exchangeKeys.binance.apiKey,
          apiSecret: exchangeKeys.binance.apiSecret,
          isTestnet: reg === 'TESTNET' || exchangeKeys.binance.isTestnet,
          region: reg,
        });
      }
      window.dispatchEvent(new Event('storage'));
    }
    setTestResult({ success: true, message: `Clés API pour ${activeTab.toUpperCase()} chiffrées (AES-GCM-256) et enregistrées avec succès !` });
    setTimeout(() => setTestResult(null), 3000);
  };

  const handleTestConnection = async () => {
    setIsTesting(true);
    setTestResult(null);

    const currentKey = exchangeKeys[activeTab];
    if (!currentKey.apiKey || !currentKey.apiSecret) {
      setIsTesting(false);
      setTestResult({ success: false, message: 'Veuillez saisir votre API Key et API Secret.' });
      return;
    }

    if (currentKey.apiKey.length < 16 || currentKey.apiSecret.length < 16) {
      setIsTesting(false);
      setTestResult({ success: false, message: 'Clé API ou Secret invalide. La longueur minimale d\'une clé API CEX est de 16 caractères.' });
      return;
    }

    try {
      if (activeTab === 'binance') {
        const region = currentKey.region || (currentKey.isTestnet ? 'TESTNET' : 'GLOBAL');
        const res = await fetch('/api/binance', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          cache: 'no-store',
          body: JSON.stringify({
            action: 'get_account',
            apiKey: currentKey.apiKey.trim(),
            apiSecret: currentKey.apiSecret.trim(),
            isTestnet: region === 'TESTNET' || currentKey.isTestnet,
            region,
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data?.success) {
          throw new Error(data?.error || `Authentification Binance refusée (HTTP ${res.status})`);
        }

        const updated = {
          ...exchangeKeys,
          binance: { ...currentKey, region, isTestnet: region === 'TESTNET', isConnected: true }
        };
        setExchangeKeys(updated);
        if (typeof window !== 'undefined') {
          const encrypted = await encryptSensitiveData(JSON.stringify(updated));
          localStorage.setItem('algo_trade_cex_keys', encrypted);
          saveBinanceAgentConfig({
            apiKey: currentKey.apiKey.trim(),
            apiSecret: currentKey.apiSecret.trim(),
            isTestnet: region === 'TESTNET',
            region,
          });
        }

        const freeUsdt = Number(data.account?.freeBalanceUsdt ?? 0).toFixed(2);
        const canTrade = data.account?.canTrade ? 'Trading autorisé' : 'Lecture seule';
        setIsTesting(false);
        setTestResult({
          success: true,
          message: `Clés BINANCE (${region}) authentifiées via HMAC-SHA256 ! ${canTrade} | Solde libre: $${freeUsdt} USDT.`
        });

        dispatchAlert(
          `Connexion Exchange BINANCE (${region})`,
          `Authentification HMAC-SHA256 confirmée (${canTrade}, solde libre $${freeUsdt} USDT).`,
          'TEST'
        );
        return;
      }

      // Pour Bybit / OKX / Coinbase : aucun endpoint d'exécution signée HMAC côté serveur n'est encore câblé.
      setIsTesting(false);
      setTestResult({
        success: false,
        message: `Authentification signée non encore implémentée pour ${activeTab.toUpperCase()} (seul BINANCE dispose d'une signature HMAC-SHA256 serveur et d'une exécution réelle active).`
      });
    } catch (err: any) {
      setIsTesting(false);
      setTestResult({ success: false, message: `Échec de vérification API ${activeTab.toUpperCase()} : ${err.message || 'Impossible de joindre le serveur API.'}` });
    }
  };

  const current = exchangeKeys[activeTab];

  return (
    <Card className="bg-[#14101a] border-white/10 rounded-2xl p-6 space-y-6">
      <div className="border-b border-white/5 pb-4 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
        <div>
          <h3 className="text-base font-bold font-headline text-cyan-400 flex items-center gap-2">
            <KeyRound className="h-5 w-5" />
            Gestionnaire De Clés API Exchanges Centralisés (CEX)
          </h3>
          <p className="text-xs text-white/40 mt-0.5 font-body">
            Connectez votre compte Binance (signature HMAC-SHA256 côté serveur) pour exécuter vos ordres et bots réels.
          </p>
        </div>

        <Badge className="bg-cyan-500/15 text-cyan-300 font-mono text-[10px] uppercase border-none">
          CHIFFREMENT LOCAL AES-256
        </Badge>
      </div>

      {/* Tabs */}
      <div className="flex gap-2 border-b border-white/5 pb-3">
        {(['binance', 'bybit', 'okx', 'coinbase'] as const).map(ex => (
          <button
            key={ex}
            type="button"
            onClick={() => { setActiveTab(ex); setTestResult(null); }}
            className={`px-4 py-2 rounded-xl text-xs font-headline font-bold uppercase transition-all flex items-center gap-2 ${
              activeTab === ex
                ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40'
                : 'bg-white/5 text-white/60 hover:bg-white/10'
            }`}
          >
            {ex}
            {exchangeKeys[ex].isConnected && (
              <span className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse" />
            )}
          </button>
        ))}
      </div>

      <div className="space-y-4 font-body">
        {activeTab === 'binance' && (
          <div className="space-y-1.5">
            <label className="text-[10px] font-bold uppercase text-white/50 font-headline">
              Région / Environnement Binance
            </label>
            <div className="grid grid-cols-3 gap-2">
              {(['GLOBAL', 'US', 'TESTNET'] as const).map((reg) => {
                const activeReg = current.region || (current.isTestnet ? 'TESTNET' : 'GLOBAL');
                return (
                  <button
                    key={reg}
                    type="button"
                    onClick={() => setExchangeKeys({
                      ...exchangeKeys,
                      binance: { ...current, region: reg, isTestnet: reg === 'TESTNET' }
                    })}
                    className={`h-9 rounded-xl text-[11px] font-headline font-bold uppercase border transition-all ${
                      activeReg === reg
                        ? 'bg-cyan-500/20 text-cyan-300 border-cyan-500/40'
                        : 'bg-white/5 text-white/50 border-white/10 hover:text-white'
                    }`}
                  >
                    {reg === 'GLOBAL' ? 'Binance Global' : reg === 'US' ? 'Binance.US' : 'Testnet'}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <div className="space-y-1.5">
          <label className="text-[10px] font-bold uppercase text-white/50 font-headline">
            Clé API ({activeTab.toUpperCase()} API Key)
          </label>
          <Input
            type="text"
            value={current.apiKey}
            onChange={(e) => setExchangeKeys({
              ...exchangeKeys,
              [activeTab]: { ...current, apiKey: e.target.value }
            })}
            placeholder={`Saisissez votre API Key ${activeTab.toUpperCase()}...`}
            className="h-11 bg-white/5 border-white/10 rounded-xl text-xs font-mono text-white"
          />
        </div>

        <div className="space-y-1.5">
          <label className="text-[10px] font-bold uppercase text-white/50 font-headline">
            Clé Secrète ({activeTab.toUpperCase()} API Secret)
          </label>
          <div className="relative">
            <Input
              type={showSecret ? "text" : "password"}
              value={current.apiSecret}
              onChange={(e) => setExchangeKeys({
                ...exchangeKeys,
                [activeTab]: { ...current, apiSecret: e.target.value }
              })}
              placeholder="••••••••••••••••••••••••••••••••"
              className="h-11 bg-white/5 border-white/10 rounded-xl text-xs font-mono text-white pr-10"
            />
            <button
              type="button"
              onClick={() => setShowSecret(!showSecret)}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-white/40 hover:text-white"
            >
              {showSecret ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </div>
        </div>

        {activeTab === 'okx' && (
          <div className="space-y-1.5">
            <label className="text-[10px] font-bold uppercase text-white/50 font-headline">
              Passphrase OKX API
            </label>
            <Input
              type="password"
              value={current.passphrase || ''}
              onChange={(e) => setExchangeKeys({
                ...exchangeKeys,
                okx: { ...current, passphrase: e.target.value }
              })}
              placeholder="Passphrase OKX..."
              className="h-11 bg-white/5 border-white/10 rounded-xl text-xs font-mono text-white"
            />
          </div>
        )}

        {testResult && (
          <div className={`p-3 rounded-xl border text-xs font-headline font-bold flex items-center gap-2 ${
            testResult.success
              ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-400'
              : 'bg-rose-500/15 border-rose-500/30 text-rose-400'
          }`}>
            {testResult.success ? <CheckCircle2 className="h-4 w-4" /> : <XCircle className="h-4 w-4" />}
            {testResult.message}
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
            {isTesting ? 'Authentification...' : 'Tester Connexion API'}
          </Button>

          <Button
            type="button"
            onClick={handleSaveKeys}
            className="w-full sm:w-auto h-10 px-6 bg-cyan-400 text-black font-extrabold font-headline rounded-xl text-xs uppercase"
          >
            Enregistrer Les Clés {activeTab.toUpperCase()}
          </Button>
        </div>
      </div>
    </Card>
  );
}
