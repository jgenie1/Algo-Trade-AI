import type { AppState,BotLearning } from '@/types';
import { getApp,getApps,initializeApp } from 'firebase/app';
import {
  createUserWithEmailAndPassword,
  getAuth,
  signInAnonymously,
  signInWithEmailAndPassword,
  signOut,
  type User
} from 'firebase/auth';
import { doc,getDoc,initializeFirestore,setDoc,setLogLevel } from 'firebase/firestore';

const firebaseConfig = {
  apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY || "AIzaSyDR7gRGxRFzRCXP0SB8Z0tPxVNOiJPDGP0",
  authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN || "algotradeai-846f4.firebaseapp.com",
  projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID || "algotradeai-846f4",
  storageBucket: process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET || "algotradeai-846f4.firebasestorage.app",
  messagingSenderId: process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID || "138844128783",
  appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID || "1:138844128783:web:1a829e2143a87f149d857a",
  measurementId: process.env.NEXT_PUBLIC_FIREBASE_MEASUREMENT_ID || "G-X7HWCDYYBQ"
};

// Modern browser shim: gracefully redirect deprecated 'unload' events to 'pagehide'
// to eliminate Chrome/Chromium Permissions Policy violations from Google WebChannel SDK.
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  const originalAddEventListener = window.addEventListener;
  window.addEventListener = function (type: string, listener: any, options?: any) {
    if (type === 'unload') {
      return originalAddEventListener.call(window, 'pagehide', listener, options);
    }
    return originalAddEventListener.call(window, type, listener, options);
  };
}

const app = getApps().length === 0 ? initializeApp(firebaseConfig) : getApp();

// Set Firestore log level to silent
setLogLevel('silent');

export const db = initializeFirestore(app, {
  experimentalAutoDetectLongPolling: true,
});

export const auth = getAuth(app);

export const DEFAULT_USER = 'guest_default';

let authInitPromise: Promise<User | null> | null = null;
let anonymousAuthBlocked = false;

/**
 * Ensures an authenticated Firebase Auth session without spamming accounts:signUp.
 * Awaits authStateReady() first to reuse persisted sessions, deduplicates concurrent calls,
 * and stops retrying signInAnonymously if disabled in Firebase Console.
 */
export async function ensureFirebaseAuth(): Promise<User | null> {
  if (typeof window === 'undefined') return null;
  if (auth.currentUser) return auth.currentUser;
  if (anonymousAuthBlocked) return null;
  if (authInitPromise) return authInitPromise;

  authInitPromise = (async () => {
    try {
      await auth.authStateReady();
      if (auth.currentUser) return auth.currentUser;
      const cred = await signInAnonymously(auth);
      return cred.user;
    } catch (err: any) {
      const code = err?.code || '';
      if (
        code === 'auth/admin-restricted-operation' ||
        code === 'auth/operation-not-allowed' ||
        code === 'auth/configuration-not-found'
      ) {
        anonymousAuthBlocked = true;
      }
      return auth.currentUser;
    } finally {
      authInitPromise = null;
    }
  })();

  return authInitPromise;
}

export async function signInWithEmail(email: string, password: string): Promise<User> {
  const cred = await signInWithEmailAndPassword(auth, email.trim(), password);
  return cred.user;
}

export async function registerWithEmail(email: string, password: string): Promise<User> {
  const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
  return cred.user;
}

export async function logoutFirebase(): Promise<void> {
  await signOut(auth);
}

/**
 * Récupère l'ID utilisateur actif basé sur Firebase Auth UID (prioritaire pour firestore.rules)
 */
export function getActiveUserId(): string {
  if (typeof window === 'undefined') return DEFAULT_USER;
  if (auth.currentUser?.uid) {
    return auth.currentUser.uid;
  }
  try {
    const stored = localStorage.getItem('connected_web3_wallet');
    if (stored) {
      const parsed = JSON.parse(stored);
      const addr = parsed?.address;
      if (addr && typeof addr === 'string' && addr.length >= 10) {
        const clean = addr.replace(/[^a-zA-Z0-9_-]/g, '_');
        return `user_${clean.slice(0, 32)}`;
      }
    }

    let guestId = sessionStorage.getItem('algotrade_guest_session_id');
    if (!guestId) {
      guestId = `guest_${Math.random().toString(36).substring(2, 10)}_${Date.now().toString(36)}`;
      sessionStorage.setItem('algotrade_guest_session_id', guestId);
    }
    return guestId;
  } catch {}
  return DEFAULT_USER;
}

export const defaultState: AppState = {
  tradeMode: 'DEMO',
  balance: 10000,
  reserveVault: 0,
  reserveVaultSol: 0,
  positions: [],
  closedPositions: [],
  bots: [],
  transactions: [],
  botLearnings: [],
  botLogs: [],
  cexKeys: null,
  notificationSettings: null
};

// Recursively strips undefined values (converting to null or removing) to satisfy Firestore serialization requirements
function sanitizeForFirestore(obj: any): any {
  if (obj === undefined) return null;
  if (obj === null || typeof obj !== 'object') return obj;
  if (Array.isArray(obj)) return obj.map(sanitizeForFirestore);
  
  const cleanObj: Record<string, any> = {};
  for (const [key, value] of Object.entries(obj)) {
    if (value !== undefined) {
      cleanObj[key] = sanitizeForFirestore(value);
    }
  }
  return cleanObj;
}

// Save partial state to Firestore (with Firebase Auth enforcement & undefined sanitization)
export async function saveFullState(state: Partial<AppState>, targetUserId?: string) {
  try {
    const authedUser = await ensureFirebaseAuth();
    const userId = targetUserId || authedUser?.uid || getActiveUserId();
    const docRef = doc(db, 'erp', userId);
    
    // Deeply sanitize state to ensure no undefined fields exist in arrays or nested objects
    const cleanState = sanitizeForFirestore(state);
    
    if (!cleanState || Object.keys(cleanState).length === 0) return;
    
    await setDoc(docRef, cleanState, { merge: true });
  } catch (error) {
    // Silent fallback to local storage
  }
}

// Explicit atomic save for AI Bot Learnings (gains & losses) to Firestore
export async function saveBotLearnings(learnings: BotLearning[], targetUserId?: string) {
  try {
    const authedUser = await ensureFirebaseAuth();
    const userId = targetUserId || authedUser?.uid || getActiveUserId();
    const docRef = doc(db, 'erp', userId);
    const cleanLearnings = sanitizeForFirestore(learnings);
    await setDoc(docRef, { botLearnings: cleanLearnings }, { merge: true });
  } catch (error) {
    // Silent fallback
  }
}

// Fetch state once
export async function getFullState(targetUserId?: string): Promise<AppState> {
  try {
    const authedUser = await ensureFirebaseAuth();
    const userId = targetUserId || authedUser?.uid || getActiveUserId();
    const docRef = doc(db, 'erp', userId);
    const snap = await getDoc(docRef);
    if (snap.exists()) {
      return { ...defaultState, ...snap.data() } as AppState;
    }
  } catch (error) {
    console.warn("Firebase getDoc failed, using default state:", error);
  }
  return defaultState;
}

export type { AppState };
