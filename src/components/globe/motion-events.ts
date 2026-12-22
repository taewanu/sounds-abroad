import { measuredGravity, type MotionSample, STALE_MS } from './motion-detector';

const PERMISSION_TIMEOUT_MS = 15_000;
const FIRST_READING_TIMEOUT_MS = 2_500;

function screenAngle() {
  return ((screen.orientation?.angle ?? window.orientation) + 360) % 360;
}

function vector(value: DeviceMotionEventAcceleration | null) {
  if (!value) return null;
  const { x, y, z } = value;
  if (x === null || y === null || z === null || ![x, y, z].every(Number.isFinite)) return null;
  return { x, y, z };
}

export function listenForMotion(
  onSample: (sample: MotionSample) => void,
  onStop: (reason: string) => void,
): () => void {
  const controller = new AbortController();
  const { signal } = controller;
  let receiving = false;
  let timer: number | undefined;

  function cleanup() {
    controller.abort();
    window.clearTimeout(timer);
  }

  function stop(reason: string) {
    if (signal.aborted) return;
    cleanup();
    onStop(reason);
  }

  function setDeadline(ms: number, reason: string) {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => stop(reason), ms);
  }

  const motion = window.DeviceMotionEvent as typeof DeviceMotionEvent & {
    requestPermission?: () => Promise<PermissionState>;
  };
  const angle = screenAngle();
  if (!window.isSecureContext || !motion || !Number.isFinite(angle)) {
    stop('Motion is unavailable here. Use touch instead.');
    return cleanup;
  }

  const interrupt = () => stop('Motion stopped. Tap Enable to restart.');
  window.addEventListener('pagehide', interrupt, { signal });
  window.addEventListener('orientationchange', interrupt, { signal });
  screen.orientation?.addEventListener('change', interrupt, { signal });
  document.addEventListener(
    'visibilitychange',
    () => {
      if (document.hidden) interrupt();
    },
    { signal },
  );

  function read(event: DeviceMotionEvent) {
    if (document.hidden || screenAngle() !== angle) return interrupt();
    const sample = {
      time: performance.now(),
      angle,
      gravity: vector(event.accelerationIncludingGravity),
      acceleration: vector(event.acceleration),
    };
    if (measuredGravity(sample)) {
      receiving = true;
      setDeadline(STALE_MS, 'Motion readings stopped. Tap Enable to retry.');
    } else {
      if (!receiving) return;
      receiving = false;
    }
    onSample(sample);
  }

  async function start() {
    if (document.hidden) return interrupt();
    if (typeof motion.requestPermission === 'function') {
      setDeadline(PERMISSION_TIMEOUT_MS, 'Motion request timed out. Tap Enable to retry.');
      const denied = 'Motion access was denied. Use touch instead.';
      try {
        if ((await motion.requestPermission()) !== 'granted') return stop(denied);
      } catch {
        return stop(denied);
      }
      if (signal.aborted) return;
    }
    setDeadline(FIRST_READING_TIMEOUT_MS, 'No motion readings. Use touch instead.');
    window.addEventListener('devicemotion', read, { signal });
  }

  void start();
  return cleanup;
}
