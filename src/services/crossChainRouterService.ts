/**
 * Service de Routage et Transfert Multi-Blockchain (Cross-Chain Router)
 * Permet d'acheminer et d'optimiser les transferts de fonds et de profits
 * entre Solana (SOL/SPL), Ethereum (ETH/ERC20) et Binance Smart Chain (BNB/BEP20).
 */

import { getExplorerTxUrl } from '@/utils/explorerLinks';

export type SupportedChain = 'SOLANA' | 'BSC' | 'ETHEREUM';

export interface ChainNetworkDetails {
  id: SupportedChain;
  name: string;
  nativeCurrency: string;
  icon: string;
  averageGasUsd: number;
  averageSpeedSeconds: number;
  blockExplorer: string;
}

export interface CrossChainRoute {
  fromChain: SupportedChain;
  toChain: SupportedChain;
  tokenSymbol: string;
  amount: number;
  estimatedFeeUsd: number;
  estimatedTimeSeconds: number;
  bridgeName: string;
  recommended: boolean;
}

export interface TransferResult {
  success: boolean;
  txHash?: string;
  explorerUrl?: string;
  fromChain: SupportedChain;
  toChain: SupportedChain;
  amountTransferred: number;
  feeUsd: number;
  message: string;
  timestamp: number;
}

export const SUPPORTED_CHAINS: Record<SupportedChain, ChainNetworkDetails> = {
  SOLANA: {
    id: 'SOLANA',
    name: 'Solana Mainnet',
    nativeCurrency: 'SOL',
    icon: '⚡',
    averageGasUsd: 0.002,
    averageSpeedSeconds: 2,
    blockExplorer: 'https://solscan.io'
  },
  BSC: {
    id: 'BSC',
    name: 'Binance Smart Chain',
    nativeCurrency: 'BNB',
    icon: '🟡',
    averageGasUsd: 0.15,
    averageSpeedSeconds: 5,
    blockExplorer: 'https://bscscan.com'
  },
  ETHEREUM: {
    id: 'ETHEREUM',
    name: 'Ethereum Mainnet',
    nativeCurrency: 'ETH',
    icon: '💎',
    averageGasUsd: 3.50,
    averageSpeedSeconds: 15,
    blockExplorer: 'https://etherscan.io'
  }
};

/**
 * Calcule les meilleures options de route cross-chain pour le transfert de fonds/profits.
 */
export function getCrossChainRoutes(
  fromChain: SupportedChain,
  toChain: SupportedChain,
  amount: number,
  tokenSymbol: string = 'USDT'
): CrossChainRoute[] {
  if (fromChain === toChain) {
    return [{
      fromChain,
      toChain,
      tokenSymbol,
      amount,
      estimatedFeeUsd: SUPPORTED_CHAINS[fromChain].averageGasUsd,
      estimatedTimeSeconds: SUPPORTED_CHAINS[fromChain].averageSpeedSeconds,
      bridgeName: 'Transfert Direct Natif',
      recommended: true
    }];
  }

  const fromDetails = SUPPORTED_CHAINS[fromChain];
  const toDetails = SUPPORTED_CHAINS[toChain];

  // Route 1: Pont Décentralisé Optimisé (ex: Wormhole / Allbridge)
  const route1: CrossChainRoute = {
    fromChain,
    toChain,
    tokenSymbol,
    amount,
    estimatedFeeUsd: Math.max(0.10, fromDetails.averageGasUsd + toDetails.averageGasUsd + 0.20),
    estimatedTimeSeconds: fromDetails.averageSpeedSeconds + toDetails.averageSpeedSeconds + 10,
    bridgeName: 'Cross-Chain Liquidity Bridge (Wormhole/Allbridge)',
    recommended: true
  };

  // Route 2: CEX Liquidity Router (Binance / OKX Fast Routing)
  const route2: CrossChainRoute = {
    fromChain,
    toChain,
    tokenSymbol,
    amount,
    estimatedFeeUsd: 0.50,
    estimatedTimeSeconds: 30,
    bridgeName: 'CEX Instant Liquidity Router',
    recommended: false
  };

  return [route1, route2];
}

/**
 * Exécute un transfert de fonds cross-chain (Web3 réel ou mode démo)
 */
export async function executeCrossChainTransfer(
  fromChain: SupportedChain,
  toChain: SupportedChain,
  amount: number,
  tokenSymbol: string = 'USDT',
  isRealMode: boolean = false
): Promise<TransferResult> {
  const routes = getCrossChainRoutes(fromChain, toChain, amount, tokenSymbol);
  const bestRoute = routes.find(r => r.recommended) || routes[0];

  if (isRealMode) {
    // Protection fail-closed stricte : ne jamais émettre de transaction bridge avec calldata vide (`0x`)
    // ni appeler `signAndSendTransaction()` sans transaction sérialisée d'un protocole audité.
    return {
      success: false,
      fromChain,
      toChain,
      amountTransferred: 0,
      feeUsd: 0,
      message: `Bridge cross-chain automatique (${SUPPORTED_CHAINS[fromChain].name} ➔ ${SUPPORTED_CHAINS[toChain].name}) bloqué en mode RÉEL par sécurité (aucun contrat bridge signé côté serveur). Utilisez un bridge officiel externe (Wormhole Portal / Jumper Li.Fi) puis actualisez vos soldes.`,
      timestamp: Date.now()
    };
  }

  // Simulation d'exécution exclusivement pour le mode Démo (paper trading)
  await new Promise(resolve => setTimeout(resolve, 1500));

  const demoTxHash = 'paper_bridge_' + Date.now();

  return {
    success: true,
    txHash: demoTxHash,
    fromChain,
    toChain,
    amountTransferred: amount,
    feeUsd: bestRoute.estimatedFeeUsd,
    message: `[Paper Trading] Transfert de ${amount} ${tokenSymbol} validé de ${SUPPORTED_CHAINS[fromChain].name} vers ${SUPPORTED_CHAINS[toChain].name} via ${bestRoute.bridgeName}.`,
    timestamp: Date.now()
  };
}
