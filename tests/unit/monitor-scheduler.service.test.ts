import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  MonitorScheduler,
  type MonitorCheckRunner,
} from '../../src/services/monitor-scheduler.service.js';
import { MonitorStore } from '../../src/services/monitor.service.js';

const healthyResult = {
  outcome: 'healthy' as const,
  httpStatus: 200,
  elapsedMs: 25,
  failureReason: null,
};

describe('MonitorScheduler', () => {
  let store: MonitorStore;

  beforeEach(() => {
    store = new MonitorStore(':memory:');
  });

  afterEach(() => {
    vi.useRealTimers();
    store.close();
  });

  it('checks new monitors immediately, then follows the saved interval', async () => {
    let now = Date.parse('2026-01-01T00:00:00.000Z');
    const check = vi.fn().mockResolvedValue(healthyResult);
    const scheduler = new MonitorScheduler(
      store,
      { check },
      {
        tickMilliseconds: 1_000,
        maxConcurrentChecks: 1,
        now: () => now,
      },
    );

    store.save('https://example.com/', 1);

    await scheduler.tick();
    expect(check).toHaveBeenCalledOnce();
    expect(store.list()[0]?.latestCheck).toMatchObject({
      outcome: 'healthy',
      httpStatus: 200,
    });

    now += 59_999;
    await scheduler.tick();
    expect(check).toHaveBeenCalledOnce();

    now += 1;
    await scheduler.tick();
    expect(check).toHaveBeenCalledTimes(2);
  });

  it('does not overlap checks for the same monitor', async () => {
    let finishCheck: ((result: typeof healthyResult) => void) | undefined;
    const check = vi.fn(
      () =>
        new Promise<typeof healthyResult>((resolve) => {
          finishCheck = resolve;
        }),
    );
    const scheduler = new MonitorScheduler(
      store,
      { check },
      {
        tickMilliseconds: 1_000,
        maxConcurrentChecks: 2,
        now: () => Date.parse('2026-01-01T00:00:00.000Z'),
      },
    );

    store.save('https://example.com/', 1);

    const firstTick = scheduler.tick();

    await vi.waitFor(() => {
      expect(check).toHaveBeenCalledOnce();
    });
    await scheduler.tick();
    expect(check).toHaveBeenCalledOnce();

    finishCheck?.(healthyResult);
    await firstTick;
  });

  it('bounds concurrent monitor checks', async () => {
    const pendingChecks: Array<(result: typeof healthyResult) => void> = [];
    const runner: MonitorCheckRunner = {
      check: vi.fn(
        () =>
          new Promise<typeof healthyResult>((resolve) => {
            pendingChecks.push(resolve);
          }),
      ),
    };
    const scheduler = new MonitorScheduler(store, runner, {
      tickMilliseconds: 1_000,
      maxConcurrentChecks: 2,
      now: () => Date.parse('2026-01-01T00:00:00.000Z'),
    });

    store.save('https://one.example/', 1);
    store.save('https://two.example/', 1);
    store.save('https://three.example/', 1);

    const tick = scheduler.tick();

    await vi.waitFor(() => {
      expect(runner.check).toHaveBeenCalledTimes(2);
    });
    expect(pendingChecks).toHaveLength(2);

    for (const finishCheck of pendingChecks) {
      finishCheck(healthyResult);
    }

    await tick;
  });

  it('does not write history after a monitor is removed during its check', async () => {
    let finishCheck: ((result: typeof healthyResult) => void) | undefined;
    const check = vi.fn(
      () =>
        new Promise<typeof healthyResult>((resolve) => {
          finishCheck = resolve;
        }),
    );
    const scheduler = new MonitorScheduler(
      store,
      { check },
      {
        tickMilliseconds: 1_000,
        maxConcurrentChecks: 1,
        now: () => Date.parse('2026-01-01T00:00:00.000Z'),
      },
    );
    const monitor = store.save('https://example.com/', 1);
    const tick = scheduler.tick();

    await vi.waitFor(() => {
      expect(check).toHaveBeenCalledOnce();
    });
    store.remove(monitor.id);
    finishCheck?.(healthyResult);
    await tick;

    const replacement = store.save('https://example.com/', 1);

    expect(replacement.latestCheck).toBeNull();
    expect(replacement.recentChecks).toEqual([]);
  });

  it('stops scheduling new checks', async () => {
    vi.useFakeTimers();

    const check = vi.fn().mockResolvedValue(healthyResult);
    const scheduler = new MonitorScheduler(
      store,
      { check },
      {
        tickMilliseconds: 1_000,
        maxConcurrentChecks: 1,
        now: () => Date.parse('2026-01-01T00:00:00.000Z'),
      },
    );

    store.save('https://example.com/', 1);
    scheduler.start();
    await scheduler.stop();

    const checksAtShutdown = check.mock.calls.length;

    await vi.advanceTimersByTimeAsync(5_000);

    expect(check).toHaveBeenCalledTimes(checksAtShutdown);
  });
});
