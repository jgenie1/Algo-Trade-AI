/**
 * Ephemeral in-memory Solana private key store.
 * Strictly avoids persisting raw private keys to localStorage (XSS-hardened).
 * Automatically scrubs any legacy `settings_solana_private_key` entry from localStorage.
 */

let inMemorySolanaPrivateKey = '';

export function getSessionSolanaPrivateKey(): string {
  if (typeof window !== 'undefined') {
    try {
      // Scrub legacy persistent localStorage key on access so no raw private key remains on disk
      if (localStorage.getItem('settings_solana_private_key')) {
        localStorage.removeItem('settings_solana_private_key');
      }
    } catch {}
  }
  return inMemorySolanaPrivateKey;
}

export function setSessionSolanaPrivateKey(key: string): void {
  inMemorySolanaPrivateKey = (key || '').trim();
  if (typeof window !== 'undefined') {
    try {
      localStorage.removeItem('settings_solana_private_key');
    } catch {}
  }
}

export function clearSessionSolanaPrivateKey(): void {
  inMemorySolanaPrivateKey = '';
  if (typeof window !== 'undefined') {
    try {
      localStorage.removeItem('settings_solana_private_key');
    } catch {}
  }
}

let inMemoryBinanceApiSecret = '';

export function getSessionBinanceApiSecret(): string {
  return inMemoryBinanceApiSecret;
}

export function setSessionBinanceApiSecret(secret: string): void {
  inMemoryBinanceApiSecret = (secret || '').trim();
}

export function clearSessionBinanceApiSecret(): void {
  inMemoryBinanceApiSecret = '';
}
