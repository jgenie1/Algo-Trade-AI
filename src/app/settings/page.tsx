"use client";

import SettingsNotificationsCard from '@/components/layout/SettingsNotificationsCard';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import CEXKeyManager from '@/components/wallet/CEXKeyManager';
import { useAppState } from '@/context/AppContext';
import { fetchLiveUsdHtgRate, getUsdHtgRate } from '@/lib/utils';
import {
  DEFAULT_NOTIFICATION_SETTINGS,
  dispatchAlert,
  getNotificationSettings,
  NotificationSettings,
  saveNotificationSettings
} from '@/services/notificationService';
import { Globe, RotateCcw, Settings } from 'lucide-react';
import React, { useEffect, useState } from 'react';

export default function SettingsPage() {
  const { resetDemoData } = useAppState();

  const [usdHtgRate, setUsdHtgRate] = useState<number>(132);
  const [isSyncingRate, setIsSyncingRate] = useState<boolean>(false);
  const [notifSettings, setNotifSettings] = useState<NotificationSettings>(DEFAULT_NOTIFICATION_SETTINGS);
  const [isTestingNotif, setIsTestingNotif] = useState<boolean>(false);
  const [isSaved, setIsSaved] = useState<boolean>(false);

  useEffect(() => {
    setUsdHtgRate(getUsdHtgRate());
    setNotifSettings(getNotificationSettings());
  }, []);

  const handleSyncLiveRate = async () => {
    setIsSyncingRate(true);
    const liveRate = await fetchLiveUsdHtgRate();
    setUsdHtgRate(liveRate);
    setIsSyncingRate(false);
  };

  const handleSaveAllSettings = (e: React.FormEvent) => {
    e.preventDefault();
    if (typeof window !== 'undefined') {
      localStorage.setItem('settings_usd_htg_rate', usdHtgRate.toString());
      saveNotificationSettings(notifSettings);
    }
    setIsSaved(true);
    setTimeout(() => setIsSaved(false), 2500);
  };

  const handleTestNotification = async () => {
    setIsTestingNotif(true);
    saveNotificationSettings(notifSettings);
    await dispatchAlert("Alerte Test", "Système opérationnel !", "TEST");
    setIsTestingNotif(false);
  };

  const handleResetDemo = () => {
    if (confirm("Réinitialiser le solde virtuel à 10,000 $ et nettoyer les positions/bots de démonstration ?")) {
      resetDemoData();
    }
  };

  return (
    <div className="space-y-8 max-w-5xl mx-auto p-4 md:p-6 text-white" suppressHydrationWarning>
      <div className="border-b border-white/5 pb-5 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <h1 className="text-3xl font-extrabold tracking-tight font-headline flex items-center gap-2.5">
            <Settings className="h-8 w-8 text-[#c2ff0c]" />
            Paramètres & Connecteurs Broker
          </h1>
          <p className="text-sm text-white/40 mt-1 font-body">
            Configurez vos clés CEX (Binance), alertes en temps réel et taux de conversion.
          </p>
        </div>

        <Button
          onClick={handleResetDemo}
          variant="outline"
          className="h-10 px-4 bg-white/5 text-amber-400 border border-amber-500/20 rounded-xl text-xs font-bold font-headline"
        >
          <RotateCcw className="h-4 w-4 mr-2" />
          Réinitialiser Démo (10k $)
        </Button>
      </div>

      <CEXKeyManager />

      <form onSubmit={handleSaveAllSettings} className="space-y-6">
        <SettingsNotificationsCard
          notifSettings={notifSettings}
          setNotifSettings={setNotifSettings}
          handleTestNotification={handleTestNotification}
          isTestingNotif={isTestingNotif}
        />

        <Card className="bg-[#14101a] border-white/10 rounded-2xl p-6 space-y-5">
          <h3 className="text-base font-bold font-headline text-cyan-400 flex items-center gap-2">
            <Globe className="h-5 w-5" /> Taux de Change USD / HTG (Gourdes)
          </h3>
          <div className="flex items-center gap-3">
            <Input
              type="number"
              value={usdHtgRate}
              onChange={(e) => setUsdHtgRate(parseFloat(e.target.value) || 132)}
              className="h-11 bg-white/5 border-white/10 text-white font-mono text-sm"
            />
            <Button
              type="button"
              onClick={handleSyncLiveRate}
              disabled={isSyncingRate}
              className="h-11 bg-white/10 text-white font-headline text-xs font-bold"
            >
              {isSyncingRate ? 'Synchro...' : 'Actualiser Live'}
            </Button>
          </div>
        </Card>

        <Button
          type="submit"
          className="w-full h-12 bg-[#c2ff0c] hover:bg-[#c2ff0c]/90 text-black font-extrabold font-headline rounded-xl text-sm cursor-pointer"
        >
          {isSaved ? 'Enregistré avec succès !' : 'Sauvegarder les Paramètres'}
        </Button>
      </form>
    </div>
  );
}
