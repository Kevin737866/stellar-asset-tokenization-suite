import {
  DEFAULT_REQUEST_TIMEOUT_MS,
  RequestAbortedError,
  resolveRequestTimeout,
  validateRequestTimeout,
  withRequestOptions,
} from '../request';
import { InvalidParametersError, TimeoutError } from '../errors';

const never = () => new Promise<never>(() => undefined);

describe('request timeout configuration (Issue #391)', () => {
  it('uses DEFAULT_REQUEST_TIMEOUT_MS when no value is configured', () => {
    expect(resolveRequestTimeout(undefined)).toBe(DEFAULT_REQUEST_TIMEOUT_MS);
  });

  it('prefers the per-request timeout over the client default', () => {
    expect(resolveRequestTimeout(5_000, { timeoutMs: 1_000 })).toBe(1_000);
  });

  it('falls back to the client default when no per-request value is set', () => {
    expect(resolveRequestTimeout(5_000)).toBe(5_000);
  });

  it.each([0, -1, Number.NaN, Number.POSITIVE_INFINITY])(
    'rejects invalid timeout %p',
    (value) => {
      expect(() => validateRequestTimeout(value)).toThrow(InvalidParametersError);
    },
  );

  it('rejects an invalid per-request timeout before calling the request', async () => {
    const request = jest.fn(never);
    await expect(
      withRequestOptions(request, { timeoutMs: 0 }),
    ).rejects.toThrow(InvalidParametersError);
    expect(request).not.toHaveBeenCalled();
  });

  it('rejects with TimeoutError when the request takes too long', async () => {
    await expect(
      withRequestOptions(never, { timeoutMs: 10 }),
    ).rejects.toThrow(TimeoutError);
  });

  it('does not time out a request that finishes in time', async () => {
    await expect(
      withRequestOptions(async () => 'ok', { timeoutMs: 50 }),
    ).resolves.toBe('ok');
  });
});

describe('AbortSignal support for read-only requests (Issue #392)', () => {
  it('rejects immediately when the signal is already aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    const request = jest.fn(never);

    await expect(
      withRequestOptions(request, { signal: controller.signal, timeoutMs: 50 }),
    ).rejects.toThrow(RequestAbortedError);
    expect(request).not.toHaveBeenCalled();
  });

  it('aborts an in-flight request', async () => {
    const controller = new AbortController();
    const promise = withRequestOptions(never, {
      signal: controller.signal,
      timeoutMs: 5_000,
    });

    controller.abort();

    await expect(promise).rejects.toThrow(RequestAbortedError);
  });

  it('resolves normally when the signal is not aborted', async () => {
    const controller = new AbortController();
    await expect(
      withRequestOptions(async () => 42, {
        signal: controller.signal,
        timeoutMs: 50,
      }),
    ).resolves.toBe(42);
  });

  it('ignores an abort that arrives after the request already resolved', async () => {
    const controller = new AbortController();
    await expect(
      withRequestOptions(async () => 'done', {
        signal: controller.signal,
        timeoutMs: 50,
      }),
    ).resolves.toBe('done');

    // Must not throw or change the settled result.
    expect(() => controller.abort()).not.toThrow();
  });

  it('propagates request failures unchanged', async () => {
    const failure = new Error('network down');
    await expect(
      withRequestOptions(async () => {
        throw failure;
      }),
    ).rejects.toBe(failure);
  });
});
