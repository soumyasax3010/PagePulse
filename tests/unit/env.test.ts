import { beforeEach, describe, expect, it, vi } from 'vitest';

const environmentVariables = [
  'PORT',
  'HOST',
  'NODE_ENV',
  'CACHE_TTL_SECONDS',
  'RATE_LIMIT_MAX_REQUESTS',
  'RATE_LIMIT_WINDOW_SECONDS',
  'OUTBOUND_REQUEST_TIMEOUT_MS',
  'OUTBOUND_RESPONSE_BODY_MAX_BYTES',
  'SAVED_MONITORS_ENABLED',
  'MONITOR_DATABASE_PATH',
  'MONITOR_SCHEDULER_TICK_MS',
  'MONITOR_MAX_CONCURRENT_CHECKS',
] as const;

async function loadEnvironment() {
  const { env } = await import('../../src/config/env.js');

  return env;
}

describe('environment configuration', () => {
  beforeEach(() => {
    vi.resetModules();

    for (const variable of environmentVariables) {
      vi.stubEnv(variable, undefined);
    }
  });

  it('provides production-compatible defaults', async () => {
    await expect(loadEnvironment()).resolves.toEqual({
      nodeEnv: 'development',
      host: '0.0.0.0',
      port: 3000,
      cacheTtlSeconds: 300,
      rateLimitMaxRequests: 30,
      rateLimitWindowSeconds: 60,
      outboundRequestTimeoutMs: 10_000,
      outboundResponseBodyMaxBytes: 2_097_152,
      savedMonitorsEnabled: true,
      monitorDatabasePath: 'data/pagepulse.sqlite',
      monitorSchedulerTickMs: 5_000,
      monitorMaxConcurrentChecks: 3,
    });
  });

  it('parses valid configured values', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('HOST', '::1');
    vi.stubEnv('PORT', '10000');
    vi.stubEnv('CACHE_TTL_SECONDS', '600');
    vi.stubEnv('RATE_LIMIT_MAX_REQUESTS', '50');
    vi.stubEnv('RATE_LIMIT_WINDOW_SECONDS', '120');
    vi.stubEnv('OUTBOUND_REQUEST_TIMEOUT_MS', '5000');
    vi.stubEnv('OUTBOUND_RESPONSE_BODY_MAX_BYTES', '1048576');
    vi.stubEnv('SAVED_MONITORS_ENABLED', 'true');
    vi.stubEnv('MONITOR_DATABASE_PATH', 'storage/monitors.sqlite');
    vi.stubEnv('MONITOR_SCHEDULER_TICK_MS', '2000');
    vi.stubEnv('MONITOR_MAX_CONCURRENT_CHECKS', '4');

    await expect(loadEnvironment()).resolves.toEqual({
      nodeEnv: 'production',
      host: '::1',
      port: 10000,
      cacheTtlSeconds: 600,
      rateLimitMaxRequests: 50,
      rateLimitWindowSeconds: 120,
      outboundRequestTimeoutMs: 5000,
      outboundResponseBodyMaxBytes: 1_048_576,
      savedMonitorsEnabled: true,
      monitorDatabasePath: 'storage/monitors.sqlite',
      monitorSchedulerTickMs: 2000,
      monitorMaxConcurrentChecks: 4,
    });
  });

  it('disables saved monitors by default in production', async () => {
    vi.stubEnv('NODE_ENV', 'production');

    await expect(loadEnvironment()).resolves.toMatchObject({
      savedMonitorsEnabled: false,
      monitorDatabasePath: 'data/pagepulse.sqlite',
    });
  });

  it.each([
    ['NODE_ENV', 'staging', 'NODE_ENV must be one of'],
    ['HOST', 'not a host', 'HOST must be a valid IP address or hostname'],
    ['PORT', '0', 'PORT must be an integer between 1 and 65535'],
    ['CACHE_TTL_SECONDS', '0', 'CACHE_TTL_SECONDS must be a positive integer'],
    ['RATE_LIMIT_MAX_REQUESTS', '-1', 'RATE_LIMIT_MAX_REQUESTS must be a positive integer'],
    ['RATE_LIMIT_WINDOW_SECONDS', '1.5', 'RATE_LIMIT_WINDOW_SECONDS must be a positive integer'],
    ['OUTBOUND_REQUEST_TIMEOUT_MS', '0', 'OUTBOUND_REQUEST_TIMEOUT_MS must be a positive integer'],
    [
      'OUTBOUND_RESPONSE_BODY_MAX_BYTES',
      '-1',
      'OUTBOUND_RESPONSE_BODY_MAX_BYTES must be a positive integer',
    ],
    ['SAVED_MONITORS_ENABLED', 'yes', 'SAVED_MONITORS_ENABLED must be either true or false'],
    ['MONITOR_DATABASE_PATH', '   ', 'MONITOR_DATABASE_PATH must not be empty'],
    ['MONITOR_SCHEDULER_TICK_MS', '0', 'MONITOR_SCHEDULER_TICK_MS must be a positive integer'],
    [
      'MONITOR_MAX_CONCURRENT_CHECKS',
      '1.5',
      'MONITOR_MAX_CONCURRENT_CHECKS must be a positive integer',
    ],
  ])('rejects invalid %s values', async (name, value, message) => {
    vi.stubEnv(name, value);

    await expect(loadEnvironment()).rejects.toThrow(message);
  });
});
