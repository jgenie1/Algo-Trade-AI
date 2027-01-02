"use client";

import type { LearningTelemetrySummary } from '@/services/aiClosedLoopLearningService';
import type { MarketIntelligenceSnapshot } from '@/services/marketIntelligenceService';
import type { ServerAutopilotState, ServerVenueReadiness } from '@/services/serverAutopilotEngine';
import { useCallback, useEffect, useState } from 'react';

export interface AutopilotApiResponse {
  success: boolean;
  state: ServerAutopilotState;
  venues: ServerVenueReadiness;
  learningSummary: LearningTelemetrySummary;
  authRequired?: boolean;
  error?: string;
}

export function useServerAutopilot(enabled: boolean = true) {
  const [data, setData] = useState<AutopilotApiResponse | null>(null);
  const [intel, setIntel] = useState<MarketIntelligenceSnapshot | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  // Ephemeral in-memory admin token (NEVER persisted to localStorage)
  const [adminToken, setAdminToken] = useState<string>('');

  const broadcastPositions = useCallback((state?: ServerAutopilotState) => {
    if (typeof window !== 'undefined' && state && Array.isArray(state.positions)) {
      window.dispatchEvent(new CustomEvent('autopilot_state_updated', { detail: state.positions }));
    }
  }, []);

  const loadAll = useCallback(async () => {
    try {
      const [apRes, intelRes] = await Promise.all([
        fetch('/api/autopilot', { cache: 'no-store' }),
        fetch('/api/market-intelligence', { cache: 'no-store' }),
      ]);
      if (apRes.ok) {
        const apJson = (await apRes.json()) as AutopilotApiResponse;
        if (apJson?.success) {
          setData(apJson);
          broadcastPositions(apJson.state);
        }
      }
      if (intelRes.ok) {
        const intelJson = await intelRes.json();
        if (intelJson?.success && intelJson.snapshot) setIntel(intelJson.snapshot);
      }
    } catch {
      // Keep previous snapshot silently
    }
  }, [broadcastPositions]);

  useEffect(() => {
    if (!enabled) return;
    loadAll();
    const id = setInterval(loadAll, 20_000);
    return () => clearInterval(id);
  }, [enabled, loadAll]);

  const sendAction = useCallback(
    async (payload: Record<string, unknown>, label: string): Promise<any | null> => {
      setBusyAction(label);
      setFeedback(null);
      try {
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (adminToken.trim()) {
          headers['x-autopilot-token'] = adminToken.trim();
        }
        const res = await fetch('/api/autopilot', {
          method: 'POST',
          headers,
          cache: 'no-store',
          body: JSON.stringify(payload),
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok || !json?.success) {
          setFeedback({ type: 'err', text: json?.error || `Échec action (${label}) — HTTP ${res.status}` });
          return null;
        }
        if (json.state) {
          setData((prev) => ({
            success: true,
            state: json.state,
            venues: json.venues || prev?.venues!,
            learningSummary: json.learningSummary || prev?.learningSummary!,
            authRequired: prev?.authRequired,
          }));
          broadcastPositions(json.state);
        }
        setFeedback({ type: 'ok', text: `Action « ${label} » effectuée.` });
        return json;
      } catch (err: any) {
        setFeedback({ type: 'err', text: err?.message || 'Erreur réseau vers /api/autopilot' });
        return null;
      } finally {
        setBusyAction(null);
        setTimeout(() => setFeedback(null), 5000);
      }
    },
    [adminToken, broadcastPositions]
  );

  return {
    data,
    intel,
    busyAction,
    feedback,
    setFeedback,
    adminToken,
    setAdminToken,
    sendAction,
    refresh: loadAll,
  };
}
