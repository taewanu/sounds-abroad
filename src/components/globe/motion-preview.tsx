'use client';

import { useEffect, useRef, useState } from 'react';

import { countryByCode } from '@/lib/country-code';
import { pickShuffleCountry } from '@/lib/fairness-draw';
import { globeChartStore } from '@/lib/globe-chart-store';
import { tourBridge } from '@/lib/tour-bridge';

import { prefersReducedMotion } from '../use-prefers-reduced-motion';
import { createMotionDetector } from './motion-detector';
import { listenForMotion } from './motion-events';
import { MotionPanel } from './motion-panel';
import { createMotionSpin, motionPreview } from './motion-spin';

type Phase = 'off' | 'starting' | 'calibrating' | 'active' | 'paused';

const initial = {
  phase: 'off' as Phase,
  speed: 0,
  verticalSpeed: 0,
  spinning: false,
  flicks: 0,
  canFlick: false,
  message: '',
};

export function MotionPreview({ onDismiss }: { onDismiss: () => void }) {
  const [display, setDisplay] = useState(initial);
  const cancel = useRef<(() => void) | null>(null);
  const controller = useRef<ReturnType<typeof createMotionSpin> | null>(null);
  const running = display.phase !== 'off';

  function stop(message = '') {
    motionPreview.frame = null;
    controller.current = null;
    cancel.current?.();
    cancel.current = null;
    setDisplay({ ...initial, message });
  }

  useEffect(() => {
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = () => {
      if (media.matches) stop('Motion preview is off with Reduce Motion.');
    };
    media.addEventListener('change', onChange);
    const unsubscribe = tourBridge.subscribe(({ globeStatus }) => {
      if (globeStatus !== 'ready') stop();
    });
    return () => {
      media.removeEventListener('change', onChange);
      unsubscribe();
      cancel.current?.();
      motionPreview.frame = null;
    };
  }, []);

  function enable() {
    if (prefersReducedMotion()) return stop('Motion preview is off with Reduce Motion.');
    if (tourBridge.getState().globeStatus !== 'ready')
      return stop('Globe unavailable. Try again when it loads.');
    if (!motionPreview.canStart?.())
      return stop('Wait until the map is visible and still, then tap Enable.');
    const detect = createMotionDetector();
    const spin = createMotionSpin((previous) => {
      const { visited, drawableCodes, selectedCountry } = globeChartStore.getState();
      const exclude = previous ?? selectedCountry;
      const code = pickShuffleCountry(visited, exclude ? [exclude] : [], drawableCodes);
      const country = countryByCode(code)!;
      return { code, az: (country.lon * Math.PI) / 180, el: (country.lat * Math.PI) / 180 };
    });
    controller.current = spin;
    let phase: Phase = 'starting';
    let canFlick = false;
    let elapsed = 0;
    let displayedFlicks = 0;
    setDisplay({ ...initial, phase });
    motionPreview.frame = (dt, origin) => {
      const frame = spin.advance(dt, origin);
      elapsed += dt;
      if (frame.flicks !== displayedFlicks || elapsed >= 0.1) {
        displayedFlicks = frame.flicks;
        elapsed = 0;
        const { speed, verticalSpeed, spinning, flicks, landed } = frame;
        setDisplay({
          phase: phase === 'active' && frame.paused ? 'paused' : phase,
          canFlick,
          speed,
          verticalSpeed,
          spinning,
          flicks,
          message: landed && !frame.paused ? 'Landed in ' + countryByCode(landed)?.name : '',
        });
      }
      return frame;
    };
    let calibrationStarted: number | undefined;
    cancel.current = listenForMotion((sample) => {
      const reading = detect(sample, spin.touchPaused);
      phase = reading.ready ? 'active' : 'calibrating';
      if (reading.ready) calibrationStarted = undefined;
      else {
        calibrationStarted ??= sample.time;
        if (sample.time - calibrationStarted >= 6000)
          return stop('Could not calibrate. Hold still and tap Enable.');
      }
      canFlick = sample.acceleration !== null;
      spin.steer(reading);
    }, stop);
  }

  const panel = (
    <MotionPanel {...display} onEnable={enable} onStop={() => stop()} onDismiss={onDismiss} />
  );
  if (!running)
    return <div className="pointer-events-none fixed inset-0 z-60 text-fg-1">{panel}</div>;
  return (
    <dialog
      aria-label="Test phone motion"
      ref={(node) => {
        if (node && !node.open) node.showModal();
      }}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        if (event.target === event.currentTarget && event.isTrusted)
          event.currentTarget.setPointerCapture(event.pointerId);
        controller.current?.touch(event.pointerId, true);
      }}
      onPointerUp={(event) => controller.current?.touch(event.pointerId, false)}
      onPointerCancel={(event) => controller.current?.touch(event.pointerId, false)}
      onLostPointerCapture={(event) => controller.current?.touch(event.pointerId, false)}
      onCancel={() => stop()}
      className="fixed inset-0 m-0 h-dvh max-h-none w-screen max-w-none touch-none bg-transparent text-fg-1 backdrop:bg-transparent"
    >
      {panel}
    </dialog>
  );
}
