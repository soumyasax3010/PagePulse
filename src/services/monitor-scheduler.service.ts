import { randomUUID } from 'node:crypto';

import { env } from '../config/env.js';
import {
  MonitorHealthChecker,
  type MonitorHealthCheckResult,
} from './monitor-health-check.service.js';
import { getMonitorStore, type MonitorStore, type SavedMonitor } from './monitor.service.js';

export interface MonitorCheckRunner {
  check(url: string): Promise<MonitorHealthCheckResult>;
}

interface MonitorSchedulerOptions {
  tickMilliseconds: number;
  maxConcurrentChecks: number;
  now?: () => number;
}

export class MonitorScheduler {
  private readonly activeMonitorIds = new Set<number>();
  private readonly activeTasks = new Set<Promise<void>>();
  private readonly now: () => number;
  private timer: NodeJS.Timeout | undefined;

  constructor(
    private readonly monitorStore: MonitorStore,
    private readonly checkRunner: MonitorCheckRunner,
    private readonly options: MonitorSchedulerOptions,
  ) {
    if (!Number.isSafeInteger(options.tickMilliseconds) || options.tickMilliseconds < 1) {
      throw new Error('Scheduler tick duration must be a positive integer.');
    }

    if (!Number.isSafeInteger(options.maxConcurrentChecks) || options.maxConcurrentChecks < 1) {
      throw new Error('Scheduler concurrency must be a positive integer.');
    }

    this.now = options.now ?? Date.now;
  }

  start(): void {
    if (this.timer !== undefined) {
      return;
    }

    this.timer = setInterval(() => {
      void this.tick();
    }, this.options.tickMilliseconds);
    this.timer.unref();

    void this.tick();
  }

  async tick(): Promise<void> {
    const availableSlots = this.options.maxConcurrentChecks - this.activeMonitorIds.size;

    if (availableSlots <= 0) {
      return;
    }

    let dueMonitors: SavedMonitor[];

    try {
      dueMonitors = this.monitorStore
        .listDue(this.now())
        .filter(({ id }) => !this.activeMonitorIds.has(id))
        .slice(0, availableSlots);
    } catch {
      return;
    }

    const tasks = dueMonitors.map((monitor) => this.beginCheck(monitor));

    await Promise.all(tasks);
  }

  async stop(): Promise<void> {
    if (this.timer !== undefined) {
      clearInterval(this.timer);
      this.timer = undefined;
    }

    await Promise.all([...this.activeTasks]);
  }

  private beginCheck(monitor: SavedMonitor): Promise<void> {
    this.activeMonitorIds.add(monitor.id);

    const task = this.runCheck(monitor).finally(() => {
      this.activeMonitorIds.delete(monitor.id);
      this.activeTasks.delete(task);
    });

    this.activeTasks.add(task);

    return task;
  }

  private async runCheck(monitor: SavedMonitor): Promise<void> {
    const processingKey = randomUUID();

    try {
      const result = await this.checkRunner.check(monitor.url);

      this.monitorStore.recordCheckIfMonitorExists(monitor.id, {
        processingKey,
        checkedAt: new Date(this.now()).toISOString(),
        ...result,
      });
    } catch {
      // The next scheduler tick can retry after an unexpected runner or storage failure.
    }
  }
}

let defaultMonitorScheduler: MonitorScheduler | undefined;

export function getMonitorScheduler(): MonitorScheduler {
  defaultMonitorScheduler ??= new MonitorScheduler(
    getMonitorStore(),
    new MonitorHealthChecker(env.outboundRequestTimeoutMs),
    {
      tickMilliseconds: env.monitorSchedulerTickMs,
      maxConcurrentChecks: env.monitorMaxConcurrentChecks,
    },
  );

  return defaultMonitorScheduler;
}
