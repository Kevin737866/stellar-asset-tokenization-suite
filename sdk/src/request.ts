import { InvalidParametersError, RWASDKError, TimeoutError } from './errors';
import { ErrorCode } from './types';

/**
 * Default timeout, in milliseconds, applied to read-only SDK requests that do
 * not carry their own timeout (Issue #391).
 */
export const DEFAULT_REQUEST_TIMEOUT_MS = 30_000;

/**
 * Options accepted by every read-only SDK request (Issues #391, #392).
 *
 * Both fields are optional:
 * - `timeoutMs` overrides the client's default request timeout.
 * - `signal` lets the caller abort the request. When it fires, the pending
 *   promise rejects with {@link RequestAbortedError} and a later result from
 *   the underlying request is ignored.
 */
export interface RequestOptions {
  /** Maximum time to wait for the request, in milliseconds. */
  timeoutMs?: number;
  /** Caller-owned abort signal. The request is abandoned when it fires. */
  signal?: AbortSignal;
}

/**
 * Raised when a caller aborts a read-only request through `RequestOptions.signal`.
 */
export class RequestAbortedError extends RWASDKError {
  constructor(message = 'Request aborted by caller') {
    super(ErrorCode.REQUEST_ABORTED, message);
    this.name = 'RequestAbortedError';
  }
}

/**
 * Validate a request timeout value.
 *
 * @throws {InvalidParametersError} when the value is not a positive, finite number.
 */
export function validateRequestTimeout(timeoutMs: unknown): number {
  if (
    typeof timeoutMs !== 'number' ||
    !Number.isFinite(timeoutMs) ||
    timeoutMs <= 0
  ) {
    throw new InvalidParametersError(
      'timeoutMs must be a positive finite number of milliseconds'
    );
  }
  return timeoutMs;
}

/**
 * Resolve the effective timeout for one request: the per-call value wins over
 * the client default, which wins over {@link DEFAULT_REQUEST_TIMEOUT_MS}.
 */
export function resolveRequestTimeout(
  defaultTimeoutMs?: number,
  options: RequestOptions = {}
): number {
  const timeoutMs =
    options.timeoutMs ?? defaultTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
  return validateRequestTimeout(timeoutMs);
}

/**
 * Run a read-only request with a shared timeout and optional `AbortSignal`.
 *
 * The helper does not change the request itself. It settles the returned
 * promise exactly once: on success, on failure, on timeout
 * ({@link TimeoutError}), or on abort ({@link RequestAbortedError}). This keeps
 * callers from waiting forever and makes cancellation predictable.
 */
export async function withRequestOptions<T>(
  request: () => T | Promise<T>,
  options: RequestOptions = {},
  defaultTimeoutMs?: number
): Promise<T> {
  const timeoutMs = resolveRequestTimeout(defaultTimeoutMs, options);
  const { signal } = options;

  if (signal?.aborted) {
    throw new RequestAbortedError('Request aborted before it started');
  }

  return new Promise<T>((resolve, reject) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const cleanup = () => {
      if (timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
      }
      if (signal && typeof signal.removeEventListener === 'function') {
        signal.removeEventListener('abort', onAbort);
      }
    };

    const settle = (fn: (value: any) => void, value: any) => {
      if (settled) return;
      settled = true;
      cleanup();
      fn(value);
    };

    const onAbort = () => {
      settle(reject, new RequestAbortedError());
    };

    timer = setTimeout(() => {
      settle(reject, new TimeoutError(`Request timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    if (signal && typeof signal.addEventListener === 'function') {
      signal.addEventListener('abort', onAbort);
    }

    Promise.resolve()
      .then(() => request())
      .then(
        (value) => settle(resolve, value),
        (error) => settle(reject, error)
      );
  });
}
