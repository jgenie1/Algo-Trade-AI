"use client";

import PortfolioStatsHeader from '@/components/layout/PortfolioStatsHeader';
import ActivePositionsTable from '@/components/trading/ActivePositionsTable';
import ManualOrderForm from '@/components/trading/ManualOrderForm';
import MarketRadarAndChart from '@/components/trading/MarketRadarAndChart';
import PositionDetailsModal from '@/components/trading/PositionDetailsModal';
import TradingBotsManager from '@/components/trading/TradingBotsManager';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useAppState } from '@/context/AppContext';
import { useTradingEngine } from '@/hooks/useTradingEngine';
import { Bot, Zap } from 'lucide-react';
import { useEffect, useState } from 'react';

export default function TradingTerminalPage() {
  const [activeTab, setActiveTab] = useState<'manual' | 'bots'>('bots');
  const [isClient, setIsClient] = useState(false);

  useEffect(() => {
    setIsClient(true);
    if (typeof window !== 'undefined') {
      const urlParams = new URLSearchParams(window.location.search);
      const tabParam = urlParams.get('tab');
      if (tabParam === 'manual' || tabParam === 'bots') {
        setActiveTab(tabParam);
      }
    }
  }, []);

  const {
    isMounted,
    tradingMode,
    balance,
    equity,
    activePositions,
    livePrices,
    priceDirections,
    selectedPosition,
    setSelectedPosition,
    bots,
    botLogs,
    selectedPair,
    setSelectedPair,
    addBotLog,
    handleToggleBot,
    handleDeleteBot,
    handleClosePosition,
    handleCloseAllPositions,
    resetDemoData
  } = useTradingEngine();

  const { setTradingMode } = useAppState();

  const handleResetDemo = () => {
    const confirmMsg =
      "Êtes-vous sûr de vouloir tout réinitialiser en Mode Démo " +
      "(remise du solde à 10 000 $, suppression des bots et positions démo) ?\n\n" +
      "- Remarque : Les apprentissages IA accumulés seront intégralement conservés.";

    if (window.confirm(confirmMsg)) {
      resetDemoData();
    }
  };

  if (!isMounted && !isClient) {
    return (
      <div className="flex items-center justify-center min-h-[70vh] w-full">
        <div className="flex flex-col items-center gap-4 p-8 bg-[#140f1d] border border-white/10 rounded-3xl shadow-2xl">
          <div className="h-10 w-10 animate-spin rounded-full border-4 border-[#c2ff0c] border-t-transparent" />
          <div className="flex flex-col items-center text-center">
            <span className="text-base font-extrabold font-headline text-white">
              Chargement du terminal...
            </span>
            <span className="text-xs text-white/50 font-body mt-1">
              Initialisation des flux de marché & du moteur algorithmique...
            </span>
          </div>
        </div>
      </div>
    );
  }

  const runningBotsCount = (bots || []).filter(
    b => b.status === 'RUNNING' && (b.mode === 'REAL' ? 'REAL' : 'DEMO') === tradingMode
  ).length;

  return (
    <div className="w-full max-w-full space-y-6 text-white px-1 sm:px-2" suppressHydrationWarning>
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 border-b border-white/10 pb-5">
        <div className="space-y-1">
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="text-2xl sm:text-3xl lg:text-4xl font-black tracking-tight font-headline text-white">
              Terminal Quantitatif
            </h1>
            <span className="px-2.5 py-1 rounded-lg bg-[#c2ff0c]/15 text-[#c2ff0c] border border-[#c2ff0c]/30 text-[10px] font-extrabold uppercase font-headline flex items-center gap-1.5 shadow-[0_0_12px_rgba(194,255,12,0.2)]">
              <span className="h-1.5 w-1.5 rounded-full bg-[#c2ff0c] animate-ping" />
              Marché Réel 24/7
            </span>
          </div>
          <p className="text-xs sm:text-sm text-slate-300 font-medium font-body">
            Graphiques TradingView temps réel, robots quantitatifs EMA/ATR et exécution MT5 / Binance.
          </p>
        </div>
      </div>

      <PortfolioStatsHeader
        tradingMode={tradingMode}
        setTradingMode={setTradingMode}
        balance={balance}
        equity={equity}
        activePositions={activePositions}
        handleResetDemo={handleResetDemo}
      />

      <ActivePositionsTable
        livePrices={livePrices}
        setSelectedPosition={setSelectedPosition}
        handleClosePosition={handleClosePosition}
        handleCloseAllPositions={handleCloseAllPositions}
      />

      <Tabs value={activeTab} onValueChange={(val) => setActiveTab(val as 'manual' | 'bots')} className="w-full">
        <TabsList className="flex w-full bg-[#120a1c]/95 border border-white/15 p-2 rounded-2xl gap-2 h-auto mb-6 overflow-x-auto no-scrollbar scrollbar-none snap-x whitespace-nowrap backdrop-blur-2xl shadow-2xl">
          <TabsTrigger
            value="bots"
            className="flex-1 min-w-[180px] sm:min-w-0 py-3 px-4 text-xs font-black uppercase rounded-xl transition-all duration-300 font-headline data-[state=active]:bg-gradient-to-r data-[state=active]:from-[#c2ff0c]/25 data-[state=active]:to-[#c2ff0c]/10 data-[state=active]:text-[#c2ff0c] data-[state=active]:border data-[state=active]:border-[#c2ff0c]/50 data-[state=active]:shadow-[0_0_20px_rgba(194,255,12,0.3)] text-slate-300 hover:text-white snap-start active:scale-95 cursor-pointer flex items-center justify-center gap-2"
          >
            <Bot className="h-4 w-4 text-[#c2ff0c]" />
            <span>Bots IA & Stratégies</span>
            {runningBotsCount > 0 && (
              <span className="bg-[#c2ff0c] text-black font-black text-[10px] px-2 py-0.5 rounded-full shadow-[0_0_10px_rgba(194,255,12,0.8)] leading-none ml-1">
                {runningBotsCount} Actif{runningBotsCount > 1 ? 's' : ''}
              </span>
            )}
          </TabsTrigger>

          <TabsTrigger
            value="manual"
            className="flex-1 min-w-[170px] sm:min-w-0 py-3 px-4 text-xs font-black uppercase rounded-xl transition-all duration-300 font-headline data-[state=active]:bg-gradient-to-r data-[state=active]:from-amber-500/30 data-[state=active]:to-amber-600/20 data-[state=active]:text-amber-300 data-[state=active]:border data-[state=active]:border-amber-500/50 data-[state=active]:shadow-[0_0_20px_rgba(245,158,11,0.3)] text-slate-300 hover:text-white snap-start active:scale-95 cursor-pointer flex items-center justify-center gap-2"
          >
            <Zap className="h-4 w-4 text-amber-400" />
            <span>Trading Manuel & Graphique</span>
          </TabsTrigger>
        </TabsList>

        <TabsContent value="bots" className="m-0 focus-visible:outline-none space-y-6">
          <MarketRadarAndChart
            selectedPair={selectedPair}
            setSelectedPair={setSelectedPair}
            livePrices={livePrices}
            priceDirections={priceDirections}
            botLogs={botLogs}
            bots={bots}
          />

          <TradingBotsManager
            addBotLog={addBotLog}
            handleToggleBot={handleToggleBot}
            handleDeleteBot={handleDeleteBot}
            livePrices={livePrices}
          />
        </TabsContent>

        <TabsContent value="manual" className="m-0 focus-visible:outline-none">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <div className="lg:col-span-7">
              <MarketRadarAndChart
                selectedPair={selectedPair}
                setSelectedPair={setSelectedPair}
                livePrices={livePrices}
                priceDirections={priceDirections}
                botLogs={botLogs}
                bots={bots}
              />
            </div>

            <div className="lg:col-span-5">
              <ManualOrderForm
                livePrices={livePrices}
                priceDirections={priceDirections}
                addBotLog={addBotLog}
                selectedPair={selectedPair}
                setSelectedPair={setSelectedPair}
              />
            </div>
          </div>
        </TabsContent>
      </Tabs>

      {selectedPosition && (
        <PositionDetailsModal
          position={selectedPosition}
          onClose={() => setSelectedPosition(null)}
          livePrices={livePrices}
          handleClosePosition={handleClosePosition}
        />
      )}
    </div>
  );
}
