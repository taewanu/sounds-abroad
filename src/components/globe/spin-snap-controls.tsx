'use client';

import { useFrame, useThree } from '@react-three/fiber';
import { type RefObject, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

import {
  type HoverPointer,
  type PickNamedCountry,
  isHoverMove,
  isPrimaryClick,
} from './hover-pointer';
import { tuning } from './phone-tuning';
import {
  centredAt,
  measuringRelease,
  type Emphasis,
  emphasisOf,
  type GestureCommand,
  type GestureConfig,
  type GestureEvent,
  type SettleOrigin,
  initGestureState,
  reduce,
  REST,
  sameEmphasis,
} from './spin-gesture';

const RADIUS = 3.5;

interface SpinSnapControlsProps extends GestureConfig {
  initialCode: string;
  targetCode: string | null;
  previewCode?: string | null;
  onSettle: (code: string, changed: boolean, viaTap: boolean, origin: SettleOrigin) => void;
  onEmphasisChange: (emphasis: Emphasis) => void;
  pickRef: RefObject<PickNamedCountry | null>;
  hoverRef: RefObject<HoverPointer>;
}

export function SpinSnapControls({
  initialCode,
  targetCode,
  previewCode = null,
  onSettle,
  onEmphasisChange,
  pickRef,
  hoverRef,
  ...config
}: SpinSnapControlsProps) {
  const { reducedMotion, readMode } = config;
  const camera = useThree((s) => s.camera);
  const gl = useThree((s) => s.gl);

  const configRef = useRef(config);
  const onSettleRef = useRef(onSettle);
  const onEmphasisChangeRef = useRef(onEmphasisChange);

  const [initialSim] = useState(() => initGestureState(initialCode));
  const sim = useRef(initialSim);
  const emphasis = useRef<Emphasis>(REST);

  const applyCamera = () => {
    const s = sim.current;
    camera.position.set(
      RADIUS * Math.cos(s.el) * Math.sin(s.az),
      RADIUS * Math.sin(s.el),
      RADIUS * Math.cos(s.el) * Math.cos(s.az),
    );
    camera.lookAt(0, 0, 0);
  };

  const runCommand = useCallback((command: GestureCommand, el: HTMLCanvasElement) => {
    switch (command.kind) {
      case 'settle':
        onSettleRef.current(command.code, command.changed, command.viaTap, command.origin);
        break;
      case 'capturePointer':
        el.setPointerCapture?.(command.id);
        break;
      case 'releasePointer':
        el.releasePointerCapture?.(command.id);
        break;
    }
  }, []);

  const dispatch = useCallback(
    (event: GestureEvent) => {
      const el = gl.domElement;
      const { state, commands, releaseSpeed } = reduce(sim.current, event, configRef.current);
      sim.current = state;
      hoverRef.current = state.hover;
      for (const command of commands) runCommand(command, el);
      const { active, lastRelease } = tuning.getState();
      const measure = measuringRelease(configRef.current);
      if (
        lastRelease &&
        event.type === 'pointerDown' &&
        commands.some((c) => c.kind === 'capturePointer')
      ) {
        tuning.setState({ lastRelease: null });
      }
      if (
        active &&
        event.type === 'pointerUp' &&
        commands.some((c) => c.kind === 'releasePointer')
      ) {
        tuning.setState({
          lastRelease:
            releaseSpeed === undefined
              ? null
              : { speed: releaseSpeed, probe: measure && state.mode === 'fling' },
        });
      }
      const next: Emphasis =
        measure && state.mode === 'fling'
          ? { kind: 'promise', code: centredAt(state, configRef.current).code }
          : emphasisOf(state);
      if (!sameEmphasis(next, emphasis.current)) {
        emphasis.current = next;
        onEmphasisChangeRef.current(next);
      }
    },
    [gl, runCommand, hoverRef],
  );

  // A held drag can acquire outlines without another pointer move.
  useLayoutEffect(() => {
    const indexChanged = configRef.current.countryIndex !== config.countryIndex;
    configRef.current = config;
    onSettleRef.current = onSettle;
    onEmphasisChangeRef.current = onEmphasisChange;
    if (indexChanged) dispatch({ type: 'outlinesReady' });
  });

  useEffect(() => {
    dispatch({ type: 'externalSelect', code: targetCode });
  }, [targetCode, dispatch]);

  useEffect(() => {
    dispatch({ type: 'cameraPreview', code: reducedMotion || readMode ? null : previewCode });
  }, [previewCode, reducedMotion, readMode, dispatch]);

  useEffect(() => {
    const el = gl.domElement;

    const onDown = (e: PointerEvent) => {
      dispatch({
        type: 'pointerDown',
        id: e.pointerId,
        x: e.clientX,
        y: e.clientY,
        t: e.timeStamp,
        pointerType: e.pointerType,
        button: e.button,
        named: isPrimaryClick(e) && pickRef.current ? pickRef.current(e.clientX, e.clientY) : null,
      });
    };

    const onMove = (e: PointerEvent) => {
      if (isHoverMove(e)) {
        dispatch({
          type: 'hover',
          id: e.pointerId,
          pointerType: e.pointerType,
          x: e.clientX,
          y: e.clientY,
        });
        return;
      }
      dispatch({
        type: 'pointerMove',
        id: e.pointerId,
        x: e.clientX,
        y: e.clientY,
        t: e.timeStamp,
      });
    };

    const onUp = (e: PointerEvent) => {
      const rect = el.getBoundingClientRect();
      dispatch({
        type: 'pointerUp',
        id: e.pointerId,
        x: e.clientX,
        y: e.clientY,
        t: e.timeStamp,
        side: e.clientX - rect.left < rect.width / 2 ? 'left' : 'right',
      });
    };

    const onContextMenu = (e: MouseEvent) => {
      if (sim.current.activePointerId !== null) e.preventDefault();
    };

    const onCancel = (e: PointerEvent) => {
      dispatch({ type: 'pointerCancel', id: e.pointerId });
    };

    const onLeave = (e: PointerEvent) => {
      dispatch({ type: 'pointerLeave', id: e.pointerId });
    };

    el.addEventListener('pointerleave', onLeave);
    el.addEventListener('pointerdown', onDown);
    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerup', onUp);
    el.addEventListener('pointercancel', onCancel);
    el.addEventListener('contextmenu', onContextMenu);
    return () => {
      el.removeEventListener('pointerleave', onLeave);
      el.removeEventListener('pointerdown', onDown);
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerup', onUp);
      el.removeEventListener('pointercancel', onCancel);
      el.removeEventListener('contextmenu', onContextMenu);
    };
  }, [gl, dispatch, pickRef]);

  useFrame((_, dt) => {
    dispatch({ type: 'frame', dt, rng: Math.random });
    if (configRef.current.readMode) return;
    applyCamera();
  });

  return null;
}
