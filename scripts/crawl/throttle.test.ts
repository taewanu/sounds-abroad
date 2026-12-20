import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { createSpotifyThrottle, createThrottle } from './throttle';

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

test('runs the first call without scheduling any delay', async () => {
  const throttle = createThrottle();
  let resolved = false;
  const pending = throttle(async () => 'first').then((v) => {
    resolved = true;
    return v;
  });

  await vi.advanceTimersByTimeAsync(0);

  expect(resolved).toBe(true);
  expect(await pending).toBe('first');
});

test('delays the second call by exactly 3000ms (Apple 20/min ceiling)', async () => {
  const throttle = createThrottle();
  await throttle(async () => 'a');

  let resolved = false;
  const pending = throttle(async () => 'b').then((v) => {
    resolved = true;
    return v;
  });

  await vi.advanceTimersByTimeAsync(2999);
  expect(resolved).toBe(false);

  await vi.advanceTimersByTimeAsync(1);
  expect(resolved).toBe(true);
  expect(await pending).toBe('b');
});

test('skips the delay when natural elapsed time already meets the gap', async () => {
  const throttle = createThrottle();
  await throttle(async () => 'a');
  await vi.advanceTimersByTimeAsync(5000);

  let resolved = false;
  const pending = throttle(async () => 'b').then((v) => {
    resolved = true;
    return v;
  });

  await vi.advanceTimersByTimeAsync(0);

  expect(resolved).toBe(true);
  expect(await pending).toBe('b');
});

test('honors a custom gap, spacing the second call by the given interval', async () => {
  const throttle = createThrottle(500);
  await throttle(async () => 'a');

  let resolved = false;
  const pending = throttle(async () => 'b').then((v) => {
    resolved = true;
    return v;
  });

  await vi.advanceTimersByTimeAsync(499);
  expect(resolved).toBe(false);

  await vi.advanceTimersByTimeAsync(1);
  expect(resolved).toBe(true);
  expect(await pending).toBe('b');
});

test('the Spotify throttle spaces calls well under the 3000ms iTunes gap', async () => {
  const throttle = createSpotifyThrottle();
  await throttle(async () => 'a');

  let resolved = false;
  const pending = throttle(async () => 'b').then((v) => {
    resolved = true;
    return v;
  });

  // Far below the iTunes gap, so resolution calls fill its idle windows.
  await vi.advanceTimersByTimeAsync(1000);
  expect(resolved).toBe(true);
  expect(await pending).toBe('b');
});

test("passes the wrapped fn's resolved value through", async () => {
  const throttle = createThrottle();

  expect(await throttle(async () => 42)).toBe(42);
});

test('propagates errors thrown by the wrapped fn', async () => {
  const throttle = createThrottle();

  await expect(
    throttle(async () => {
      throw new Error('boom');
    }),
  ).rejects.toThrow('boom');
});

test('serializes concurrent calls — each reserves its slot synchronously', async () => {
  const throttle = createThrottle();
  // First call on a throttle doesn't wait. Use it here so the next two calls wait.
  await throttle(async () => 'first');

  let secondDone = false;
  let thirdDone = false;
  const secondCall = throttle(async () => {
    secondDone = true;
    return 'second';
  });
  const thirdCall = throttle(async () => {
    thirdDone = true;
    return 'third';
  });

  await vi.advanceTimersByTimeAsync(2999);
  expect(secondDone).toBe(false);
  expect(thirdDone).toBe(false);

  await vi.advanceTimersByTimeAsync(1); // t = +3000
  expect(secondDone).toBe(true);
  expect(thirdDone).toBe(false);

  await vi.advanceTimersByTimeAsync(2999);
  expect(thirdDone).toBe(false);

  await vi.advanceTimersByTimeAsync(1); // t = +6000
  expect(thirdDone).toBe(true);

  expect(await secondCall).toBe('second');
  expect(await thirdCall).toBe('third');
});

test('cancellation prevents a queued request from starting in its reserved slot', async () => {
  const controller = new AbortController();
  const throttle = createThrottle(500, controller.signal);
  await throttle(async () => 'first');
  const request = vi.fn(async () => 'queued');
  const queued = throttle(request).catch((error: unknown) => error);
  controller.abort();
  await vi.runAllTimersAsync();
  expect(await queued).toMatchObject({ name: 'AbortError' });
  expect(request).not.toHaveBeenCalled();
});
