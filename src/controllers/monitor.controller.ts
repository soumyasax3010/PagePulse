import { randomUUID } from 'node:crypto';

import type { Request, Response } from 'express';

import {
  DuplicateMonitorError,
  getMonitorStore,
  incidentDemoUrl,
  monitorIntervals,
  type MonitorInterval,
  type SavedMonitor,
} from '../services/monitor.service.js';
import { normalizeUrl, validateHttpUrl } from '../utils/url.js';

interface MonitorRequestBody {
  url?: unknown;
  intervalMinutes?: unknown;
}

interface DemoCheckRequestBody {
  outcome?: unknown;
}

interface MonitorSuccessResponse {
  success: true;
  data: SavedMonitor;
}

interface MonitorListResponse {
  success: true;
  data: SavedMonitor[];
}

interface MonitorRemoveResponse {
  success: true;
  data: {
    id: number;
  };
}

interface MonitorErrorResponse {
  success: false;
  error: {
    code:
      | 'INVALID_URL'
      | 'INVALID_INTERVAL'
      | 'INVALID_MONITOR_ID'
      | 'MONITOR_ALREADY_EXISTS'
      | 'MONITOR_NOT_FOUND'
      | 'INVALID_DEMO_OUTCOME'
      | 'DEMO_MONITOR_REQUIRED'
      | 'MONITOR_STORAGE_FAILED';
    message: string;
  };
}

function parseInterval(value: unknown): MonitorInterval | null {
  return monitorIntervals.find((interval) => interval === value) ?? null;
}

function sendStorageFailure(response: Response<MonitorErrorResponse>): void {
  response.status(500).json({
    success: false,
    error: {
      code: 'MONITOR_STORAGE_FAILED',
      message: 'Saved monitors are unavailable right now.',
    },
  });
}

function parseMonitorId(value: string): number | null {
  const id = Number(value);

  return Number.isSafeInteger(id) && id >= 1 ? id : null;
}

export function listMonitorsController(
  _request: Request,
  response: Response<MonitorListResponse | MonitorErrorResponse>,
): void {
  try {
    response.status(200).json({
      success: true,
      data: getMonitorStore().list(),
    });
  } catch {
    sendStorageFailure(response);
  }
}

export function saveMonitorController(
  request: Request<
    Record<string, never>,
    MonitorSuccessResponse | MonitorErrorResponse,
    MonitorRequestBody
  >,
  response: Response<MonitorSuccessResponse | MonitorErrorResponse>,
): void {
  const url = validateHttpUrl(request.body?.url);

  if (url === null) {
    response.status(400).json({
      success: false,
      error: {
        code: 'INVALID_URL',
        message: '"url" must be a valid absolute HTTP or HTTPS URL.',
      },
    });
    return;
  }

  const intervalMinutes = parseInterval(request.body?.intervalMinutes);

  if (intervalMinutes === null) {
    response.status(400).json({
      success: false,
      error: {
        code: 'INVALID_INTERVAL',
        message: '"intervalMinutes" must be one of: 1, 5, or 15.',
      },
    });
    return;
  }

  try {
    const monitor = getMonitorStore().save(normalizeUrl(url), intervalMinutes);

    response.status(201).json({
      success: true,
      data: monitor,
    });
  } catch (error: unknown) {
    if (error instanceof DuplicateMonitorError) {
      response.status(409).json({
        success: false,
        error: {
          code: 'MONITOR_ALREADY_EXISTS',
          message: error.message,
        },
      });
      return;
    }

    sendStorageFailure(response);
  }
}

export function removeMonitorController(
  request: Request<{ id: string }>,
  response: Response<MonitorRemoveResponse | MonitorErrorResponse>,
): void {
  const id = parseMonitorId(request.params.id);

  if (id === null) {
    response.status(400).json({
      success: false,
      error: {
        code: 'INVALID_MONITOR_ID',
        message: 'Monitor ID must be a positive integer.',
      },
    });
    return;
  }

  try {
    const removed = getMonitorStore().remove(id);

    if (!removed) {
      response.status(404).json({
        success: false,
        error: {
          code: 'MONITOR_NOT_FOUND',
          message: 'Saved monitor not found.',
        },
      });
      return;
    }

    response.status(200).json({
      success: true,
      data: { id },
    });
  } catch {
    sendStorageFailure(response);
  }
}

export function recordDemoCheckController(
  request: Request<
    { id: string },
    MonitorSuccessResponse | MonitorErrorResponse,
    DemoCheckRequestBody
  >,
  response: Response<MonitorSuccessResponse | MonitorErrorResponse>,
): void {
  const id = parseMonitorId(request.params.id);

  if (id === null) {
    response.status(400).json({
      success: false,
      error: {
        code: 'INVALID_MONITOR_ID',
        message: 'Monitor ID must be a positive integer.',
      },
    });
    return;
  }

  const outcome = request.body?.outcome;

  if (outcome !== 'healthy' && outcome !== 'unhealthy') {
    response.status(400).json({
      success: false,
      error: {
        code: 'INVALID_DEMO_OUTCOME',
        message: 'Demo outcome must be either healthy or unhealthy.',
      },
    });
    return;
  }

  try {
    const monitorStore = getMonitorStore();
    const demoMonitor = monitorStore.list().find((candidate) => candidate.id === id);

    if (demoMonitor?.url !== incidentDemoUrl) {
      response.status(404).json({
        success: false,
        error: {
          code: 'DEMO_MONITOR_REQUIRED',
          message: 'Synthetic results are available only for the incident demo monitor.',
        },
      });
      return;
    }

    const recorded = monitorStore.recordCheckIfMonitorExists(id, {
      processingKey: randomUUID(),
      checkedAt: new Date().toISOString(),
      outcome,
      httpStatus: outcome === 'healthy' ? 200 : 503,
      elapsedMs: 0,
      failureReason: outcome === 'healthy' ? null : 'Deterministic demo failure.',
    });

    if (!recorded) {
      response.status(404).json({
        success: false,
        error: {
          code: 'MONITOR_NOT_FOUND',
          message: 'Saved monitor not found.',
        },
      });
      return;
    }

    const monitor = monitorStore.list().find((candidate) => candidate.id === id);

    if (monitor === undefined) {
      response.status(404).json({
        success: false,
        error: {
          code: 'MONITOR_NOT_FOUND',
          message: 'Saved monitor not found.',
        },
      });
      return;
    }

    response.status(201).json({
      success: true,
      data: monitor,
    });
  } catch {
    sendStorageFailure(response);
  }
}
