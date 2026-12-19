import { COUNTRIES } from '@/lib/countries';
import { countryAt, type IndexedCountry } from '@/lib/country-at-point';

import {
  type HoverPointer,
  holdsName,
  isPrimaryClick,
  moveHover,
  NO_HOVER_POINTER,
} from './hover-pointer';
import { flickToSpin } from './spin-feel';
import { pickSnapCountry, pickStep, rankNearest } from './spin-select';
import { isTap } from './tap-detect';

const DEG = Math.PI / 180;
const DRAG_RAD_PER_PX = 0.005;
const EL_LIMIT = 75 * DEG; // stop short of the poles so the view never flips
const SETTLE_VEL = 2; // rad/s under which a fling hands off to the snap spring
const SNAP_OMEGA = 17;
// Limit peak speed so long jumps do not flash past the destination.
const MAX_SETTLE_VEL = 7;
// Above this speed the centre moves too quickly to read the country name.
export const RELEASE_SPEED = 7;
// A pause before release makes the last velocity sample stale.
export const RELEASE_STILL_MS = 50;
const SETTLE_EPS = 0.002; // rad from the settle target under which a settle ends

const COUNTRY_BY_CODE = new Map(COUNTRIES.map((c) => [c.code, c]));

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

const shortestAngle = (delta: number) => Math.atan2(Math.sin(delta), Math.cos(delta));

export type GestureMode = 'idle' | 'drag' | 'fling' | 'settle';

export interface GestureState {
  az: number;
  el: number;
  vAz: number;
  vEl: number;
  mode: GestureMode;
  settleAz: number;
  settleEl: number;
  settledCode: string;
  previewCode: string | null;
  centredCode: string | null;
  caughtFling: boolean;
  pointedCode: string | null;
  hover: HoverPointer;
  // Keep the step latitude fixed so repeated taps stay on the same row.
  stepAz: number;
  stepEl: number;
  activePointerId: number | null;
  downX: number;
  downY: number;
  lastX: number;
  lastY: number;
  lastT: number;
  vx: number;
  vy: number;
}

export interface GestureConfig {
  countryIndex: readonly IndexedCountry[];
  sensitivity: number;
  friction: number;
  horizontalLock: boolean;
  bounce: number;
  fair: boolean;
  visited: ReadonlySet<string>;
  reducedMotion: boolean;
  readMode: boolean;
}

export type GestureEvent =
  | { type: 'outlinesReady' }
  | {
      type: 'pointerDown';
      id: number;
      x: number;
      y: number;
      t: number;
      pointerType: string;
      button: number;
      named: string | null;
    }
  | { type: 'hover'; id: number; pointerType: string; x: number; y: number }
  | { type: 'pointerLeave'; id: number }
  | { type: 'pointerMove'; id: number; x: number; y: number; t: number }
  | {
      type: 'pointerUp';
      id: number;
      x: number;
      y: number;
      t: number;
      side: 'left' | 'right';
    }
  | { type: 'pointerCancel'; id: number }
  | { type: 'externalSelect'; code: string | null }
  | { type: 'cameraPreview'; code: string | null }
  | { type: 'frame'; dt: number; rng: () => number };

// Only deliberate landings should add a browser history entry.
export type SettleOrigin = 'gesture' | 'external';

export type GestureCommand =
  | {
      kind: 'settle';
      code: string;
      changed: boolean;
      viaTap: boolean;
      origin: SettleOrigin;
    }
  | { kind: 'capturePointer'; id: number }
  | { kind: 'releasePointer'; id: number };

export interface ReduceResult {
  state: GestureState;
  commands: GestureCommand[];
}

export function initGestureState(code: string): GestureState {
  const start = COUNTRY_BY_CODE.get(code);
  const startAz = start ? start.lon * DEG : 0;
  const startEl = start ? start.lat * DEG : 0;
  return {
    az: startAz,
    el: startEl,
    vAz: 0,
    vEl: 0,
    mode: 'idle',
    settleAz: startAz,
    settleEl: startEl,
    settledCode: code,
    previewCode: null,
    centredCode: null,
    caughtFling: false,
    pointedCode: null,
    hover: NO_HOVER_POINTER,
    stepAz: startAz,
    stepEl: startEl,
    activePointerId: null,
    downX: 0,
    downY: 0,
    lastX: 0,
    lastY: 0,
    lastT: 0,
    vx: 0,
    vy: 0,
  };
}

const owns = (s: GestureState, id: number) => s.activePointerId === id;

function centredAt({ el, az, settledCode }: GestureState, { countryIndex }: GestureConfig): string {
  if (countryIndex.length === 0) return settledCode;
  return (
    countryAt(countryIndex, { lat: el / DEG, lon: az / DEG }) ?? rankNearest(el, az, 1)[0].code
  );
}

export type Emphasis = { kind: 'rest' } | { kind: 'promise'; code: string } | { kind: 'off' };

export const REST: Emphasis = { kind: 'rest' };
const OFF: Emphasis = { kind: 'off' };

export function emphasisOf(s: GestureState): Emphasis {
  if (s.previewCode !== null) return { kind: 'promise', code: s.previewCode };
  if (s.centredCode !== null) return { kind: 'promise', code: s.centredCode };
  return s.mode === 'fling' || (s.mode === 'drag' && s.caughtFling) ? OFF : REST;
}

export function sameEmphasis(a: Emphasis, b: Emphasis): boolean {
  if (a.kind === 'promise' && b.kind === 'promise') return a.code === b.code;
  return a.kind === b.kind;
}

function setCameraTarget(s: GestureState, country: { lon: number; lat: number }) {
  s.settleAz = country.lon * DEG;
  s.settleEl = country.lat * DEG;
}

function settleTo(
  s: GestureState,
  commands: GestureCommand[],
  cfg: GestureConfig,
  code: string | null,
  viaTap = false,
  origin: SettleOrigin = 'gesture',
): void {
  const country = code ? COUNTRY_BY_CODE.get(code) : null;
  if (!country) {
    s.mode = 'idle';
    return;
  }
  setCameraTarget(s, country);
  if (!viaTap) {
    s.stepAz = s.settleAz;
    s.stepEl = s.settleEl;
  }
  // Landing on the same country must still reopen the chart and restore the tour hint.
  const changed = s.settledCode !== country.code;
  s.settledCode = country.code;
  commands.push({
    kind: 'settle',
    code: country.code,
    changed,
    viaTap,
    origin,
  });

  returnToSettle(s, cfg);
}

function returnToSettle(s: GestureState, cfg: GestureConfig): void {
  if (!cfg.reducedMotion) {
    s.mode = 'settle';
    return;
  }
  s.az = s.settleAz;
  s.el = s.settleEl;
  s.vAz = 0;
  s.vEl = 0;
  s.mode = 'idle';
}

function runStep(
  s: GestureState,
  commands: GestureCommand[],
  cfg: GestureConfig,
  side: 'left' | 'right',
): void {
  if (cfg.readMode) {
    s.mode = 'settle';
    return;
  }
  const step = pickStep(s.stepEl, s.stepAz, side === 'left' ? -1 : 1);
  s.stepAz = step.az;
  // The tour must not count a tap as a flick.
  settleTo(s, commands, cfg, step.code, true);
}

function runPick(s: GestureState, commands: GestureCommand[], cfg: GestureConfig, code: string) {
  if (cfg.readMode) {
    s.mode = 'settle';
    return;
  }
  if (code === s.settledCode) returnToSettle(s, cfg);
  else settleTo(s, commands, cfg, code);
}

function anchorAtCamera(s: GestureState): void {
  s.settleAz = s.az;
  s.settleEl = s.el;
  s.stepAz = s.az;
  s.stepEl = s.el;
}

export function reduce(state: GestureState, event: GestureEvent, cfg: GestureConfig): ReduceResult {
  const s = { ...state };
  const commands: GestureCommand[] = [];

  switch (event.type) {
    case 'outlinesReady':
      if (s.centredCode !== null) s.centredCode = centredAt(s, cfg);
      break;

    case 'hover': {
      const next = moveHover(
        s.hover,
        { pointerId: event.id, pointerType: event.pointerType },
        { x: event.x, y: event.y },
      );
      // A different pointer can leave its hold radius without taking over the drag.
      if (s.activePointerId === null) s.hover = next;
      else if (next.hold !== s.hover.hold) s.hover = { ...s.hover, hold: next.hold };
      break;
    }

    case 'pointerLeave':
      if (s.activePointerId === event.id) break;
      if (s.hover.hold?.owner.pointerId === event.id) s.hover = { ...s.hover, hold: null };
      if (s.hover.owner?.pointerId === event.id) {
        s.hover = { ...s.hover, cursor: null, owner: null };
      }
      break;

    case 'pointerDown': {
      if (cfg.readMode) break;
      if (s.activePointerId !== null) break;
      s.previewCode = null;
      s.caughtFling = s.mode === 'fling';
      if (s.caughtFling) anchorAtCamera(s);
      // A press can cross the hold boundary before the next hover move.
      const at = { x: event.x, y: event.y };
      const hover = isPrimaryClick(event)
        ? moveHover(s.hover, { pointerId: event.id, pointerType: event.pointerType }, at)
        : NO_HOVER_POINTER;
      s.pointedCode = hover.owner && !s.caughtFling && !holdsName(hover) ? event.named : null;
      s.hover = { ...hover, cursor: s.pointedCode === s.settledCode ? at : null };
      s.mode = 'drag';
      s.vAz = 0;
      s.vEl = 0;
      s.activePointerId = event.id;
      s.downX = event.x;
      s.downY = event.y;
      s.lastX = event.x;
      s.lastY = event.y;
      s.lastT = event.t;
      s.vx = 0;
      s.vy = 0;
      commands.push({ kind: 'capturePointer', id: event.id });
      break;
    }

    case 'pointerMove': {
      if (s.activePointerId === null || !owns(s, event.id)) break;
      if (s.hover.cursor && (event.x !== s.downX || event.y !== s.downY)) {
        s.hover = { ...s.hover, cursor: null };
      }
      // Update the baseline while reading so the drag cannot jump when the sheet closes.
      if (cfg.readMode) {
        s.lastX = event.x;
        s.lastY = event.y;
        s.lastT = event.t;
        break;
      }
      const dx = event.x - s.lastX;
      const dy = event.y - s.lastY;
      const dt = Math.max(1, event.t - s.lastT);
      const gain = DRAG_RAD_PER_PX * cfg.sensitivity;
      s.az -= dx * gain;
      if (!cfg.horizontalLock) {
        s.el = clamp(s.el + dy * gain, -EL_LIMIT, EL_LIMIT);
      }
      s.vx = dx / dt;
      s.vy = dy / dt;
      s.lastX = event.x;
      s.lastY = event.y;
      s.lastT = event.t;
      s.centredCode = isTap({ x: s.downX, y: s.downY }, event) ? null : centredAt(s, cfg);
      break;
    }

    case 'pointerUp': {
      if (s.activePointerId === null || !owns(s, event.id)) break;
      s.activePointerId = null;
      const promised = s.centredCode;
      s.centredCode = null;
      commands.push({ kind: 'releasePointer', id: event.id });

      if (isTap({ x: s.downX, y: s.downY }, event)) {
        if (s.pointedCode === null) runStep(s, commands, cfg, event.side);
        else runPick(s, commands, cfg, s.pointedCode);
      } else {
        const still = event.t - s.lastT > RELEASE_STILL_MS;
        s.vAz = still ? 0 : -flickToSpin(s.vx) * cfg.sensitivity;
        s.vEl = still || cfg.horizontalLock ? 0 : flickToSpin(s.vy) * cfg.sensitivity;
        // Read mode parks a fling on the next frame, so it must never land on release.
        if (cfg.readMode || Math.hypot(s.vAz, s.vEl) > RELEASE_SPEED) {
          s.mode = 'fling';
        } else {
          settleTo(s, commands, cfg, promised ?? centredAt(s, cfg));
        }
      }

      if (s.hover.owner) {
        const cursor = { x: event.x, y: event.y };
        const landed = commands.some((command) => command.kind === 'settle');
        const { owner, hold } = s.hover;
        const previous = s.mode === 'fling' ? null : hold;
        s.hover = { cursor, owner, hold: landed ? { owner, at: cursor } : previous };
      }
      break;
    }

    case 'pointerCancel': {
      if (s.activePointerId === null || !owns(s, event.id)) break;
      s.activePointerId = null;
      s.hover = NO_HOVER_POINTER;
      const promised = s.centredCode;
      s.centredCode = null;
      commands.push({ kind: 'releasePointer', id: event.id });
      settleTo(s, commands, cfg, promised ?? centredAt(s, cfg), false, 'external');
      break;
    }

    case 'externalSelect': {
      // Ignore the URL change triggered by our own landing.
      if (!event.code || event.code === s.settledCode || !COUNTRY_BY_CODE.has(event.code)) {
        break;
      }
      if (s.hover.hold) s.hover = { ...s.hover, hold: null };
      if (s.activePointerId !== null) {
        commands.push({ kind: 'releasePointer', id: s.activePointerId });
        s.activePointerId = null;
        s.hover = NO_HOVER_POINTER;
        s.centredCode = null;
      }
      s.previewCode = null;
      settleTo(s, commands, cfg, event.code, false, 'external');
      break;
    }

    case 'cameraPreview': {
      const code =
        cfg.reducedMotion || cfg.readMode || event.code === s.settledCode ? null : event.code;
      if (s.activePointerId !== null || s.mode === 'fling' || s.previewCode === code) break;
      const country = COUNTRY_BY_CODE.get(code ?? s.settledCode);
      if (!country) break;
      s.previewCode = code;
      setCameraTarget(s, country);
      returnToSettle(s, cfg);
      break;
    }

    case 'frame': {
      const dt = event.dt;
      // Opening the sheet cancels momentum but preserves the chosen destination.
      if (cfg.readMode) {
        if (s.mode === 'fling') {
          s.vAz = 0;
          s.vEl = 0;
          s.mode = 'idle';
          anchorAtCamera(s);
        }
        break;
      }

      if (s.mode === 'fling') {
        s.az += s.vAz * dt;
        s.el = clamp(s.el + s.vEl * dt, -EL_LIMIT, EL_LIMIT);
        const decay = Math.exp(-cfg.friction * dt);
        s.vAz *= decay;
        s.vEl *= decay;
        if (Math.hypot(s.vAz, s.vEl) < SETTLE_VEL) {
          settleTo(s, commands, cfg, pickSnapCountry(s.el, s.az, cfg.visited, cfg.fair, event.rng));
        }
      } else if (s.mode === 'settle') {
        const dtc = Math.min(dt, 0.05);
        const zeta = clamp(1 - 0.7 * cfg.bounce, 0.2, 1);
        const dAz = shortestAngle(s.settleAz - s.az);
        const dEl = s.settleEl - s.el;
        s.vAz += (SNAP_OMEGA * SNAP_OMEGA * dAz - 2 * zeta * SNAP_OMEGA * s.vAz) * dtc;
        s.vEl += (SNAP_OMEGA * SNAP_OMEGA * dEl - 2 * zeta * SNAP_OMEGA * s.vEl) * dtc;
        const speed = Math.hypot(s.vAz, s.vEl);
        if (speed > MAX_SETTLE_VEL) {
          const k = MAX_SETTLE_VEL / speed;
          s.vAz *= k;
          s.vEl *= k;
        }
        s.az += s.vAz * dtc;
        // Spring overshoot can cross the pole guard even when the target is in bounds.
        s.el = clamp(s.el + s.vEl * dtc, -EL_LIMIT, EL_LIMIT);
        if (
          Math.abs(shortestAngle(s.settleAz - s.az)) < SETTLE_EPS &&
          Math.abs(s.settleEl - s.el) < SETTLE_EPS &&
          Math.hypot(s.vAz, s.vEl) < 0.02
        ) {
          s.az = s.settleAz;
          s.el = s.settleEl;
          s.vAz = 0;
          s.vEl = 0;
          s.mode = 'idle';
        }
      }
      break;
    }
  }

  return { state: s, commands };
}
