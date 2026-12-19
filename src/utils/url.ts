export function validateHttpUrl(value: unknown): string | null {
  if (typeof value !== 'string' || value.trim().length === 0) {
    return null;
  }

  const url = value.trim();

  try {
    const parsedUrl = new URL(url);
    const isHttpProtocol = parsedUrl.protocol === 'http:' || parsedUrl.protocol === 'https:';

    return isHttpProtocol && parsedUrl.hostname.length > 0 ? url : null;
  } catch {
    return null;
  }
}

export function normalizeUrl(url: string): string {
  const normalizedUrl = new URL(url);

  normalizedUrl.hash = '';

  return normalizedUrl.toString();
}

export function normalizeUrlForLogging(url: string): string {
  const normalizedUrl = new URL(normalizeUrl(url));
  const queryParameterNames = [...new Set(normalizedUrl.searchParams.keys())];

  normalizedUrl.username = '';
  normalizedUrl.password = '';
  normalizedUrl.search = '';

  for (const parameterName of queryParameterNames) {
    normalizedUrl.searchParams.append(parameterName, '[REDACTED]');
  }

  return normalizedUrl.toString();
}
