const failureThreshold = 3;
const historyLimit = 5;
const minuteMs = 60_000;

export function sampleHealthyChecks(startedAt, intervalMinutes) {
  return [1, 2, 3].map((interval) => ({
    outcome: 'healthy',
    checkedAt: startedAt - interval * intervalMinutes * minuteMs,
  }));
}

export function createDemoState(startedAt) {
  return {
    startedAt,
    consecutiveFailures: 0,
    incident: null,
    recentChecks: sampleHealthyChecks(startedAt, 1),
  };
}

export function recordDemoCheck(state, outcome, checkedAt) {
  const failed = outcome === 'unhealthy';
  const consecutiveFailures = failed ? state.consecutiveFailures + 1 : 0;
  let incident = state.incident;

  if (incident?.recoveredAt === null) {
    if (!failed) {
      incident = {
        ...incident,
        recoveredAt: checkedAt,
        durationMs: Math.max(0, checkedAt - incident.openedAt),
      };
    }
  } else if (consecutiveFailures === failureThreshold) {
    incident = { openedAt: checkedAt, recoveredAt: null, durationMs: null };
  }

  return {
    ...state,
    consecutiveFailures,
    incident,
    recentChecks: [{ outcome, checkedAt }, ...state.recentChecks].slice(0, historyLimit),
  };
}
