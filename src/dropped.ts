// Retrying a fetch whose connection dropped, usually a kept-alive one the other
// end had already closed. fetch reports it as "fetch failed" with the socket
// error as its cause. Timeouts and HTTP error responses aren't retried.
const DROPPED = new Set(['EPIPE', 'ECONNRESET', 'UND_ERR_SOCKET']);

export const connectionDropped = (err: unknown): boolean =>
  err instanceof Error && DROPPED.has((err.cause as { code?: string } | undefined)?.code ?? '');

const MAX_RETRIES = 2;

// A dropped call may still have been received, so `fn` must be safe to run twice.
export async function retryDropped<T>(fn: () => Promise<T>): Promise<T> {
  for (let retries = 0; ; retries++) {
    try {
      return await fn();
    } catch (err) {
      if (retries >= MAX_RETRIES || !connectionDropped(err)) throw err;
    }
  }
}
