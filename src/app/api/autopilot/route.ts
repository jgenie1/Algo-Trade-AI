import { getClientIp, rateLimiter } from '@/lib/rateLimiter';
import {
  closeAutopilotPosition,
  configureAutopilot,
  ensureAutopilotSchedulerStarted,
  exportAutopilotBackup,
  getAutopilotLearningSummary,
  getAutopilotState,
  getServerVenueReadiness,
  importAutopilotBackup,
  notifyServerAlert,
  resetAutopilotDemo,
  runAutopilotCycle,
  toggleAutopilot,
} from '@/services/serverAutopilotEngine';
import { NextRequest, NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

function isAuthorized(req: NextRequest): boolean {
  const adminToken = (process.env.AUTOPILOT_ADMIN_TOKEN || '').trim();
  if (!adminToken) return true;
  const headerToken = (req.headers.get('x-autopilot-token') || '').trim();
  return headerToken === adminToken;
}

export async function GET(req: NextRequest) {
  const rl = rateLimiter.check(`autopilot-get:${getClientIp(req)}`, 60, 60000);
  if (rl.limited) {
    return NextResponse.json(
      { success: false, error: 'Trop de requêtes Autopilot.' },
      { status: 429, headers: { 'Retry-After': Math.ceil((rl.resetTime - Date.now()) / 1000).toString() } }
    );
  }

  ensureAutopilotSchedulerStarted();
  const [state, venues] = await Promise.all([
    Promise.resolve(getAutopilotState()),
    getServerVenueReadiness(),
  ]);

  return NextResponse.json({
    success: true,
    state,
    venues,
    learningSummary: getAutopilotLearningSummary(),
    authRequired: Boolean((process.env.AUTOPILOT_ADMIN_TOKEN || '').trim()),
  });
}

export async function POST(req: NextRequest) {
  const rl = rateLimiter.check(`autopilot-post:${getClientIp(req)}`, 30, 60000);
  if (rl.limited) {
    return NextResponse.json(
      { success: false, error: 'Trop d’actions Autopilot simultanées.' },
      { status: 429, headers: { 'Retry-After': Math.ceil((rl.resetTime - Date.now()) / 1000).toString() } }
    );
  }

  if (!isAuthorized(req)) {
    return NextResponse.json({ success: false, error: 'Token administrateur Autopilot invalide.' }, { status: 401 });
  }

  try {
    const body = await req.json().catch(() => ({}));
    const action = String(body?.action || '');
    ensureAutopilotSchedulerStarted();

    if (action === 'toggle') {
      const enabled = Boolean(body?.enabled);
      const state = toggleAutopilot(enabled);
      return NextResponse.json({
        success: true,
        state,
        venues: await getServerVenueReadiness(),
        learningSummary: getAutopilotLearningSummary(),
      });
    }

    if (action === 'configure') {
      const result = await configureAutopilot({
        mode: body?.mode === 'REAL' ? 'REAL' : body?.mode === 'DEMO' ? 'DEMO' : undefined,
        strategy: typeof body?.strategy === 'string' ? body.strategy : undefined,
        watchlist: Array.isArray(body?.watchlist) ? body.watchlist : undefined,
        riskPerTradePct: typeof body?.riskPerTradePct === 'number' ? body.riskPerTradePct : undefined,
        maxConcurrentPositions: typeof body?.maxConcurrentPositions === 'number' ? body.maxConcurrentPositions : undefined,
        dailyLossLimitPct: typeof body?.dailyLossLimitPct === 'number' ? body.dailyLossLimitPct : undefined,
      });
      return NextResponse.json(
        {
          success: result.success,
          state: result.state,
          error: result.error,
          venues: await getServerVenueReadiness(),
          learningSummary: getAutopilotLearningSummary(),
        },
        { status: result.success ? 200 : 400 }
      );
    }

    if (action === 'scan_now') {
      const state = await runAutopilotCycle({ force: true });
      return NextResponse.json({
        success: true,
        state,
        venues: await getServerVenueReadiness(),
        learningSummary: getAutopilotLearningSummary(),
      });
    }

    if (action === 'close_position') {
      const positionId = String(body?.positionId || '');
      if (!positionId) {
        return NextResponse.json({ success: false, error: 'positionId requis.' }, { status: 400 });
      }
      const res = await closeAutopilotPosition(positionId);
      return NextResponse.json(
        {
          success: res.success,
          state: res.state,
          error: res.error,
          venues: await getServerVenueReadiness(),
          learningSummary: getAutopilotLearningSummary(),
        },
        { status: res.success ? 200 : 400 }
      );
    }

    if (action === 'reset_demo') {
      const state = resetAutopilotDemo();
      return NextResponse.json({
        success: true,
        state,
        venues: await getServerVenueReadiness(),
        learningSummary: getAutopilotLearningSummary(),
      });
    }

    if (action === 'export_backup') {
      return NextResponse.json({
        success: true,
        backup: exportAutopilotBackup(),
      });
    }

    if (action === 'import_backup') {
      const result = importAutopilotBackup(body?.backup);
      return NextResponse.json(
        {
          success: result.success,
          state: result.state,
          error: result.error,
          venues: await getServerVenueReadiness(),
          learningSummary: getAutopilotLearningSummary(),
        },
        { status: result.success ? 200 : 400 }
      );
    }

    if (action === 'test_notification') {
      const channels = await notifyServerAlert(
        '🔔 Test Alerte Serveur 24/7',
        'Vos notifications serveur AlgoTrade AI fonctionnent correctement (Telegram / Discord).',
        0x06b6d4
      );
      const ok = channels.telegram || channels.discord;
      return NextResponse.json(
        {
          success: ok,
          channels,
          error: ok ? undefined : 'Aucun canal Telegram / Discord configuré ou envoi refusé.',
        },
        { status: ok ? 200 : 400 }
      );
    }

    return NextResponse.json({ success: false, error: `Action Autopilot inconnue: ${action}` }, { status: 400 });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err?.message || 'Erreur serveur Autopilot' }, { status: 500 });
  }
}
