import { env } from '../config/env.js';
import { useResponseWithinTimeout } from './outbound-request.service.js';

export interface SiteResourceStatus {
  robotsTxtExists: boolean;
  sitemapExists: boolean;
}

const probeHeaders = {
  accept: '*/*',
  'user-agent': 'PagePulse/1.0',
};

async function cancelResponseBody(response: Response): Promise<void> {
  await response.body?.cancel().catch(() => undefined);
}

async function resourceExists(url: string): Promise<boolean> {
  try {
    const headResult = await useResponseWithinTimeout(
      url,
      {
        method: 'HEAD',
        redirect: 'follow',
        headers: probeHeaders,
      },
      env.outboundRequestTimeoutMs,
      async (response) => {
        const result = {
          shouldFallbackToGet: response.status === 405 || response.status === 501,
          exists: response.ok,
        };

        await cancelResponseBody(response);

        return result;
      },
    );

    if (!headResult.shouldFallbackToGet) {
      return headResult.exists;
    }

    return await useResponseWithinTimeout(
      url,
      {
        method: 'GET',
        redirect: 'follow',
        headers: {
          ...probeHeaders,
          range: 'bytes=0-0',
        },
      },
      env.outboundRequestTimeoutMs,
      async (response) => {
        const exists = response.ok;

        await cancelResponseBody(response);

        return exists;
      },
    );
  } catch {
    return false;
  }
}

export async function checkSiteResources(pageUrl: string): Promise<SiteResourceStatus> {
  const robotsTxtUrl = new URL('/robots.txt', pageUrl).toString();
  const sitemapUrl = new URL('/sitemap.xml', pageUrl).toString();
  const [robotsTxtExists, sitemapExists] = await Promise.all([
    resourceExists(robotsTxtUrl),
    resourceExists(sitemapUrl),
  ]);

  return {
    robotsTxtExists,
    sitemapExists,
  };
}
