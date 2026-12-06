import { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'Algo-Trade-AI | Terminal Quant & Bots',
    short_name: 'AlgoTradeAI',
    description: 'Terminal de trading algorithmique quantitatif IA : TradingView, backtests sur marché réel, bots automatisés et pont MT5/Binance.',
    start_url: '/',
    display: 'standalone',
    orientation: 'portrait',
    background_color: '#0c0d12',
    theme_color: '#c2ff0c',
    categories: ['finance', 'productivity', 'utilities'],
    icons: [
      {
        src: '/icons/icon-192x192.png',
        sizes: '192x192',
        type: 'image/png',
        purpose: 'any'
      },
      {
        src: '/icons/icon-512x512.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'any'
      },
      {
        src: '/icons/icon-maskable-512x512.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'maskable'
      }
    ],
    shortcuts: [
      {
        name: 'Terminal Quant',
        short_name: 'Terminal',
        description: 'Accéder au terminal de trading en direct, TradingView et bots quantitatifs',
        url: '/terminal',
        icons: [{ src: '/icons/icon-192x192.png', sizes: '192x192' }]
      },
      {
        name: 'Analyse IA & Backtest',
        short_name: 'Analyse IA',
        description: 'Lancer une analyse technique IA et des backtests sur bougies réelles',
        url: '/analysis',
        icons: [{ src: '/icons/icon-192x192.png', sizes: '192x192' }]
      },
      {
        name: 'Performance & PnL',
        short_name: 'Analytics',
        description: 'Voir les statistiques réelles et exporter les rapports CSV',
        url: '/analytics',
        icons: [{ src: '/icons/icon-192x192.png', sizes: '192x192' }]
      },
      {
        name: 'Paramètres & Brokers',
        short_name: 'Paramètres',
        description: 'Configurer MetaTrader 5, Binance et les notifications',
        url: '/settings',
        icons: [{ src: '/icons/icon-192x192.png', sizes: '192x192' }]
      }
    ]
  };
}
