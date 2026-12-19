export class OutboundRequestTimeoutError extends Error {
  constructor(timeoutMilliseconds: number) {
    super(`Outbound request exceeded the ${timeoutMilliseconds}ms time limit.`);
    this.name = 'OutboundRequestTimeoutError';
  }
}

export class ResponseBodyTooLargeError extends Error {
  constructor(maximumBytes: number) {
    super(`Response body exceeded the ${maximumBytes}-byte limit.`);
    this.name = 'ResponseBodyTooLargeError';
  }
}

export async function runWithinOutboundTimeout<T>(
  timeoutMilliseconds: number,
  operation: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const abortController = new AbortController();
  const timeoutError = new OutboundRequestTimeoutError(timeoutMilliseconds);
  let timeout: NodeJS.Timeout | undefined;

  const timeoutPromise = new Promise<never>((_resolve, reject) => {
    timeout = setTimeout(() => {
      abortController.abort(timeoutError);
      reject(timeoutError);
    }, timeoutMilliseconds);
  });

  try {
    return await Promise.race([
      Promise.resolve().then(() => operation(abortController.signal)),
      timeoutPromise,
    ]);
  } finally {
    if (timeout !== undefined) {
      clearTimeout(timeout);
    }
  }
}

export async function useResponseWithinTimeout<T>(
  input: Parameters<typeof fetch>[0],
  init: Parameters<typeof fetch>[1],
  timeoutMilliseconds: number,
  useResponse: (response: Response) => Promise<T>,
): Promise<T> {
  return runWithinOutboundTimeout(timeoutMilliseconds, async (signal) => {
    const response = await fetch(input, {
      ...init,
      signal,
    });

    return useResponse(response);
  });
}

export async function readResponseBodyWithLimit(
  response: Response,
  maximumBytes: number,
): Promise<string> {
  if (response.body === null) {
    return '';
  }

  const reader = (response.body as ReadableStream<Uint8Array>).getReader();
  const decoder = new TextDecoder();
  const decodedChunks: string[] = [];
  let bytesRead = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();

      if (done) {
        break;
      }

      bytesRead += value.byteLength;

      if (bytesRead > maximumBytes) {
        const error = new ResponseBodyTooLargeError(maximumBytes);

        await reader.cancel(error).catch(() => undefined);
        throw error;
      }

      decodedChunks.push(decoder.decode(value, { stream: true }));
    }

    decodedChunks.push(decoder.decode());

    return decodedChunks.join('');
  } catch (error: unknown) {
    await reader.cancel(error).catch(() => undefined);
    throw error;
  } finally {
    reader.releaseLock();
  }
}
