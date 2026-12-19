import { request as requestHttp } from 'node:http';
import { request as requestHttps } from 'node:https';

import {
  OutboundRequestTimeoutError,
  runWithinOutboundTimeout,
} from './outbound-request.service.js';
import {
  assertPublicUrlDestination,
  BlockedDestinationError,
  createPublicLookup,
  resolveSystemAddresses,
  type AddressResolver,
} from './public-destination.service.js';

export interface MonitorHealthCheckResult {
  outcome: 'healthy' | 'unhealthy';
  httpStatus: number | null;
  elapsedMs: number;
  failureReason: string | null;
}

interface ResponseHeaders {
  statusCode: number;
  location: string | undefined;
}

type RequestHeaders = (
  url: URL,
  signal: AbortSignal,
  resolveAddresses: AddressResolver,
) => Promise<ResponseHeaders>;

interface MonitorHealthCheckerOptions {
  resolveAddresses?: AddressResolver;
  requestHeaders?: RequestHeaders;
  now?: () => number;
}

const redirectStatuses = new Set([301, 302, 303, 307, 308]);
const MAX_REDIRECTS = 5;
const MAX_FAILURE_REASON_LENGTH = 160;

class TooManyRedirectsError extends Error {
  constructor() {
    super('Too many redirects.');
    this.name = 'TooManyRedirectsError';
  }
}

async function requestResponseHeaders(
  url: URL,
  signal: AbortSignal,
  resolveAddresses: AddressResolver,
): Promise<ResponseHeaders> {
  const request = url.protocol === 'https:' ? requestHttps : requestHttp;

  return new Promise((resolve, reject) => {
    const clientRequest = request(
      url,
      {
        agent: false,
        headers: {
          accept: '*/*',
          connection: 'close',
          'user-agent': 'PagePulse-Monitor/1.0',
        },
        lookup: createPublicLookup(resolveAddresses),
        maxHeaderSize: 16 * 1024,
        method: 'GET',
        signal,
      },
      (response) => {
        const statusCode = response.statusCode ?? 0;
        const location = response.headers.location;

        response.destroy();
        resolve({ statusCode, location });
      },
    );

    clientRequest.once('error', reject);
    clientRequest.end();
  });
}

function shortFailureReason(error: unknown): string {
  let message = 'Request failed.';

  if (
    error instanceof OutboundRequestTimeoutError ||
    (error instanceof Error && error.name === 'AbortError')
  ) {
    message = 'Request timed out.';
  } else if (error instanceof BlockedDestinationError) {
    message = error.message;
  } else if (error instanceof TooManyRedirectsError) {
    message = error.message;
  }

  return message.slice(0, MAX_FAILURE_REASON_LENGTH);
}

export class MonitorHealthChecker {
  private readonly resolveAddresses: AddressResolver;
  private readonly requestHeaders: RequestHeaders;
  private readonly now: () => number;

  constructor(
    private readonly timeoutMilliseconds: number,
    options: MonitorHealthCheckerOptions = {},
  ) {
    this.resolveAddresses = options.resolveAddresses ?? resolveSystemAddresses;
    this.requestHeaders = options.requestHeaders ?? requestResponseHeaders;
    this.now = options.now ?? performance.now.bind(performance);
  }

  async check(url: string): Promise<MonitorHealthCheckResult> {
    const startedAt = this.now();

    try {
      const statusCode = await runWithinOutboundTimeout(
        this.timeoutMilliseconds,
        async (signal) => {
          let currentUrl = new URL(url);

          for (let redirectCount = 0; redirectCount <= MAX_REDIRECTS; redirectCount += 1) {
            await assertPublicUrlDestination(currentUrl, this.resolveAddresses);

            const response = await this.requestHeaders(currentUrl, signal, this.resolveAddresses);

            if (!redirectStatuses.has(response.statusCode) || response.location === undefined) {
              return response.statusCode;
            }

            if (redirectCount === MAX_REDIRECTS) {
              throw new TooManyRedirectsError();
            }

            currentUrl = new URL(response.location, currentUrl);
          }

          throw new TooManyRedirectsError();
        },
      );
      const healthy = statusCode >= 200 && statusCode < 300;

      return {
        outcome: healthy ? 'healthy' : 'unhealthy',
        httpStatus: statusCode,
        elapsedMs: Math.max(0, Math.round(this.now() - startedAt)),
        failureReason: healthy ? null : `HTTP status ${statusCode}.`,
      };
    } catch (error: unknown) {
      return {
        outcome: 'unhealthy',
        httpStatus: null,
        elapsedMs: Math.max(0, Math.round(this.now() - startedAt)),
        failureReason: shortFailureReason(error),
      };
    }
  }
}
