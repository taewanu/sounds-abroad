import { expect, test } from 'vitest';

import { COUNTRIES } from '@/lib/countries';
import { countryLabelPoint, type LatLon } from '@/lib/country-label-point';

import { byIsoRings, index } from './country-index.fixture';
import { LANDING_NAME_HOLD_PX, NO_HOVER_POINTER } from './hover-pointer';
import { flickToSpin } from './spin-feel';
import {
  emphasisOf,
  type GestureCommand,
  type GestureConfig,
  type GestureEvent,
  type GestureState,
  initGestureState,
  reduce,
  RELEASE_SPEED,
  RELEASE_STILL_MS,
  REST,
  sameEmphasis,
} from './spin-gesture';
import { STEP_SWEEP } from './spin-select';
import { TAP_MAX_PX } from './tap-detect';

const DEG = Math.PI / 180;
const START = 'us';
const country = (code: string) => COUNTRIES.find((c) => c.code === code)!;
const azOf = (code: string) => country(code).lon * DEG;
const elOf = (code: string) => country(code).lat * DEG;

const CFG: GestureConfig = {
  countryIndex: index,
  sensitivity: 1,
  friction: 4,
  horizontalLock: false,
  bounce: 0,
  fair: false,
  visited: new Set(),
  reducedMotion: false,
  readMode: false,
};

const cfg = (over: Partial<GestureConfig> = {}): GestureConfig => ({
  ...CFG,
  ...over,
});

const half = () => 0.5;

test('preview and return use the snap spring without changing the landing or step cursor', () => {
  const start = initGestureState(START);
  const preview = reduce(start, { type: 'cameraPreview', code: 'jp' }, CFG);
  expect(preview.commands).toEqual([]);
  expect(preview.state).toMatchObject({
    mode: 'settle',
    settledCode: START,
    stepAz: start.stepAz,
    settleAz: azOf('jp'),
    settleEl: elOf('jp'),
  });
  expect(emphasisOf(preview.state)).toEqual({ kind: 'preview', code: 'jp' });
  const frame = reduce(preview.state, { type: 'frame', dt: 1 / 60, rng: half }, CFG);
  expect(frame.state.az).not.toBe(start.az);
  const back = reduce(frame.state, { type: 'cameraPreview', code: null }, CFG);
  expect(back.commands).toEqual([]);
  expect(back.state).toMatchObject({ settledCode: START, settleAz: start.az, settleEl: start.el });
  expect(emphasisOf(back.state)).toEqual(REST);
});

test('a reduced-motion camera ignores hover preview', () => {
  const start = initGestureState(START);
  expect(
    reduce(start, { type: 'cameraPreview', code: 'jp' }, cfg({ reducedMotion: true })),
  ).toEqual({
    commands: [],
    state: start,
  });
});

function run(state: GestureState, events: GestureEvent[], config: GestureConfig = CFG) {
  let s = state;
  const commands: GestureCommand[] = [];
  for (const event of events) {
    const result = reduce(s, event, config);
    s = result.state;
    commands.push(...result.commands);
  }
  return { state: s, commands };
}

interface Press {
  pointerType: string;
  button: number;
  named: string | null;
}

const down = (
  id: number,
  x: number,
  y: number,
  t = 0,
  press: Partial<Press> = {},
): GestureEvent => ({
  type: 'pointerDown',
  id,
  x,
  y,
  t,
  pointerType: 'mouse',
  button: 0,
  named: null,
  ...press,
});

const move = (id: number, x: number, y: number, t: number): GestureEvent => ({
  type: 'pointerMove',
  id,
  x,
  y,
  t,
});

const up = (id: number, x: number, y: number, t: number, side: 'left' | 'right'): GestureEvent => ({
  type: 'pointerUp',
  id,
  x,
  y,
  t,
  side,
});

const tap = (side: 'left' | 'right', t = 0): GestureEvent[] => [
  down(1, 100, 100, t),
  up(1, 100, 100, t, side),
];

const click = (named: string, side: 'left' | 'right', press: Partial<Press> = {}) => [
  down(1, 100, 100, 0, { named, ...press }),
  up(1, 100, 100, 0, side),
];

const landings = (commands: GestureCommand[]) =>
  commands.flatMap((c) => (c.kind === 'settle' ? [c.code] : []));

const turn = (from: number, to: number) => Math.atan2(Math.sin(to - from), Math.cos(to - from));

const frames = (n: number, rng = half): GestureEvent[] =>
  Array.from({ length: n }, () => ({ type: 'frame', dt: 0.016, rng }));

const walk = (code: string, side: 'left' | 'right', taps: number) =>
  landings(
    run(initGestureState(code), Array.from({ length: taps }, (_, i) => tap(side, i)).flat())
      .commands,
  );

const UNIT = COUNTRIES.map((c) => ({
  code: c.code,
  x: Math.cos(c.lat * DEG) * Math.sin(c.lon * DEG),
  y: Math.sin(c.lat * DEG),
  z: Math.cos(c.lat * DEG) * Math.cos(c.lon * DEG),
}));

function nearestAt(el: number, az: number): string {
  const [x, y, z] = [Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az)];
  let best = UNIT[0];
  for (const u of UNIT) {
    if (u.x * x + u.y * y + u.z * z > best.x * x + best.y * y + best.z * z) best = u;
  }
  return best.code;
}

function ringOf(code: string, dir: 1 | -1): string[] {
  const entered: string[] = [];
  let last = code;
  for (let k = 1; k <= Math.round((2 * Math.PI) / STEP_SWEEP); k++) {
    const at = nearestAt(elOf(code), azOf(code) + dir * k * STEP_SWEEP);
    if (at !== last) entered.push((last = at));
  }
  return entered;
}

test('initGestureState seeds settle targets onto the resting country', () => {
  const s = initGestureState(START);

  expect(s.mode).toBe('idle');
  expect(s.az).toBeCloseTo(azOf(START));
  expect(s.settleAz).toBeCloseTo(s.az);
  expect(s.settleEl).toBeCloseTo(s.el);
  expect(s.settledCode).toBe(START);
});

test('pointerDown starts a drag and captures the pointer', () => {
  const { state, commands } = run(initGestureState(START), [down(1, 100, 100)]);

  expect(state.mode).toBe('drag');
  expect(state.activePointerId).toBe(1);
  expect(commands).toContainEqual({ kind: 'capturePointer', id: 1 });
});

test('pointerDown is ignored in read mode so reading never grabs the globe', () => {
  const { state, commands } = run(
    initGestureState(START),
    [down(1, 100, 100)],
    cfg({ readMode: true }),
  );

  expect(state.activePointerId).toBeNull();
  expect(state.mode).toBe('idle');
  expect(commands).toEqual([]);
});

test('a second pointerDown is ignored while one gesture owns the drag', () => {
  const { state } = run(initGestureState(START), [down(1, 100, 100), down(2, 300, 100)]);

  expect(state.activePointerId).toBe(1);
});

test('pointerMove rotates azimuth opposite the drag, scaled by sensitivity', () => {
  const start = initGestureState(START);
  const { state } = run(start, [
    down(1, 100, 100),
    { type: 'pointerMove', id: 1, x: 120, y: 100, t: 16 },
  ]);

  expect(state.az).toBeCloseTo(start.az - 20 * 0.005);
});

test('pointerMove from a non-owning pointer neither steers nor ends the drag', () => {
  const start = initGestureState(START);
  const { state } = run(start, [
    down(1, 100, 100),
    { type: 'pointerMove', id: 2, x: 400, y: 100, t: 16 },
  ]);

  expect(state.az).toBeCloseTo(start.az);
  expect(state.activePointerId).toBe(1);
});

test('read mode flipping on mid-drag rebaselines the pointer without rotating', () => {
  const dragging: GestureState = {
    ...initGestureState(START),
    mode: 'drag',
    activePointerId: 1,
    lastX: 100,
    lastY: 100,
  };
  const { state } = run(
    dragging,
    [{ type: 'pointerMove', id: 1, x: 120, y: 100, t: 16 }],
    cfg({ readMode: true }),
  );

  expect(state.az).toBeCloseTo(dragging.az);
  expect(state.lastX).toBe(120);
});

test('a moved release flings with velocity from the flick, not a step', () => {
  const { state, commands } = run(initGestureState(START), [
    down(1, 100, 100),
    move(1, 140, 100, 10),
    up(1, 140, 100, 10, 'right'),
  ]);

  expect(state.mode).toBe('fling');
  expect(state.hover.hold).toBeNull();
  expect(state.activePointerId).toBeNull();
  expect(landings(commands)).toEqual([]);
});

const DENSE = 'de';
const drag = (moves: number, px = 10, ms = 15): GestureEvent[] => [
  down(1, 100, 100, 0),
  ...Array.from({ length: moves }, (_, i) => move(1, 100 + px * (i + 1), 100, ms * (i + 1))),
];
const release = (moves: number, px = 10, ms = 15, after = 0): GestureEvent =>
  up(1, 100 + px * moves, 100, ms * moves + after, 'right');
const FAIR = cfg({ fair: true });

test('a press still inside the tap distance promises nothing, so the resting country keeps the emphasis', () => {
  const { state } = run(initGestureState(DENSE), [down(1, 100, 100), move(1, 104, 100, 10)]);

  expect(state.dragTarget).toBeNull();
  expect(emphasisOf(state).kind).toBe('rest');
});

test.each(['mouse', 'touch', 'pen'])(
  'a %s drag keeps its target and zoom on returning to the press',
  (pointerType) => {
    const { state } = run(initGestureState(DENSE), [
      down(1, 100, 100, 0, { pointerType, named: START }),
      move(1, 160, 100, 100),
      move(1, 100, 100, 200),
      ...frames(60),
    ]);
    expect(emphasisOf(state)).toEqual({ kind: 'promise', code: DENSE });

    const released = reduce(state, up(1, 100, 100, 1300, 'left'), CFG);
    expect(released.commands).toContainEqual(
      expect.objectContaining({ kind: 'settle', code: DENSE, viaTap: false }),
    );
    expect(emphasisOf(released.state).kind).toBe('rest');
  },
);

test('a slow mouse drag gives a small neighbouring outline room beyond the click threshold', () => {
  const start = initGestureState('be');
  const config = cfg({ sensitivity: 1.4 });
  let dragging = reduce(start, down(1, 100, 100, 0, { named: start.settledCode }), config).state;
  for (let i = 1; i <= 45; i++) {
    const x = 100 - i;
    const y = 100 - Math.round(i * 0.58);
    const t = i * 16;
    dragging = reduce(dragging, move(1, x, y, t), config).state;
    if (i < 41) continue;
    expect(emphasisOf(dragging)).toEqual({ kind: 'promise', code: 'lu' });
    const { commands, state } = reduce(dragging, up(1, x, y, t, 'left'), config);
    expect(landings(commands)).toEqual(['lu']);
    expect(state.settleAz).toBe(dragging.az);
    expect(state.settleEl).toBe(dragging.el);
  }
});

test('mouse gain rises smoothly with speed and keeps full speed for a fast swipe', () => {
  const start = initGestureState(START);
  const travel = (ms: number) => {
    const { state } = run(start, [down(1, 0, 0), move(1, 12, 16, ms)]);
    return Math.hypot(state.az - start.az, state.el - start.el);
  };
  const slow = travel(200);
  const medium = travel(50);
  const fast = travel(20);
  expect(slow).toBeCloseTo(0.01, 6);
  expect(medium).toBeGreaterThan(slow);
  expect(medium).toBeLessThan(fast);
  expect(fast).toBeCloseTo(0.1, 6);
});

test.each([1, 2])('uneven mouse intervals preserve precise travel at %i px per event', (step) => {
  function travel(offset: number) {
    const start = initGestureState(START);
    const events = [down(1, 0, 0)];
    for (let i = 0; i < 10; i++) {
      events.push(
        move(1, (2 * i + 1) * step, 0, i * 32 + offset),
        move(1, (2 * i + 2) * step, 0, i * 32 + 32),
      );
    }
    const config = cfg({ sensitivity: 1.4 });
    const dragged = run(start, events, config).state;
    const released = reduce(dragged, up(1, 20 * step, 0, 320, 'left'), config);
    expect(landings(released.commands)).toEqual([dragged.dragTarget?.code]);
    return start.az - dragged.az;
  }
  expect(travel(1)).toBeCloseTo(travel(16), 6);
  expect(travel(31)).toBeCloseTo(travel(16), 6);
});

test.each([1, 2, 3])(
  'a slow finish keeps its landing after %i closely spaced mouse moves',
  (count) => {
    const config = cfg({ sensitivity: 1.4 });
    const events = [down(1, 0, 0), move(1, 12, 0, 20), move(1, 13, 0, 68)];
    for (let i = 1; i <= count; i++) events.push(move(1, 13 + i, 0, 68 + i));
    const dragged = run(initGestureState(START), events, config).state;
    const released = reduce(dragged, up(1, 13 + count, 0, 68 + count, 'right'), config);
    expect(landings(released.commands)).toEqual([dragged.dragTarget?.code]);
  },
);

test.each([-1, 1])('a duplicate mouse move preserves momentum in direction %i', (direction) => {
  const x = 40 * direction;
  const drag = [down(1, 0, 0), move(1, x, 0, 10), move(1, x, 0, 12)];
  const released = run(initGestureState(START), [...drag, up(1, x, 0, 13, 'right')]);
  expect(released.state.mode).toBe('fling');
  expect(landings(released.commands)).toEqual([]);
  const next = run(released.state, frames(1)).state;
  expect((released.state.az - next.az) * direction).toBeGreaterThan(0);
});

test('duplicate mouse moves cannot extend the release window after a pause', () => {
  const end = 10 + RELEASE_STILL_MS + 1;
  const drag = [down(1, 0, 0), move(1, 40, 0, 10), move(1, 40, 0, end - 1)];
  const dragged = run(initGestureState(START), drag).state;
  const released = run(dragged, [up(1, 40, 0, end, 'right')]);
  expect(landings(released.commands)).toEqual([dragged.dragTarget?.code]);
});

test.each([0, 40])('a stationary sample at %i px starts the next swipe interval', (x) => {
  const events = [
    down(1, 0, 0),
    move(1, x, 0, 10),
    move(1, x, 0, 500),
    move(1, x + 40, 0, 510),
    up(1, x + 40, 0, 511, 'right'),
  ];
  const { state } = run(initGestureState(START), events);
  expect(state.mode).toBe('fling');
  expect(state.vAz).toBeCloseTo(-flickToSpin(4));
});

test('a pause does not suppress the next fast mouse swipe', () => {
  const events = [
    down(1, 0, 0),
    move(1, 1, 0, 500),
    move(1, 31, 0, 510),
    up(1, 31, 0, 510, 'right'),
  ];
  expect(run(initGestureState(START), events).state.mode).toBe('fling');
});

test.each([1, 4, TAP_MAX_PX])(
  'a %i px correction after a pause keeps the previewed country',
  (px) => {
    const config = cfg({ sensitivity: 1.4 });
    const events = [down(1, 0, 0), move(1, 12, 0, 500), move(1, 12 + px, 0, 500 + px)];
    const dragged = run(initGestureState(START), events, config).state;
    const released = reduce(dragged, up(1, 12 + px, 0, 500 + px, 'right'), config);
    expect(landings(released.commands)).toEqual([dragged.dragTarget?.code]);
  },
);

test.each(['touch', 'pen'])('slow %s drags keep the original travel', (pointerType) => {
  const start = initGestureState(START);
  const { state } = run(start, [down(1, 0, 0, 0, { pointerType }), move(1, 12, 16, 200)]);
  expect(state.az).toBeCloseTo(start.az - 0.06, 6);
  expect(state.el).toBeCloseTo(start.el + 0.08, 6);
});

function slowDragTo({ lat, lon }: LatLon, config = FAIR) {
  const start = { ...initGestureState(START), el: lat * DEG, az: lon * DEG + 0.1 };
  const dragged = run(start, drag(2), config).state;
  expect(dragged.az).toBeCloseTo(lon * DEG);
  const { state, commands } = run(dragged, [release(2)], config);
  return {
    emphasis: emphasisOf(dragged),
    landings: landings(commands),
    keepsView: state.settleAz === dragged.az && state.settleEl === dragged.el,
  };
}

test.each(COUNTRIES)(
  'a slow drag highlights and lands on the country at its label point ($code)',
  (target) => {
    const point = countryLabelPoint(byIsoRings.get(target.isoNum)!, target);
    expect(slowDragTo(point)).toEqual({
      emphasis: { kind: 'promise', code: target.code },
      landings: [target.code],
      keepsView: true,
    });
  },
);

test('a slow drag over ocean falls back to the nearest country', () => {
  const point = { lat: 0, lon: -140 };
  const nearest = nearestAt(point.lat * DEG, point.lon * DEG);
  expect(slowDragTo(point)).toEqual({
    emphasis: { kind: 'promise', code: nearest },
    landings: [nearest],
    keepsView: false,
  });
});

test('a pending country cannot receive a slow drag, fling, or tap step', () => {
  const countries = COUNTRIES.filter(({ code }) => code === 'us' || code === 'ca');
  const config = cfg({
    countries,
    countryIndex: index.filter(({ code }) => countries.some((country) => country.code === code)),
  });
  const pending = country('mx');
  const point = countryLabelPoint(byIsoRings.get(pending.isoNum)!, pending);

  expect(slowDragTo(point, config)).toMatchObject({
    emphasis: { kind: 'promise', code: START },
    landings: [START],
    keepsView: false,
  });
  const flung = {
    ...initGestureState(START),
    el: point.lat * DEG,
    az: point.lon * DEG,
    mode: 'fling' as const,
  };
  expect(landings(run(flung, frames(1), config).commands)).toEqual([START]);
  expect(landings(run(initGestureState(START), tap('right'), config).commands)).toEqual(['ca']);
});

test('a slow drag recognises land at a wrapped longitude far from its capital', () => {
  const target = country(START);
  expect(slowDragTo({ lat: 64, lon: -150 + 360 })).toEqual({
    emphasis: { kind: 'promise', code: target.code },
    landings: [target.code],
    keepsView: true,
  });
});

function dragOverLand() {
  const start = { ...initGestureState(START), el: 61.855 * DEG, az: 108.435 * DEG + 0.1 };
  return run(start, drag(2), FAIR).state;
}

test.each([false, true])(
  'a slow release over land keeps the camera still (reduced motion %s)',
  (reducedMotion) => {
    const dragged = dragOverLand();
    const config = cfg({ reducedMotion });
    const { state, commands } = run(dragged, [release(2)], config);
    expect(landings(commands)).toEqual(['ru']);
    const view = { az: dragged.az, el: dragged.el, vAz: 0, vEl: 0 };
    expect(state).toMatchObject(view);
    expect(emphasisOf(state)).toEqual({ kind: 'rest', atCentre: true });
    expect(sameEmphasis(emphasisOf(state), REST)).toBe(false);
    expect(run(state, frames(1), config).state).toMatchObject(view);
    expect(
      run(state, [{ type: 'externalSelect', code: 'ru' }, ...frames(100)], config).state,
    ).toMatchObject(view);
  },
);

test('leaving a country preview restores the exact drag position', () => {
  const dragged = dragOverLand();
  const { state, commands } = run(dragged, [
    release(2),
    ...frames(100),
    { type: 'cameraPreview', code: START },
    ...frames(100),
    { type: 'cameraPreview', code: null },
    ...frames(100),
  ]);
  expect(landings(commands)).toEqual(['ru']);
  expect(state).toMatchObject({ az: dragged.az, el: dragged.el, settledCode: 'ru' });
  expect(emphasisOf(state)).toEqual({ kind: 'rest', atCentre: true });
});

test('a slow release before outlines arrive keeps the current country', () => {
  const unavailable = cfg({ countryIndex: [] });
  const { state, commands } = run(initGestureState(DENSE), [...drag(12), release(12)], unavailable);
  expect(state.settledCode).toBe(DENSE);
  expect(landings(commands)).toEqual([DENSE]);
});

test('a slow release lands on exactly the country the drag promised, never a draw', () => {
  const dragged = run(initGestureState(DENSE), drag(12), FAIR).state;

  const { state, commands } = run(dragged, [release(12), ...frames(600)], FAIR);

  expect(landings(commands)).toEqual([dragged.dragTarget?.code]);
  expect(commands).toContainEqual(expect.objectContaining({ kind: 'settle', origin: 'gesture' }));
  expect(state.settledCode).toBe(dragged.dragTarget?.code);
  expect(emphasisOf(state).kind).toBe('rest');
});

// At unit sensitivity, a flick converts each px/ms to 6 rad/s.
const AT_SPEED_PX = RELEASE_SPEED * 20;
const AT_SPEED_MS = 120;

test('a release at exactly the release speed still keeps the promise', () => {
  const dragged = run(initGestureState(DENSE), drag(1, AT_SPEED_PX, AT_SPEED_MS), FAIR).state;
  expect(flickToSpin(dragged.vx)).toBeCloseTo(RELEASE_SPEED);

  const { state, commands } = run(dragged, [release(1, AT_SPEED_PX, AT_SPEED_MS)], FAIR);

  expect(state.mode).toBe('settle');
  expect(landings(commands)).toEqual([dragged.dragTarget?.code]);
});

test('a release just past the release speed flings with the emphasis off and no landing yet', () => {
  const px = AT_SPEED_PX + 1;
  const dragged = run(initGestureState(DENSE), drag(1, px, AT_SPEED_MS), FAIR).state;

  const { state, commands } = run(dragged, [release(1, px, AT_SPEED_MS)], FAIR);

  expect(state.mode).toBe('fling');
  expect(landings(commands)).toEqual([]);
  expect(emphasisOf(state)).toEqual({ kind: 'off' });
});

test('a fast flick keeps the emphasis off until the draw picks its landing as the spin settles', () => {
  const flick = [...drag(3, 40, 10), release(3, 40, 10)];
  const flung = run(initGestureState(DENSE), flick, FAIR).state;

  let s = flung;
  let landed: string | null = null;
  for (let i = 0; i < 600 && landed === null; i++) {
    expect(emphasisOf(s)).toEqual({ kind: 'off' });
    const result = reduce(s, { type: 'frame', dt: 0.016, rng: half }, FAIR);
    s = result.state;
    landed = landings(result.commands)[0] ?? null;
  }

  expect(landed).not.toBeNull();
  expect(s.mode).toBe('settle');
  expect(emphasisOf(s)).toEqual({ kind: 'rest' });
});

test('previewing and leaving a country during a flick preserves its landing', () => {
  const flung = run(initGestureState(DENSE), [...drag(3, 40, 10), release(3, 40, 10)], FAIR).state;
  const uninterrupted = run(flung, frames(600), FAIR);
  const browsing = run(
    flung,
    [
      { type: 'cameraPreview', code: START },
      ...frames(1),
      { type: 'cameraPreview', code: null },
      ...frames(599),
    ],
    FAIR,
  );

  expect(landings(uninterrupted.commands)).toHaveLength(1);
  expect(browsing).toEqual(uninterrupted);
});

test('a fast flick lands through the fair draw, so the injected draw decides between neighbours', () => {
  const flick = [...drag(3, 40, 10), release(3, 40, 10)];
  const landingWith = (r: number) =>
    landings(run(initGestureState(DENSE), [...flick, ...frames(600, () => r)], FAIR).commands);

  expect(landingWith(0)).not.toEqual(landingWith(0.999));
});

test('a release after the finger stopped keeps the promise, however fast it moved before', () => {
  const dragged = run(initGestureState(DENSE), drag(3, 40, 10), FAIR).state;

  const { state, commands } = run(dragged, [release(3, 40, 10, RELEASE_STILL_MS + 1)], FAIR);

  expect(state.mode).toBe('settle');
  expect(landings(commands)).toEqual([dragged.dragTarget?.code]);
});

test('a press that stops a fling emphasises nothing until it promises a country', () => {
  const flung = run(initGestureState(DENSE), [...drag(3, 40, 10), release(3, 40, 10)], FAIR).state;
  expect(flung.mode).toBe('fling');

  const caught = run(flung, [down(1, 100, 100, 100)], FAIR).state;
  const promising = run(caught, [move(1, 140, 100, 150)], FAIR).state;

  expect(emphasisOf(caught)).toEqual({ kind: 'off' });
  expect(emphasisOf(promising)).toEqual({ kind: 'promise', code: promising.dragTarget?.code });
});

test('a fresh gesture state rests, which is the emphasis the shell starts from', () => {
  expect(emphasisOf(initGestureState(DENSE))).toEqual(REST);
});

test('a press at rest keeps the resting emphasis until it promises a country', () => {
  const pressed = run(initGestureState(DENSE), [down(1, 100, 100)], FAIR).state;

  expect(emphasisOf(pressed)).toEqual({ kind: 'rest' });
});

test('a pointer cancel mid-drag lands on the promised country without a history entry', () => {
  const dragged = run(initGestureState(DENSE), drag(12), FAIR).state;

  const { state, commands } = run(dragged, [{ type: 'pointerCancel', id: 1 }], FAIR);

  expect(commands).toContainEqual({
    kind: 'settle',
    code: dragged.dragTarget?.code,
    changed: true,
    viaTap: false,
    origin: 'external',
  });
  expect(emphasisOf(state).kind).toBe('rest');
});

test.each([
  up(1, 100, 100, 290, 'left'),
  up(1, 220, 100, 290, 'left'),
  { type: 'pointerCancel', id: 1 } as const,
])('$type while reading resumes the selected view on close (case %#)', (end) => {
  const start = initGestureState(DENSE);
  const dragged = run(start, drag(12), FAIR).state;
  const { state, commands } = run(
    dragged,
    [move(1, 100, 100, 210), end, ...frames(10)],
    cfg({ fair: true, readMode: true }),
  );

  expect(landings(commands)).toEqual([]);
  expect(state.az).toBe(dragged.az);
  const resumed = run(state, frames(180), FAIR);
  expect(resumed.state.mode).toBe('idle');
  expect(resumed.state.settledCode).toBe(DENSE);
  expect(resumed.state.az).toBeCloseTo(start.az);
});

test('an external landing during a drag withdraws the promise', () => {
  const dragged = run(initGestureState(DENSE), drag(12), FAIR).state;

  const { state } = run(dragged, [{ type: 'externalSelect', code: 'fi' }], FAIR);

  expect(state.dragTarget).toBeNull();
  expect(emphasisOf(state).kind).toBe('rest');
});

test('a tap on the left half steps to another country west of the current one', () => {
  const { state, commands } = run(initGestureState(START), tap('left'));

  expect(state.mode).toBe('settle');
  expect(state.settledCode).not.toBe(START);
  expect(turn(azOf(START), state.settleAz)).toBeLessThan(0);
  expect(commands).toContainEqual({
    kind: 'settle',
    code: state.settledCode,
    changed: true,
    viaTap: true,
    origin: 'gesture',
  });
});

test('a tap on the right half steps to another country east of the current one', () => {
  const { state, commands } = run(initGestureState(START), tap('right'));

  expect(state.mode).toBe('settle');
  expect(state.settledCode).not.toBe(START);
  expect(turn(azOf(START), state.settleAz)).toBeGreaterThan(0);
  expect(commands).toContainEqual({
    kind: 'settle',
    code: state.settledCode,
    changed: true,
    viaTap: true,
    origin: 'gesture',
  });
});

test('a step lands as a gesture, so its landing pushes a history entry', () => {
  const { commands } = run(initGestureState(START), tap('left'));

  expect(commands.filter((c) => c.kind === 'settle')).toEqual([
    expect.objectContaining({ origin: 'gesture' }),
  ]);
});

const pointedEast = () => ringOf(START, 1)[0];

test('a mouse click on a country the hover names selects it as a gesture landing', () => {
  const pointed = pointedEast();

  const { state, commands } = run(initGestureState(START), click(pointed, 'left'));

  expect(state.mode).toBe('settle');
  expect(state.settleAz).toBe(azOf(pointed));
  expect(state.settleEl).toBe(elOf(pointed));
  expect(commands).toContainEqual({
    kind: 'settle',
    code: pointed,
    changed: true,
    viaTap: false,
    origin: 'gesture',
  });
});

test('a pen click selects the named country as a mouse click does', () => {
  const pointed = pointedEast();

  const { state } = run(initGestureState(START), click(pointed, 'left', { pointerType: 'pen' }));

  expect(state.settledCode).toBe(pointed);
});

test('a click on the selected country lands nowhere and settles back onto it', () => {
  const { state, commands } = run(initGestureState(START), [
    down(1, 100, 100, 0, { named: START }),
    move(1, 104, 100, 8),
    up(1, 104, 100, 16, 'left'),
  ]);

  expect(landings(commands)).toEqual([]);
  expect(state.mode).toBe('settle');
  expect(state.settledCode).toBe(START);
  expect(state.settleAz).toBe(azOf(START));
});

test('repeated clicks on the named selected country never step', () => {
  const { state, commands } = run(initGestureState(START), [
    down(1, 100, 100, 0, { named: START }),
    up(1, 100, 100, 16, 'left'),
    down(1, 100, 100, 24, { named: START }),
    up(1, 100, 100, 32, 'left'),
  ]);

  expect(landings(commands)).toEqual([]);
  expect(state.settledCode).toBe(START);
});

test('a stationary click steps after a landing even when the cursor still points at that country', () => {
  const pointed = pointedEast();
  const first = run(initGestureState(START), [
    down(1, 100, 100, 0, { named: pointed }),
    up(1, 100, 100, 16, 'left'),
  ]);
  expect(first.state.settledCode).toBe(pointed);
  expect(first.state.hover.hold?.at).toEqual({ x: 100, y: 100 });

  const second = run(first.state, [
    down(1, 100, 100, 200, { named: pointed }),
    up(1, 100, 100, 216, 'left'),
  ]);
  expect(landings(second.commands)).toEqual([ringOf(pointed, -1)[0]]);
});

test('navigating back releases the landing hold for a click at the same point', () => {
  const target = pointedEast();
  const pick = click(target, 'left');
  const landed = run(initGestureState(START), pick).state;
  const echo = reduce(landed, { type: 'externalSelect', code: target }, CFG).state;
  expect(echo.hover.hold?.at).toEqual({ x: 100, y: 100 });

  const back = reduce(echo, { type: 'externalSelect', code: START }, CFG).state;
  expect(back.hover.hold).toBeNull();
  expect(run(back, pick).state.settledCode).toBe(target);
});

test('a press beyond the landing hold selects even before a hover move arrives', () => {
  const target = pointedEast();
  const landed = run(initGestureState(START), click(target, 'left')).state;
  const x = 100 + LANDING_NAME_HOLD_PX + 1;
  const { commands } = run(landed, [
    down(1, x, 100, 50, { named: target }),
    up(1, x, 100, 60, 'left'),
  ]);
  expect(landings(commands)).toEqual([]);
});

test('a landing suppresses the previous frame’s target until the pointer moves away', () => {
  const landed = run(initGestureState(START), tap('left')).state;
  const press = down(1, 100, 100, 50, { named: START });
  expect(reduce(landed, press, CFG).state.pointedCode).toBeNull();

  const away = reduce(
    landed,
    { type: 'hover', id: 1, pointerType: 'mouse', x: 500, y: 100 },
    CFG,
  ).state;
  expect(reduce(away, press, CFG).state.pointedCode).toBe(START);
});

test.each(['mouse', 'pen'])(
  'a stationary %s re-click before the next frame keeps the selected country',
  (pointerType) => {
    const held = run(initGestureState(START), [
      down(1, 100, 100, 0, { named: START, pointerType }),
      ...frames(3),
    ]).state;
    const second = run(held, [
      up(1, 100, 100, 50, 'left'),
      down(1, 100, 100, 51, { named: START, pointerType }),
      up(1, 100, 100, 60, 'left'),
    ]);
    expect(landings(second.commands)).toEqual([]);
    expect(second.state.hover.hold).toBeNull();
    expect(second.state.hover.cursor).toEqual({ x: 100, y: 100 });
  },
);

test('only the pointer that owns the gesture can set or clear its landing hold', () => {
  const { state, commands } = run(initGestureState(START), [
    down(2, 100, 100, 0, { pointerType: 'pen' }),
    down(1, 200, 200, 1),
    { type: 'hover', id: 1, pointerType: 'mouse', x: 200, y: 200 },
    { type: 'pointerLeave', id: 1 },
    up(2, 100, 100, 10, 'left'),
    up(1, 200, 200, 15, 'right'),
  ]);
  expect(landings(commands)).toHaveLength(1);
  expect(state.hover.owner).toEqual({ pointerId: 2, pointerType: 'pen' });
  expect(state.hover.hold?.at).toEqual({ x: 100, y: 100 });

  const left = reduce(state, { type: 'pointerLeave', id: 2 }, CFG);
  expect(left.state.hover).toEqual(NO_HOVER_POINTER);
});

test('a drag clears the cursor and holds the name from its release until the next landing', () => {
  const held = run(initGestureState(START), [
    down(1, 100, 100, 0, { named: START }),
    move(1, 180, 100, 50),
  ]).state;
  expect(held.hover.cursor).toBeNull();
  const released = reduce(held, up(1, 180, 100, 200 + RELEASE_STILL_MS, 'left'), CFG).state;
  expect(released.hover.hold?.at).toEqual({ x: 180, y: 100 });
  const next = run(released, [down(1, 190, 100, 400), up(1, 190, 100, 420, 'left')]);
  expect(next.state.hover.hold?.at).toEqual({ x: 190, y: 100 });
});

test.each([{ pointerType: 'touch' }, { button: 2 }])(
  'a press without a primary hover click never holds a name (%o)',
  (press) => {
    const { state } = run(initGestureState(START), [
      down(1, 100, 100, 0, press),
      up(1, 100, 100, 10, 'left'),
    ]);
    expect(state.hover).toEqual(NO_HOVER_POINTER);
  },
);

test('under reduced motion a click on the selected country cuts back onto it with no spring', () => {
  const { state, commands } = run(
    initGestureState(START),
    [down(1, 100, 100, 0, { named: START }), move(1, 104, 100, 8), up(1, 104, 100, 16, 'left')],
    cfg({ reducedMotion: true }),
  );

  expect(landings(commands)).toEqual([]);
  expect(state.mode).toBe('idle');
  expect(state.az).toBe(azOf(START));
});

test('a mouse click where the hover names nothing steps by the half it lands on', () => {
  const { state } = run(initGestureState(START), tap('left'));

  expect(state.settledCode).toBe(ringOf(START, -1)[0]);
});

test('a touch tap steps by its half even where a mouse hovered a country before', () => {
  const { state } = run(
    initGestureState(START),
    click(pointedEast(), 'left', { pointerType: 'touch' }),
  );

  expect(state.settledCode).toBe(ringOf(START, -1)[0]);
});

test.each([1, 2])('button %i cannot grab, rotate or step the globe', (button) => {
  const start = initGestureState(START);
  const { state, commands } = run(start, [
    down(1, 100, 100, 0, { button, named: pointedEast() }),
    move(1, 140, 100, 200),
    up(1, 140, 100, 300, 'left'),
    ...click(pointedEast(), 'left', { button }),
  ]);

  expect(commands).toEqual([]);
  expect(state).toEqual(start);
});

test('a click that stops a fling steps, since a flick names nothing', () => {
  const stoppedAt = 'de';
  const flinging: GestureState = {
    ...initGestureState(START),
    mode: 'fling',
    vAz: 5,
    az: azOf(stoppedAt),
    el: elOf(stoppedAt),
  };

  const { state } = run(flinging, click(START, 'right'));

  expect(state.settledCode).not.toBe(START);
  expect(turn(azOf(stoppedAt), state.settleAz)).toBeGreaterThan(0);
});

test('a named click released under read mode lands nowhere', () => {
  const { state, commands } = run(initGestureState(START), [
    down(1, 100, 100, 0, { named: pointedEast() }),
  ]);

  const released = reduce(state, up(1, 100, 100, 0, 'left'), cfg({ readMode: true }));

  expect(landings([...commands, ...released.commands])).toEqual([]);
  expect(released.state.settledCode).toBe(START);
});

test('a drag that starts on a named country keeps its promise rather than selecting', () => {
  const { state } = run(initGestureState(START), [
    down(1, 100, 100, 0, { named: pointedEast() }),
    move(1, 140, 100, 16),
    up(1, 140, 100, 200, 'left'),
  ]);

  expect(state.settledCode).toBe(nearestAt(state.el, state.az));
  expect(state.settledCode).not.toBe(pointedEast());
});

test('repeated taps each step one country further, with no wait between them', () => {
  const { commands } = run(initGestureState(START), [
    ...tap('left', 0),
    ...tap('left', 1),
    ...tap('left', 2),
  ]);

  expect(landings(commands)).toEqual(ringOf(START, -1).slice(0, 3));
});

test('a step and a step back return every country to itself', () => {
  const unreturned: string[] = [];

  for (const { code } of COUNTRIES) {
    for (const [there, back] of [
      ['right', 'left'],
      ['left', 'right'],
    ] as const) {
      const path = landings(
        run(initGestureState(code), [...tap(there, 0), ...tap(back, 1)]).commands,
      );
      if (path[1] !== code) unreturned.push(`${code} ${there}: ${path.join(' ')}`);
    }
  }

  expect(unreturned).toEqual([]);
});

// This test walks a full ring from every starting country.
test(
  'repeated steps visit every country the starting latitude crosses, in order, before returning',
  {
    timeout: 20_000,
  },
  () => {
    const wrong: string[] = [];

    for (const { code } of COUNTRIES) {
      const ring = ringOf(code, 1);
      const walked = walk(code, 'right', ring.length);
      if (walked.join() !== ring.join() || walked.indexOf(code) !== walked.length - 1) {
        wrong.push(`${code}: ${walked.join(' ')} not ${ring.join(' ')}`);
      }
    }

    expect(wrong).toEqual([]);
  },
);

test('an outside landing restarts the row on its own latitude', () => {
  const stepped = run(initGestureState(START), [...tap('left', 0), ...tap('left', 1)]).state;

  const { commands } = run(stepped, [{ type: 'externalSelect', code: 'de' }, ...tap('right', 2)]);

  expect(landings(commands)).toEqual(['de', ...walk('de', 'right', 1)]);
});

test('a drag restarts the row on the latitude where its fling lands', () => {
  const stepped = run(initGestureState(START), [...tap('left', 0), ...tap('left', 1)]).state;
  const flung = run(stepped, [
    down(1, 100, 100, 2),
    move(1, 160, 130, 12),
    up(1, 160, 130, 12, 'right'),
    ...frames(600),
  ]).state;
  expect(flung.mode).toBe('idle');

  const { commands } = run(flung, tap('right', 3));

  expect(landings(commands)).toEqual(walk(flung.settledCode, 'right', 1));
});

test('a release at exactly the tap distance threshold still steps', () => {
  const { commands } = run(initGestureState(START), [
    down(1, 100, 100),
    move(1, 100 + TAP_MAX_PX, 100, 10),
    up(1, 100 + TAP_MAX_PX, 100, 10, 'left'),
  ]);

  expect(landings(commands)).toHaveLength(1);
});

test('a fast release past the tap distance threshold flings instead of stepping', () => {
  const { state, commands } = run(initGestureState(START), [
    down(1, 100, 100),
    move(1, 100 + TAP_MAX_PX + 1, 100, 1),
    up(1, 100 + TAP_MAX_PX + 1, 100, 1, 'left'),
  ]);

  expect(state.mode).toBe('fling');
  expect(landings(commands)).toEqual([]);
});

test('a fast return inside the tap distance still flings', () => {
  const { state, commands } = run(initGestureState(START), [
    down(1, 100, 100),
    move(1, 160, 100, 10),
    move(1, 104, 100, 30),
    up(1, 104, 100, 30, 'right'),
  ]);

  expect(state.mode).toBe('fling');
  expect(landings(commands)).toEqual([]);
});

test('a tap during an in-flight settle steps on from where that settle was heading', () => {
  const heading = 'de';
  const settling = run(initGestureState(START), [{ type: 'externalSelect', code: heading }]).state;

  const { state, commands } = run(settling, tap('right'));

  expect(state.mode).toBe('settle');
  expect(state.settledCode).not.toBe(heading);
  expect(turn(azOf(heading), state.settleAz)).toBeGreaterThan(0);
  expect(commands).toContainEqual(expect.objectContaining({ kind: 'settle', changed: true }));
});

test('a tap that stops a fling steps from where the spin stopped', () => {
  const stoppedAt = 'de';
  const flinging: GestureState = {
    ...initGestureState(START),
    mode: 'fling',
    vAz: 5,
    az: azOf(stoppedAt),
    el: elOf(stoppedAt),
  };

  const { state } = run(flinging, tap('right'));

  expect(state.settledCode).not.toBe(stoppedAt);
  expect(turn(azOf(stoppedAt), state.settleAz)).toBeGreaterThan(0);
});

test('a tap after read mode parked a fling steps from where it parked', () => {
  const parkedAt = 'de';
  const flinging: GestureState = {
    ...initGestureState(START),
    mode: 'fling',
    vAz: 5,
    az: azOf(parkedAt),
    el: elOf(parkedAt),
  };
  const parked = run(flinging, frames(1), cfg({ readMode: true })).state;

  const { state } = run(parked, tap('right'));

  expect(state.settledCode).not.toBe(parkedAt);
  expect(turn(azOf(parkedAt), state.settleAz)).toBeGreaterThan(0);
});

test('an external landing during the press wins over the tap', () => {
  const { commands } = run(initGestureState(START), [
    down(1, 100, 100),
    { type: 'externalSelect', code: 'mx' },
    up(1, 100, 100, 5, 'left'),
  ]);

  expect(landings(commands)).toEqual(['mx']);
});

test('an external landing cut in instantly during the press wins over the tap', () => {
  const { state, commands } = run(
    initGestureState(START),
    [down(1, 100, 100), { type: 'externalSelect', code: 'mx' }, up(1, 100, 100, 5, 'left')],
    cfg({ reducedMotion: true }),
  );

  expect(landings(commands)).toEqual(['mx']);
  expect(state.settledCode).toBe('mx');
});

test('an external landing that finishes settling during the press wins over the tap', () => {
  const { state, commands } = run(initGestureState(START), [
    down(1, 100, 100),
    { type: 'externalSelect', code: 'mx' },
    ...frames(600),
    up(1, 100, 100, 10_000, 'left'),
  ]);

  expect(landings(commands)).toEqual(['mx']);
  expect(state.settledCode).toBe('mx');
});

test('an external landing during a press ends the press and releases its pointer', () => {
  const { state, commands } = run(initGestureState(START), [
    down(1, 100, 100),
    { type: 'externalSelect', code: 'fi' },
  ]);

  expect(state.activePointerId).toBeNull();
  expect(commands).toContainEqual({ kind: 'releasePointer', id: 1 });
});

test('an external code outside the country list leaves the press in control', () => {
  const { state, commands } = run(initGestureState(START), [
    down(1, 100, 100),
    move(1, 200, 100, 10),
    { type: 'externalSelect', code: 'zz' },
    up(1, 200, 100, 20, 'left'),
    ...frames(600),
  ]);

  expect(landings(commands)).toHaveLength(1);
  expect(COUNTRIES.map((c) => c.code)).toContain(state.settledCode);
});

const AFTER_LANDING = [
  {
    path: 'jitters inside the tap threshold',
    events: [move(1, 107, 100, 10), up(1, 107, 100, 20, 'left')],
  },
  {
    path: 'wanders off and back',
    events: [move(1, 100, 400, 10), move(1, 100, 100, 20), up(1, 100, 100, 30, 'left')],
  },
];

test.each(
  AFTER_LANDING.flatMap((after) =>
    [false, true].map((reducedMotion) => ({ ...after, reducedMotion })),
  ),
)(
  'a press an external landing interrupts rests on that landing when the finger $path (reduced motion: $reducedMotion)',
  ({ events, reducedMotion }) => {
    const landing = 'fi';

    const { state, commands } = run(
      initGestureState(START),
      [
        down(1, 100, 100),
        { type: 'externalSelect', code: landing },
        ...frames(600),
        ...events,
        ...frames(600),
      ],
      cfg({ sensitivity: 1.4, reducedMotion }),
    );

    expect(landings(commands)).toEqual([landing]);
    expect(state.mode).toBe('idle');
    expect(state.az).toBeCloseTo(azOf(landing));
    expect(state.el).toBeCloseTo(elOf(landing));
  },
);

test('a drag past the tap threshold after an external landing neither flings nor snaps away from it', () => {
  const landing = 'fi';

  const { state, commands } = run(initGestureState(START), [
    down(1, 100, 100),
    { type: 'externalSelect', code: landing },
    move(1, 160, 130, 10),
    up(1, 160, 130, 10, 'right'),
    ...frames(600),
  ]);

  expect(landings(commands)).toEqual([landing]);
  expect(state.az).toBeCloseTo(azOf(landing));
  expect(state.el).toBeCloseTo(elOf(landing));
});

test('a pointer cancel after an external landing keeps that landing', () => {
  const landing = 'fi';

  const { state, commands } = run(initGestureState(START), [
    down(1, 100, 100),
    { type: 'externalSelect', code: landing },
    { type: 'pointerCancel', id: 1 },
    ...frames(600),
  ]);

  expect(landings(commands)).toEqual([landing]);
  expect(state.az).toBeCloseTo(azOf(landing));
  expect(state.el).toBeCloseTo(elOf(landing));
});

test('an external select that repeats the current landing leaves a press free to step', () => {
  const stepped = run(initGestureState(START), tap('left', 0)).state;

  const { commands } = run(stepped, [
    down(1, 100, 100, 1),
    { type: 'externalSelect', code: stepped.settledCode },
    up(1, 100, 100, 1, 'left'),
  ]);

  expect(landings(commands)).toEqual(walk(START, 'left', 2).slice(1));
});

test('a tap released under read mode steps nowhere', () => {
  const pressed = run(initGestureState(START), [down(1, 100, 100)]).state;

  const { state, commands } = run(pressed, [up(1, 100, 100, 5, 'left')], cfg({ readMode: true }));

  expect(landings(commands)).toEqual([]);
  expect(state.settledCode).toBe(START);
  expect(state.settleAz).toBeCloseTo(azOf(START));
});

test('a tap released under read mode resumes the settle its press froze', () => {
  const heading = 'de';
  const settling = run(initGestureState(START), [{ type: 'externalSelect', code: heading }]).state;
  const pressed = run(settling, [down(1, 100, 100)]).state;

  const { state } = run(pressed, [up(1, 100, 100, 5, 'left')], cfg({ readMode: true }));

  expect(state.mode).toBe('settle');
  expect(state.settleAz).toBeCloseTo(azOf(heading));
});

test('pointerCancel snaps to a country so it never rests on open ocean', () => {
  const start = initGestureState(START);
  const dragging: GestureState = {
    ...start,
    mode: 'drag',
    activePointerId: 1,
  };
  const { commands } = run(dragging, [{ type: 'pointerCancel', id: 1 }], CFG);

  const settle = commands.find((c) => c.kind === 'settle');
  expect(settle).toBeDefined();
  expect(settle).toMatchObject({ origin: 'external' });
  expect(commands).toContainEqual({ kind: 'releasePointer', id: 1 });
});

test('a cancelled press re-lands where it rests instead of stepping', () => {
  const { commands } = run(initGestureState(START), [
    down(1, 100, 100),
    { type: 'pointerCancel', id: 1 },
  ]);

  expect(commands).toContainEqual({
    kind: 'settle',
    code: START,
    changed: false,
    viaTap: false,
    origin: 'external',
  });
});

test('externalSelect settles to a new ?cc= country', () => {
  const { state, commands } = run(initGestureState(START), [
    { type: 'externalSelect', code: 'mx' },
  ]);

  expect(state.settleAz).toBeCloseTo(azOf('mx'));
  expect(commands).toContainEqual({
    kind: 'settle',
    code: 'mx',
    changed: true,
    viaTap: false,
    origin: 'external',
  });
});

test('externalSelect no-ops when the target already matches the landing', () => {
  const { commands } = run(initGestureState(START), [{ type: 'externalSelect', code: START }]);

  expect(commands).toEqual([]);
});

test('a fling hands off to the snap spring once it slows below threshold', () => {
  const slow: GestureState = {
    ...initGestureState(START),
    mode: 'fling',
    vAz: 1,
    vEl: 0,
  };
  const { commands } = run(slow, [{ type: 'frame', dt: 0.016, rng: half }], CFG);

  expect(commands.some((c) => c.kind === 'settle')).toBe(true);
});

test('a frame in read mode parks an in-flight fling instead of drifting', () => {
  const flinging: GestureState = {
    ...initGestureState(START),
    mode: 'fling',
    vAz: 5,
  };
  const { state } = run(
    flinging,
    [{ type: 'frame', dt: 0.016, rng: half }],
    cfg({ readMode: true }),
  );

  expect(state.mode).toBe('idle');
  expect(state.vAz).toBe(0);
});

test('a settle converges to idle once the camera sits on the target', () => {
  const settling: GestureState = {
    ...initGestureState(START),
    mode: 'settle',
    az: azOf('ca'),
    el: elOf('ca'),
    settleAz: azOf('ca'),
    settleEl: elOf('ca'),
    vAz: 0,
    vEl: 0,
  };
  const { state } = run(settling, [{ type: 'frame', dt: 0.016, rng: half }]);

  expect(state.mode).toBe('idle');
});

test('a settle step clamps elevation to the pole guard despite outward velocity', () => {
  const EL_LIMIT = 75 * DEG;
  const settling: GestureState = {
    ...initGestureState(START),
    mode: 'settle',
    az: azOf(START),
    el: EL_LIMIT,
    settleAz: azOf(START),
    settleEl: elOf(START),
    vAz: 0,
    vEl: 10,
  };
  const { state } = run(settling, [{ type: 'frame', dt: 0.016, rng: half }]);

  expect(state.el).toBeLessThanOrEqual(EL_LIMIT);
});

test('reduced motion cuts straight to the stepped country with no settle glide', () => {
  const { state } = run(initGestureState(START), tap('left'), cfg({ reducedMotion: true }));

  expect(state.mode).toBe('idle');
  expect(state.settledCode).not.toBe(START);
  expect(state.az).toBeCloseTo(state.settleAz);
});
