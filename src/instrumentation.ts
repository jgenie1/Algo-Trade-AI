export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs' && process.env.DISABLE_AUTOPILOT_SCHEDULER !== 'true') {
    try {
      const { ensureAutopilotSchedulerStarted } = await import('@/services/serverAutopilotEngine');
      ensureAutopilotSchedulerStarted();
    } catch (err) {
      console.error('[Instrumentation] Failed to start 24/7 autopilot scheduler:', err);
    }
  }
}
