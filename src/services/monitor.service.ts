import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { env } from '../config/env.js';

export const monitorIntervals = [1, 5, 15] as const;
export const incidentDemoUrl = 'https://incident-demo.invalid/';

export type MonitorInterval = (typeof monitorIntervals)[number];

export interface SavedMonitor {
  id: number;
  url: string;
  intervalMinutes: MonitorInterval;
  createdAt: string;
  latestCheck: MonitorCheck | null;
  recentChecks: MonitorCheck[];
  consecutiveFailures: number;
  openIncident: MonitorIncident | null;
  recentIncidents: MonitorIncident[];
}

export interface MonitorCheck {
  id: number;
  checkedAt: string;
  outcome: 'healthy' | 'unhealthy';
  httpStatus: number | null;
  elapsedMs: number;
  failureReason: string | null;
}

export interface MonitorCheckInput {
  processingKey: string;
  checkedAt: string;
  outcome: MonitorCheck['outcome'];
  httpStatus: number | null;
  elapsedMs: number;
  failureReason: string | null;
}

export interface MonitorIncident {
  id: number;
  openedAt: string;
  resolvedAt: string | null;
  durationMs: number | null;
}

export class DuplicateMonitorError extends Error {
  constructor() {
    super('This URL is already saved as a monitor.');
    this.name = 'DuplicateMonitorError';
  }
}

function toMonitorCheck(row: Record<string, unknown>): MonitorCheck {
  const id = row['id'];
  const checkedAt = row['checkedAt'];
  const outcome = row['outcome'];
  const httpStatus = row['httpStatus'];
  const elapsedMs = row['elapsedMs'];
  const failureReason = row['failureReason'];

  if (
    typeof id !== 'number' ||
    typeof checkedAt !== 'string' ||
    (outcome !== 'healthy' && outcome !== 'unhealthy') ||
    (httpStatus !== null && typeof httpStatus !== 'number') ||
    typeof elapsedMs !== 'number' ||
    (failureReason !== null && typeof failureReason !== 'string')
  ) {
    throw new Error('Saved monitor check data is invalid.');
  }

  return {
    id,
    checkedAt,
    outcome,
    httpStatus,
    elapsedMs,
    failureReason,
  };
}

function toMonitorIncident(row: Record<string, unknown>): MonitorIncident {
  const id = row['id'];
  const openedAt = row['openedAt'];
  const resolvedAt = row['resolvedAt'];
  const durationMs = row['durationMs'];

  if (
    typeof id !== 'number' ||
    typeof openedAt !== 'string' ||
    (resolvedAt !== null && typeof resolvedAt !== 'string') ||
    (durationMs !== null && typeof durationMs !== 'number')
  ) {
    throw new Error('Saved monitor incident data is invalid.');
  }

  return {
    id,
    openedAt,
    resolvedAt,
    durationMs,
  };
}

function toSavedMonitor(
  row: Record<string, unknown>,
  recentChecks: MonitorCheck[] = [],
): SavedMonitor {
  const id = row['id'];
  const url = row['url'];
  const intervalMinutes = row['intervalMinutes'];
  const createdAt = row['createdAt'];

  if (
    typeof id !== 'number' ||
    typeof url !== 'string' ||
    !monitorIntervals.some((interval) => interval === intervalMinutes) ||
    typeof createdAt !== 'string'
  ) {
    throw new Error('Saved monitor data is invalid.');
  }

  return {
    id,
    url,
    intervalMinutes: intervalMinutes as MonitorInterval,
    createdAt,
    latestCheck: recentChecks[0] ?? null,
    recentChecks,
    consecutiveFailures: 0,
    openIncident: null,
    recentIncidents: [],
  };
}

export class MonitorStore {
  private readonly database: DatabaseSync;

  constructor(databasePath: string) {
    if (databasePath !== ':memory:') {
      mkdirSync(dirname(databasePath), { recursive: true });
    }

    this.database = new DatabaseSync(databasePath);
    this.database.exec(`
      PRAGMA foreign_keys = ON;

      CREATE TABLE IF NOT EXISTS monitors (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        url TEXT NOT NULL UNIQUE,
        interval_minutes INTEGER NOT NULL CHECK (interval_minutes IN (1, 5, 15)),
        created_at TEXT NOT NULL
      ) STRICT;

      CREATE TABLE IF NOT EXISTS monitor_checks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        monitor_id INTEGER NOT NULL REFERENCES monitors(id) ON DELETE CASCADE,
        checked_at TEXT NOT NULL,
        outcome TEXT NOT NULL CHECK (outcome IN ('healthy', 'unhealthy')),
        http_status INTEGER,
        elapsed_ms INTEGER NOT NULL CHECK (elapsed_ms >= 0),
        failure_reason TEXT
      ) STRICT;

      CREATE INDEX IF NOT EXISTS monitor_checks_monitor_time
      ON monitor_checks (monitor_id, checked_at DESC, id DESC);
    `);
    this.migrateSchema();
  }

  list(): SavedMonitor[] {
    const rows = this.database
      .prepare(
        `
          SELECT
            id,
            url,
            interval_minutes AS intervalMinutes,
            created_at AS createdAt
          FROM monitors
          ORDER BY id ASC
        `,
      )
      .all();

    return rows.map((row) => {
      const monitor = toSavedMonitor(row);
      const recentChecks = this.listRecentChecks(monitor.id);
      const incidentState = this.getIncidentState(monitor.id);

      return {
        ...monitor,
        latestCheck: recentChecks[0] ?? null,
        recentChecks,
        ...incidentState,
      };
    });
  }

  save(url: string, intervalMinutes: MonitorInterval): SavedMonitor {
    const result = this.database
      .prepare(
        `
          INSERT OR IGNORE INTO monitors (url, interval_minutes, created_at)
          VALUES (?, ?, ?)
        `,
      )
      .run(url, intervalMinutes, new Date().toISOString());

    if (Number(result.changes) === 0) {
      throw new DuplicateMonitorError();
    }

    const row = this.database
      .prepare(
        `
          SELECT
            id,
            url,
            interval_minutes AS intervalMinutes,
            created_at AS createdAt
          FROM monitors
          WHERE id = ?
        `,
      )
      .get(result.lastInsertRowid);

    if (row === undefined) {
      throw new Error('Saved monitor could not be read after creation.');
    }

    return toSavedMonitor(row);
  }

  listDue(nowMilliseconds: number): SavedMonitor[] {
    return this.list().filter((monitor) => {
      if (monitor.url === incidentDemoUrl) {
        return false;
      }

      if (monitor.latestCheck === null) {
        return true;
      }

      const lastCheckedAt = Date.parse(monitor.latestCheck.checkedAt);

      return (
        !Number.isFinite(lastCheckedAt) ||
        lastCheckedAt + monitor.intervalMinutes * 60_000 <= nowMilliseconds
      );
    });
  }

  recordCheckIfMonitorExists(monitorId: number, check: MonitorCheckInput): boolean {
    this.database.exec('BEGIN IMMEDIATE');

    try {
      const result = this.database
        .prepare(
          `
            INSERT INTO monitor_checks (
              monitor_id,
              processing_key,
              checked_at,
              outcome,
              http_status,
              elapsed_ms,
              failure_reason
            )
            SELECT id, ?, ?, ?, ?, ?, ?
            FROM monitors
            WHERE id = ?
            ON CONFLICT (processing_key) WHERE processing_key IS NOT NULL DO NOTHING
          `,
        )
        .run(
          check.processingKey,
          check.checkedAt,
          check.outcome,
          check.httpStatus,
          check.elapsedMs,
          check.failureReason?.slice(0, 160) ?? null,
          monitorId,
        );

      if (Number(result.changes) === 0) {
        this.database.exec('COMMIT');
        return false;
      }

      const checkId = Number(result.lastInsertRowid);

      if (check.outcome === 'unhealthy') {
        this.recordFailure(monitorId, checkId, check.checkedAt);
      } else {
        this.recordRecovery(monitorId, checkId, check.checkedAt);
      }

      this.database.exec('COMMIT');
      return true;
    } catch (error: unknown) {
      this.database.exec('ROLLBACK');
      throw error;
    }
  }

  private migrateSchema(): void {
    this.database.exec('BEGIN IMMEDIATE');

    try {
      const version = this.database.prepare('PRAGMA user_version').get()?.['user_version'];

      if (version === 1) {
        this.database.exec('COMMIT');
        return;
      }

      if (version !== 0) {
        throw new Error('Unsupported monitor database schema version.');
      }

      this.database.exec(`
        ALTER TABLE monitor_checks ADD COLUMN processing_key TEXT;

        CREATE UNIQUE INDEX monitor_checks_processing_key
        ON monitor_checks (processing_key)
        WHERE processing_key IS NOT NULL;

        CREATE TABLE monitor_incidents (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          monitor_id INTEGER NOT NULL REFERENCES monitors(id) ON DELETE CASCADE,
          opening_check_id INTEGER NOT NULL UNIQUE REFERENCES monitor_checks(id),
          closing_check_id INTEGER UNIQUE REFERENCES monitor_checks(id),
          opened_at TEXT NOT NULL,
          resolved_at TEXT,
          duration_ms INTEGER CHECK (duration_ms IS NULL OR duration_ms >= 0)
        ) STRICT;

        CREATE UNIQUE INDEX monitor_incidents_one_open
        ON monitor_incidents (monitor_id)
        WHERE resolved_at IS NULL;

        CREATE INDEX monitor_incidents_monitor_time
        ON monitor_incidents (monitor_id, opened_at DESC, id DESC);

        CREATE TABLE monitor_incident_state (
          monitor_id INTEGER PRIMARY KEY REFERENCES monitors(id) ON DELETE CASCADE,
          consecutive_failures INTEGER NOT NULL DEFAULT 0 CHECK (consecutive_failures >= 0)
        ) STRICT;

        PRAGMA user_version = 1;
      `);
      this.database.exec('COMMIT');
    } catch (error: unknown) {
      this.database.exec('ROLLBACK');
      throw error;
    }
  }

  private recordFailure(monitorId: number, checkId: number, checkedAt: string): void {
    this.database
      .prepare(
        `
          INSERT INTO monitor_incident_state (monitor_id, consecutive_failures)
          VALUES (?, 1)
          ON CONFLICT (monitor_id) DO UPDATE SET
            consecutive_failures = consecutive_failures + 1
        `,
      )
      .run(monitorId);

    const state = this.database
      .prepare(
        'SELECT consecutive_failures AS consecutiveFailures FROM monitor_incident_state WHERE monitor_id = ?',
      )
      .get(monitorId);

    if (state?.['consecutiveFailures'] !== 3) {
      return;
    }

    this.database
      .prepare(
        `
          INSERT INTO monitor_incidents (
            monitor_id,
            opening_check_id,
            opened_at
          )
          VALUES (?, ?, ?)
        `,
      )
      .run(monitorId, checkId, checkedAt);
  }

  private recordRecovery(monitorId: number, checkId: number, checkedAt: string): void {
    this.database
      .prepare(
        `
          INSERT INTO monitor_incident_state (monitor_id, consecutive_failures)
          VALUES (?, 0)
          ON CONFLICT (monitor_id) DO UPDATE SET consecutive_failures = 0
        `,
      )
      .run(monitorId);

    const openIncident = this.database
      .prepare(
        `
          SELECT id, opened_at AS openedAt
          FROM monitor_incidents
          WHERE monitor_id = ? AND resolved_at IS NULL
        `,
      )
      .get(monitorId);

    if (openIncident === undefined) {
      return;
    }

    const incidentId = openIncident['id'];
    const openedAt = openIncident['openedAt'];

    if (typeof incidentId !== 'number' || typeof openedAt !== 'string') {
      throw new Error('Open monitor incident data is invalid.');
    }

    const durationMs = Math.max(0, Date.parse(checkedAt) - Date.parse(openedAt));

    this.database
      .prepare(
        `
          UPDATE monitor_incidents
          SET closing_check_id = ?, resolved_at = ?, duration_ms = ?
          WHERE id = ? AND resolved_at IS NULL
        `,
      )
      .run(checkId, checkedAt, durationMs, incidentId);
  }

  private getIncidentState(monitorId: number): {
    consecutiveFailures: number;
    openIncident: MonitorIncident | null;
    recentIncidents: MonitorIncident[];
  } {
    const state = this.database
      .prepare(
        'SELECT consecutive_failures AS consecutiveFailures FROM monitor_incident_state WHERE monitor_id = ?',
      )
      .get(monitorId);
    const consecutiveFailures = state?.['consecutiveFailures'] ?? 0;

    if (typeof consecutiveFailures !== 'number') {
      throw new Error('Monitor incident state is invalid.');
    }

    const recentIncidents = this.database
      .prepare(
        `
          SELECT
            id,
            opened_at AS openedAt,
            resolved_at AS resolvedAt,
            duration_ms AS durationMs
          FROM monitor_incidents
          WHERE monitor_id = ?
          ORDER BY resolved_at IS NOT NULL, id DESC
          LIMIT 5
        `,
      )
      .all(monitorId)
      .map(toMonitorIncident);

    return {
      consecutiveFailures,
      openIncident: recentIncidents.find(({ resolvedAt }) => resolvedAt === null) ?? null,
      recentIncidents,
    };
  }

  private listRecentChecks(monitorId: number): MonitorCheck[] {
    const rows = this.database
      .prepare(
        `
          SELECT
            id,
            checked_at AS checkedAt,
            outcome,
            http_status AS httpStatus,
            elapsed_ms AS elapsedMs,
            failure_reason AS failureReason
          FROM monitor_checks
          WHERE monitor_id = ?
          ORDER BY checked_at DESC, id DESC
          LIMIT 5
        `,
      )
      .all(monitorId);

    return rows.map(toMonitorCheck);
  }

  remove(id: number): boolean {
    const result = this.database.prepare('DELETE FROM monitors WHERE id = ?').run(id);

    return Number(result.changes) > 0;
  }

  close(): void {
    this.database.close();
  }
}

let defaultMonitorStore: MonitorStore | undefined;

export function getMonitorStore(): MonitorStore {
  defaultMonitorStore ??= new MonitorStore(env.monitorDatabasePath);

  return defaultMonitorStore;
}

export function closeDefaultMonitorStore(): void {
  defaultMonitorStore?.close();
  defaultMonitorStore = undefined;
}
