import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { describe, expect, it } from 'vitest';

import { MonitorStore } from '../../src/services/monitor.service.js';

describe('MonitorStore', () => {
  it('persists saved monitors when the database is reopened', () => {
    const temporaryDirectory = mkdtempSync(join(tmpdir(), 'pagepulse-monitors-'));
    const databasePath = join(temporaryDirectory, 'monitors.sqlite');

    try {
      const firstStore = new MonitorStore(databasePath);
      const savedMonitor = firstStore.save('https://example.com/', 15);

      firstStore.recordCheckIfMonitorExists(savedMonitor.id, {
        processingKey: 'persisted-check',
        checkedAt: '2026-01-01T00:00:00.000Z',
        outcome: 'healthy',
        httpStatus: 204,
        elapsedMs: 123,
        failureReason: null,
      });

      firstStore.close();

      const reopenedStore = new MonitorStore(databasePath);
      const [reopenedMonitor] = reopenedStore.list();

      expect(reopenedMonitor).toMatchObject({
        id: savedMonitor.id,
        url: savedMonitor.url,
        latestCheck: {
          checkedAt: '2026-01-01T00:00:00.000Z',
          outcome: 'healthy',
          httpStatus: 204,
          elapsedMs: 123,
          failureReason: null,
        },
      });
      expect(reopenedMonitor?.recentChecks).toHaveLength(1);
      expect(reopenedStore.listDue(Date.parse('2026-01-01T00:14:59.999Z'))).toEqual([]);
      expect(reopenedStore.listDue(Date.parse('2026-01-01T00:15:00.000Z'))).toHaveLength(1);

      reopenedStore.close();
    } finally {
      rmSync(temporaryDirectory, { recursive: true, force: true });
    }
  });

  it('returns only the five most recent checks', () => {
    const store = new MonitorStore(':memory:');

    try {
      const monitor = store.save('https://example.com/', 5);

      for (let minute = 0; minute < 6; minute += 1) {
        store.recordCheckIfMonitorExists(monitor.id, {
          processingKey: `check-${minute}`,
          checkedAt: `2026-01-01T00:0${minute}:00.000Z`,
          outcome: 'healthy',
          httpStatus: 200,
          elapsedMs: minute,
          failureReason: null,
        });
      }

      const [savedMonitor] = store.list();

      expect(savedMonitor?.recentChecks).toHaveLength(5);
      expect(savedMonitor?.recentChecks.map(({ elapsedMs }) => elapsedMs)).toEqual([5, 4, 3, 2, 1]);
    } finally {
      store.close();
    }
  });

  it('preserves legacy history and only counts new checks across restarts', () => {
    const directory = mkdtempSync(join(tmpdir(), 'pagepulse-incidents-'));
    const path = join(directory, 'monitors.sqlite');
    let store: MonitorStore | undefined;

    try {
      const legacy = new DatabaseSync(path);
      legacy.exec(`
        CREATE TABLE monitors (
          id INTEGER PRIMARY KEY AUTOINCREMENT, url TEXT NOT NULL UNIQUE,
          interval_minutes INTEGER NOT NULL CHECK (interval_minutes IN (1, 5, 15)),
          created_at TEXT NOT NULL
        ) STRICT;
        CREATE TABLE monitor_checks (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          monitor_id INTEGER NOT NULL REFERENCES monitors(id) ON DELETE CASCADE,
          checked_at TEXT NOT NULL, outcome TEXT NOT NULL CHECK (outcome IN ('healthy', 'unhealthy')),
          http_status INTEGER, elapsed_ms INTEGER NOT NULL CHECK (elapsed_ms >= 0), failure_reason TEXT
        ) STRICT;
        INSERT INTO monitors VALUES (1, 'https://example.com/', 1, '2026-01-01T00:00:00.000Z');
        INSERT INTO monitor_checks VALUES
          (1, 1, '2026-01-01T00:00:00.000Z', 'unhealthy', 503, 1, 'Legacy check'),
          (2, 1, '2026-01-01T00:01:00.000Z', 'unhealthy', 503, 1, 'Legacy check'),
          (3, 1, '2026-01-01T00:02:00.000Z', 'unhealthy', 503, 1, 'Legacy check');
      `);
      legacy.close();

      const check = (minute: number, outcome: 'healthy' | 'unhealthy' = 'unhealthy') => ({
        processingKey: `check-${minute}`,
        checkedAt: new Date(Date.UTC(2026, 0, 1, 0, minute)).toISOString(),
        outcome,
        httpStatus: outcome === 'healthy' ? 200 : 503,
        elapsedMs: 1,
        failureReason: null,
      });
      const reopen = () => {
        store?.close();
        store = undefined;
        return (store = new MonitorStore(path));
      };
      let current = reopen();
      expect(current.list()[0]).toMatchObject({
        consecutiveFailures: 0,
        openIncident: null,
        recentIncidents: [],
      });
      expect(current.list()[0]?.recentChecks.map(({ id }) => id)).toEqual([3, 2, 1]);
      expect(current.recordCheckIfMonitorExists(1, check(3))).toBe(true);
      expect(current.recordCheckIfMonitorExists(1, check(4))).toBe(true);

      current = reopen();
      expect(current.recordCheckIfMonitorExists(1, check(4))).toBe(false);
      expect(current.list()[0]).toMatchObject({ consecutiveFailures: 2, openIncident: null });
      expect(current.list()[0]?.recentChecks.map(({ id }) => id)).toEqual([5, 4, 3, 2, 1]);

      const migrationProbe = new DatabaseSync(path);
      try {
        migrationProbe.exec(`
          CREATE TRIGGER fail_incident_insert BEFORE INSERT ON monitor_incidents
          BEGIN
            SELECT RAISE(ABORT, 'simulated incident write failure');
          END;
        `);
        expect(() => current.recordCheckIfMonitorExists(1, check(5))).toThrow(
          'simulated incident write failure',
        );
        expect(current.list()[0]).toMatchObject({
          consecutiveFailures: 2,
          openIncident: null,
          latestCheck: { checkedAt: check(4).checkedAt },
        });
        migrationProbe.exec('DROP TRIGGER fail_incident_insert');
      } finally {
        migrationProbe.close();
      }

      expect(current.recordCheckIfMonitorExists(1, check(5))).toBe(true);
      const opened = current.list()[0]?.openIncident;
      expect(opened).toMatchObject({ openedAt: check(5).checkedAt, resolvedAt: null });
      expect(current.recordCheckIfMonitorExists(1, check(6))).toBe(true);
      current = reopen();
      expect(current.list()[0]).toMatchObject({
        consecutiveFailures: 4,
        openIncident: opened,
        recentIncidents: [opened],
      });

      expect(current.recordCheckIfMonitorExists(1, check(7, 'healthy'))).toBe(true);
      expect(current.recordCheckIfMonitorExists(1, check(7, 'healthy'))).toBe(false);
      current = reopen();
      expect(current.list()[0]).toMatchObject({
        consecutiveFailures: 0,
        openIncident: null,
        recentIncidents: [{ ...opened, resolvedAt: check(7).checkedAt, durationMs: 120_000 }],
      });
      expect(current.recordCheckIfMonitorExists(1, check(8))).toBe(true);
      expect(current.list()[0]).toMatchObject({ consecutiveFailures: 1, openIncident: null });
      expect(current.remove(1)).toBe(true);
    } finally {
      store?.close();
      rmSync(directory, { recursive: true, force: true });
    }
  });
});
