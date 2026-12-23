import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { createMotionDetector } from './motion-detector';
import { listenForMotion } from './motion-events';

const gravity = { x: 0, y: -6, z: 8 };
const still = { x: 0, y: 0, z: 0 };
const onSample = vi.fn();
const onStop = vi.fn();
let cleanup: () => void;

function emit(
  accelerationIncludingGravity: DeviceMotionEventAcceleration | null = gravity,
  acceleration: DeviceMotionEventAcceleration | null = null,
  timeStamp = performance.now(),
) {
  const event = new Event('devicemotion');
  Object.defineProperty(event, 'timeStamp', { value: timeStamp });
  window.dispatchEvent(Object.assign(event, { accelerationIncludingGravity, acceleration }));
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('isSecureContext', true);
  vi.stubGlobal('DeviceMotionEvent', Event);
  vi.stubGlobal('screen', { orientation: Object.assign(new EventTarget(), { angle: 90 }) });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

test('requests access on the tap and only forwards readings after permission', async () => {
  const requestPermission = vi.fn().mockResolvedValue('granted');
  vi.stubGlobal('DeviceMotionEvent', { requestPermission });
  cleanup = listenForMotion(onSample, onStop);
  expect(requestPermission).toHaveBeenCalledOnce();
  emit();
  expect(onSample).not.toHaveBeenCalled();

  await Promise.resolve();
  emit(gravity, still);
  expect(onSample).toHaveBeenCalledExactlyOnceWith({
    time: performance.now(),
    angle: 90,
    gravity,
    acceleration: still,
  });
  cleanup();
  emit();
  expect(onSample).toHaveBeenCalledOnce();
  expect(onStop).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
});

test('tilt remains usable with missing or invalid linear acceleration', () => {
  vi.stubGlobal('screen', {});
  vi.stubGlobal('orientation', -90);
  cleanup = listenForMotion(onSample, onStop);
  emit();
  emit(gravity, { ...still, x: null });
  emit(gravity, { ...still, y: Infinity });
  expect(onSample).toHaveBeenCalledTimes(3);
  for (const [sample] of onSample.mock.calls) {
    expect(sample).toMatchObject({ angle: 270, gravity, acceleration: null });
  }
});

test.each(['denied', 'rejected', 'thrown', 'insecure', 'unsupported'])(
  'leaves no subscription when motion is %s',
  async (failure) => {
    const requestPermission = vi.fn(() => {
      if (failure === 'thrown') throw new Error();
      if (failure === 'rejected') return Promise.reject(new Error());
      return Promise.resolve('denied');
    });
    vi.stubGlobal(
      'DeviceMotionEvent',
      failure === 'unsupported' ? undefined : { requestPermission },
    );
    vi.stubGlobal('isSecureContext', failure !== 'insecure');
    cleanup = listenForMotion(onSample, onStop);
    await Promise.resolve();
    expect(requestPermission).toHaveBeenCalledTimes(
      failure === 'insecure' || failure === 'unsupported' ? 0 : 1,
    );
    emit();
    expect(onStop).toHaveBeenCalledExactlyOnceWith(expect.any(String));
    expect(onSample).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  },
);

test.each(['stop', 'timeout', 'pagehide'])('ignores late permission after %s', async (reason) => {
  let grant!: (value: string) => void;
  const permission = new Promise<string>((resolve) => {
    grant = resolve;
  });
  vi.stubGlobal('DeviceMotionEvent', { requestPermission: () => permission });
  cleanup = listenForMotion(onSample, onStop);
  if (reason === 'stop') cleanup();
  if (reason === 'timeout') vi.advanceTimersByTime(20_000);
  if (reason === 'pagehide') window.dispatchEvent(new Event('pagehide'));
  grant('granted');
  await permission;
  emit();
  expect(onStop).toHaveBeenCalledTimes(reason === 'stop' ? 0 : 1);
  expect(onSample).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
});

test('invalid gravity never starts motion or keeps the subscription alive', () => {
  cleanup = listenForMotion(onSample, onStop);
  for (const invalid of [null, still, { ...gravity, x: null }, { ...gravity, z: NaN }]) {
    vi.advanceTimersByTime(500);
    emit(invalid, still);
  }
  vi.advanceTimersByTime(600);
  emit();
  expect(onSample).not.toHaveBeenCalled();
  expect(onStop).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
});

test('only fresh readings keep motion active', () => {
  cleanup = listenForMotion(onSample, onStop);
  for (let i = 0; i < 30; i++) {
    vi.advanceTimersByTime(100);
    emit();
  }
  expect(onSample).toHaveBeenCalledTimes(30);
  vi.advanceTimersByTime(200);
  emit(null);
  vi.advanceTimersByTime(200);
  expect(onStop).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
});

test.each(['visibilitychange', 'pagehide', 'change', 'orientationchange'])(
  'stops once on %s and discards further motion',
  (event) => {
    cleanup = listenForMotion(onSample, onStop);
    emit();
    if (event === 'visibilitychange') {
      vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
      document.dispatchEvent(new Event(event));
    } else if (event === 'change') {
      screen.orientation.dispatchEvent(new Event(event));
    } else {
      window.dispatchEvent(new Event(event));
    }
    emit();
    window.dispatchEvent(new Event('pagehide'));
    expect(onSample).toHaveBeenCalledOnce();
    expect(onStop).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  },
);

test('drops readings in a new orientation before the rotation event arrives', () => {
  cleanup = listenForMotion(onSample, onStop);
  Object.assign(screen.orientation, { angle: 180 });
  emit();
  expect(onSample).not.toHaveBeenCalled();
  expect(onStop).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
});

test('batched readings preserve the timing of each reversal', () => {
  const detect = createMotionDetector();
  const launches: number[] = [];
  cleanup = listenForMotion((sample) => {
    const { flick } = detect(sample);
    if (flick) launches.push(flick);
  }, onStop);

  for (let i = 1; i <= 100; i++) {
    if (i % 5 === 1) vi.advanceTimersByTime(100);
    const y = i <= 20 ? 0 : -6 * Math.sin((Math.PI * (i - 20)) / 10);
    emit({ ...gravity, y: gravity.y + y }, { ...still, y }, i * 20);
  }
  expect(launches).toEqual([1, -1, 1, -1, 1, -1]);
});

test('a missing gravity reading breaks a sideways push before it can launch', () => {
  const detect = createMotionDetector();
  const read = vi.fn(detect);
  cleanup = listenForMotion(read, onStop);
  for (let i = 0; i <= 20; i++) {
    vi.advanceTimersByTime(20);
    emit(gravity, still);
  }
  expect(read).toHaveLastReturnedWith({ ready: true, tilt: 0, pitch: 0, flick: 0, quiet: true });

  const push = { ...still, y: -7 };
  const moving = { ...gravity, y: gravity.y + push.y };
  for (const value of [moving, null, moving]) {
    vi.advanceTimersByTime(20);
    emit(value, push);
  }
  expect(read).toHaveLastReturnedWith({ ready: true, tilt: 0, pitch: 0, flick: 0, quiet: false });
  expect(onStop).not.toHaveBeenCalled();
});

test.each(['startup', 'streaming'])(
  'implausible gravity leaves the %s deadline intact',
  (phase) => {
    const started = phase === 'streaming';
    cleanup = listenForMotion(onSample, onStop);
    if (started) emit();
    for (let i = 0; i < (started ? 3 : 26); i++) {
      vi.advanceTimersByTime(100);
      emit({ ...still, z: 1 });
    }
    expect(onStop).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  },
);
