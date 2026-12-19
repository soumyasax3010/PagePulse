import { describe, expect, it } from 'vitest';

import { createDemoState, recordDemoCheck } from '../../public/demo-state.js';

const startedAt = Date.parse('2026-12-20T09:00:00Z');

describe('browser monitoring demo', () => {
  it('opens one incident on the third consecutive failure and keeps it open', () => {
    const initial = createDemoState(startedAt);
    const first = recordDemoCheck(initial, 'unhealthy', startedAt + 1_000);
    const second = recordDemoCheck(first, 'unhealthy', startedAt + 2_000);
    const third = recordDemoCheck(second, 'unhealthy', startedAt + 3_000);
    const fourth = recordDemoCheck(third, 'unhealthy', startedAt + 4_000);

    expect(first).toMatchObject({ consecutiveFailures: 1, incident: null });
    expect(second).toMatchObject({ consecutiveFailures: 2, incident: null });
    expect(third.incident).toEqual({
      openedAt: startedAt + 3_000,
      recoveredAt: null,
      durationMs: null,
    });
    expect(fourth.incident).toBe(third.incident);
    expect(fourth.recentChecks.map(({ checkedAt }) => checkedAt)).toEqual([
      startedAt + 4_000,
      startedAt + 3_000,
      startedAt + 2_000,
      startedAt + 1_000,
      startedAt - 60_000,
    ]);
  });

  it('resolves the original incident on recovery and preserves its duration on later healthy checks', () => {
    const initial = createDemoState(startedAt);
    const first = recordDemoCheck(initial, 'unhealthy', startedAt + 1_000);
    const second = recordDemoCheck(first, 'unhealthy', startedAt + 2_000);
    const third = recordDemoCheck(second, 'unhealthy', startedAt + 3_000);
    const recovered = recordDemoCheck(third, 'healthy', startedAt + 8_500);
    const stillHealthy = recordDemoCheck(recovered, 'healthy', startedAt + 9_000);

    expect(recovered).toMatchObject({
      consecutiveFailures: 0,
      incident: { openedAt: startedAt + 3_000, recoveredAt: startedAt + 8_500, durationMs: 5_500 },
    });
    expect(stillHealthy.incident).toBe(recovered.incident);
    expect(recovered.recentChecks[0]).toEqual({ outcome: 'healthy', checkedAt: startedAt + 8_500 });
    expect(createDemoState(recovered.startedAt)).toEqual(initial);
  });

  it('resets a failure streak on a healthy check before any incident opens', () => {
    const initial = createDemoState(startedAt);
    const first = recordDemoCheck(initial, 'unhealthy', startedAt + 1_000);
    const second = recordDemoCheck(first, 'unhealthy', startedAt + 2_000);
    const healthy = recordDemoCheck(second, 'healthy', startedAt + 3_000);
    const nextFailure = recordDemoCheck(healthy, 'unhealthy', startedAt + 4_000);

    expect(healthy).toMatchObject({ consecutiveFailures: 0, incident: null });
    expect(nextFailure).toMatchObject({ consecutiveFailures: 1, incident: null });
  });
});
