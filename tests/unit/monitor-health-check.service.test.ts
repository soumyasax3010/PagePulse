import { afterEach, describe, expect, it, vi } from 'vitest';

import { MonitorHealthChecker } from '../../src/services/monitor-health-check.service.js';

const publicResolver = vi.fn().mockResolvedValue([{ address: '93.184.216.34', family: 4 }]);

describe('MonitorHealthChecker', () => {
  afterEach(() => {
    vi.useRealTimers();
    publicResolver.mockClear();
  });

  it('records a final 2xx response as healthy', async () => {
    let now = 1_000;
    const requestHeaders = vi.fn(async () => {
      now = 1_125;

      return { statusCode: 204, location: undefined };
    });
    const checker = new MonitorHealthChecker(1_000, {
      resolveAddresses: publicResolver,
      requestHeaders,
      now: () => now,
    });

    await expect(checker.check('https://example.com')).resolves.toEqual({
      outcome: 'healthy',
      httpStatus: 204,
      elapsedMs: 125,
      failureReason: null,
    });
  });

  it('records a timeout as unhealthy', async () => {
    vi.useFakeTimers();

    let now = 2_000;
    const requestHeaders = vi.fn(
      (_url: URL, signal: AbortSignal) =>
        new Promise<never>((_resolve, reject) => {
          signal.addEventListener(
            'abort',
            () => {
              now = 2_500;
              const abortError = new Error('The request was aborted.');

              abortError.name = 'AbortError';
              reject(abortError);
            },
            { once: true },
          );
        }),
    );
    const checker = new MonitorHealthChecker(500, {
      resolveAddresses: publicResolver,
      requestHeaders,
      now: () => now,
    });
    const checkPromise = checker.check('https://example.com');

    await vi.advanceTimersByTimeAsync(500);

    await expect(checkPromise).resolves.toEqual({
      outcome: 'unhealthy',
      httpStatus: null,
      elapsedMs: 500,
      failureReason: 'Request timed out.',
    });
  });

  it('treats a final non-2xx response as unhealthy', async () => {
    const checker = new MonitorHealthChecker(1_000, {
      resolveAddresses: publicResolver,
      requestHeaders: vi.fn().mockResolvedValue({ statusCode: 503, location: undefined }),
      now: () => 1_000,
    });

    await expect(checker.check('https://example.com')).resolves.toMatchObject({
      outcome: 'unhealthy',
      httpStatus: 503,
      failureReason: 'HTTP status 503.',
    });
  });

  it('applies the destination policy again to a redirect', async () => {
    const requestHeaders = vi.fn().mockResolvedValue({
      statusCode: 302,
      location: 'http://127.0.0.1/private',
    });
    const checker = new MonitorHealthChecker(1_000, {
      resolveAddresses: publicResolver,
      requestHeaders,
      now: () => 1_000,
    });

    await expect(checker.check('https://example.com')).resolves.toMatchObject({
      outcome: 'unhealthy',
      httpStatus: null,
      failureReason: 'Destination is not public.',
    });
    expect(requestHeaders).toHaveBeenCalledOnce();
  });
});
