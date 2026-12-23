import type { Camera } from 'three';

import type { createSnowfall } from './snow';

type Snow = ReturnType<typeof createSnowfall>;
type Bounds = Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>;
const gravity = 590;
const names = ['country', 'shuffle', 'map', 'sheet', 'grip'] as const;
type Name = (typeof names)[number];

interface Grain {
  support?: Surface;
  skip?: Name | 'lift';
  fraction: number;
  size: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
}

function surface(name: Name) {
  let node: Element | null = null;
  return {
    name,
    movesWithSheet: name === 'sheet' || name === 'grip',
    bounds: undefined as Bounds | undefined,
    lastTop: 0,
    speed: 0,
    pressed: false,
    heights: new Float32Array(0),
    element() {
      if (!node?.isConnected) node = document.querySelector('[data-snow-ledge="' + name + '"]');
      return node;
    },
  };
}

type Surface = ReturnType<typeof surface>;

function place(grain: Grain, edge: Surface) {
  const bounds = edge.bounds;
  if (!bounds?.width || !bounds.height) return false;
  const { width, height, left, top } = bounds;
  const radius = Math.min(
    width / 2,
    height / 2,
    edge.name === 'sheet' || edge.name === 'map' ? 16 : 22,
  );
  const x = grain.fraction * width;
  const corner = Math.max(0, radius - Math.min(x, width - x));
  const column = Math.floor(grain.fraction * edge.heights.length);
  const depth = edge.heights[column];
  const limit = edge.name === 'sheet' ? 5 : 3;
  if (corner > radius * 0.7 || depth >= limit) return false;
  grain.x = left + x;
  grain.y = top + radius - Math.sqrt(radius * radius - corner * corner) - depth - grain.size * 0.23;
  edge.heights[column] += grain.size * 0.52;
  grain.support = edge;
  return true;
}

export function createLedgeSnow() {
  const surfaces = names.map(surface);
  const grains: Grain[] = [];
  const sheet = surfaces.find((edge) => edge.name === 'sheet')!;
  let sheetResized = false;
  let rise = 0;
  let liftSpeed = 0;
  let previousCentreY: number | undefined;
  let previousFocal: number | undefined;

  function measure(edge: Surface, bounds: Bounds | undefined, delta: number) {
    if (edge === sheet) sheetResized = !!edge.bounds && edge.bounds.height !== bounds?.height;
    edge.lastTop = edge.bounds?.top ?? bounds?.top ?? 0;
    edge.bounds = bounds;
    edge.speed = bounds ? (bounds.top - edge.lastTop) / delta : 0;
    const columns = Math.ceil((bounds?.width ?? 0) / 4);
    if (edge.heights.length !== columns) edge.heights = new Float32Array(columns);
    else edge.heights.fill(0);
  }

  function catchAt(x: number, from: number, y: number, size: number, returning?: Grain) {
    for (const edge of surfaces) {
      const b = edge.bounds;
      if (
        edge.name === returning?.skip ||
        (edge.movesWithSheet && returning?.skip === 'lift') ||
        !b ||
        b.top <= 0 ||
        edge.pressed ||
        Math.abs(edge.speed) > 90
      )
        continue;
      if (from > edge.lastTop || y < b.top || x < b.left || x >= b.left + b.width) continue;
      // Only powder that spills over the sheet can reach the handle.
      if (!returning && edge.name === 'grip') continue;
      const grain = returning ?? { x, y, vx: 0, vy: 0, size, fraction: 0 };
      grain.fraction = (x - b.left) / b.width;
      if (!place(grain, edge)) continue;
      if (!returning) grains.push(grain);
      return true;
    }
    return false;
  }

  function update(snow: Snow, canvas: Bounds, camera: Camera, delta: number, liftTo?: number) {
    for (const edge of surfaces) {
      if (edge.bounds && edge.bounds.top >= canvas.height) edge.bounds = undefined;
    }
    const dt = Math.min(delta, 0.05);
    const focal = (canvas.height * camera.projectionMatrix.elements[5]) / 2;
    const distance = camera.position.length();
    const cx = canvas.left + canvas.width / 2;
    const cy = canvas.top + canvas.height / 2;
    const top = sheet.bounds?.top;
    const lifting = liftTo !== undefined && top !== undefined && sheet.speed <= 0;
    rise = lifting ? rise + (sheet.lastTop - top) : 0;
    liftSpeed = rise > 0 ? Math.max(-sheet.speed, liftSpeed * Math.exp(-delta)) : 0;
    const remaining = lifting ? top - liftTo : 0;
    const arrived = remaining < 0.5;
    const progress = rise === 0 ? 0 : arrived ? 1 : rise / (rise + remaining);
    for (const g of grains) {
      const edge = g.support;
      if (!edge) continue;
      if (edge.movesWithSheet && progress > 0 && edge.bounds) {
        // Keep the pile on the moving rim until the final part of the lift.
        const releaseAt = 0.76 + 0.034 * g.size;
        if (progress < releaseAt && place(g, edge)) continue;
        g.y += edge.bounds.top - edge.lastTop;
        g.skip = 'lift';
        // Limit the upward arc to the space above the rim.
        const launch = Math.min(360, liftSpeed, Math.sqrt(2 * gravity * Math.max(0, g.y)));
        g.vy = -launch * (0.45 + Math.random() * 0.5);
      } else {
        if (
          edge.bounds &&
          edge.bounds.top > 0 &&
          !edge.pressed &&
          ((edge.movesWithSheet && (sheetResized || edge.speed <= 0)) ||
            Math.abs(edge.speed) < 55 + g.size * 58) &&
          place(g, edge)
        )
          continue;
        g.skip = edge.name === 'sheet' && g.size < 5 ? undefined : edge.name;
        g.vy = Math.max(-160, Math.min(0, edge.speed * 0.32)) - Math.random() * 70;
      }
      g.support = undefined;
      g.vx = (Math.random() - 0.5) * 145;
    }

    for (let i = grains.length - 1; i >= 0; i--) {
      const g = grains[i];
      if (g.support) continue;
      if (g.skip === 'lift' && sheet.speed > 0) g.skip = undefined;
      const from = g.y;
      g.vy += gravity * dt;
      const dx = g.x - cx;
      const dy = g.y - cy;
      const flow = dt / (1 + (dx * dx + dy * dy) / (canvas.height * canvas.height * 0.12));
      const turn = snow.airflow.z * flow;
      const pull = snow.airflow.length() * flow * 0.45;
      g.x += g.vx * dt + dy * turn - dx * pull;
      g.y += g.vy * dt - dx * turn - dy * pull;
      if (g.y > from && catchAt(g.x, from, g.y, g.size, g)) continue;
      if (g.y - g.size > canvas.height || g.x + g.size < 0 || g.x - g.size > canvas.width)
        grains.splice(i, 1);
    }

    for (let i = 0; i < snow.flakes.length; i++) {
      const f = snow.flakes[i];
      if (f.state !== 'falling' && f.state !== 'loose') continue;
      const scale = focal / (distance - f.position.z);
      const size = f.size * scale;
      if (size < 1.6 || size > 6.4) continue;
      const y = cy - f.position.y * scale;
      const x = cx + f.position.x * scale;
      const from = (previousCentreY ?? cy) - f.previousY * (previousFocal ?? focal);
      if (catchAt(x, from, y, size)) {
        f.state = 'caught';
        snow.details[i * 4 + 1] = 0;
      }
    }
    previousCentreY = cy;
    previousFocal = focal;
    if (arrived) {
      rise = 0;
      liftSpeed = 0;
    }
    for (const edge of surfaces) edge.pressed = false;
  }
  return { surfaces, grains, measure, update };
}
