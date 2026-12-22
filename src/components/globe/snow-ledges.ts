import type { Camera } from 'three';

import type { createSnowfall } from './snow';

type Snow = ReturnType<typeof createSnowfall>;
type Bounds = Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>;

interface Grain {
  fraction: number;
  size: number;
  height: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  flight: number;
}

const ledges = { sheet: 640, country: 110, shuffle: 24 };
export const ledgeCapacity = ledges.sheet + ledges.country + ledges.shuffle;

export function createSnowLedge(name: keyof typeof ledges) {
  const grains: Grain[] = [];
  const sheet = name === 'sheet';
  let lastTop = 0;
  let visible = false;
  let pressed = false;
  let node: Element | null = null;
  function element() {
    if (!node?.isConnected) node = document.querySelector('[data-snow-ledge="' + name + '"]');
    return node;
  }

  function update(
    snow: Snow,
    offset: number,
    canvas: Bounds,
    bounds: Bounds | undefined,
    camera: Camera,
    delta: number,
  ) {
    if (!bounds || !bounds.width || bounds.top <= 0 || bounds.top >= canvas.height) {
      grains.length = 0;
      pressed = false;
      visible = false;
      return offset;
    }
    const { left, top, width, height } = bounds;
    const radius = Math.min(width / 2, sheet ? 16 : height / 2);
    const span = width - radius;
    const limit = Math.min(ledges[name], Math.ceil(span / 1.7));
    const speed = visible ? (top - lastTop) / delta : 0;
    const dt = Math.min(0.05, delta);

    function deposit(fraction: number) {
      const depth = 0.35 + 0.65 * Math.sin(fraction * 17 + Math.sin(fraction * 30)) ** 2;
      grains.push({
        fraction,
        size: 4 + Math.random() * 4,
        height: Math.random() * depth * (sheet ? 5 : 2.5),
        x: 0,
        y: 0,
        vx: 0,
        vy: 0,
        flight: 0,
      });
    }

    if (grains.length > limit) grains.length = limit;
    if (!visible) {
      for (let i = 0; i < limit / 3; i++) deposit(Math.random());
    }
    visible = true;
    lastTop = top;

    const focal = (canvas.height * camera.projectionMatrix.elements[5]) / 2;
    const distance = camera.position.length();
    const cx = canvas.left + canvas.width / 2;
    const cy = canvas.top + canvas.height / 2;
    const start = left + radius / 2;
    if (grains.length < limit && Math.abs(speed) < 30) {
      // Project the last step of each falling flake onto the moving canvas.
      for (let i = 0; i < snow.flakes.length; i++) {
        const f = snow.flakes[i];
        if (f.state !== 'falling') continue;
        const scale = focal / (distance - f.position.z);
        const y = cy - f.position.y * scale;
        if (y < top || y - f.speed * dt * scale >= top) continue;
        const fraction = (cx + f.position.x * scale - start) / span;
        if (fraction < 0 || fraction > 1) continue;
        deposit(fraction);
        if (grains.length >= limit) break;
      }
    }

    // Place deposits in front of the globe but behind the DOM controls.
    const unit = (distance - 2) / focal;
    for (let i = grains.length - 1; i >= 0; i--) {
      const g = grains[i];
      if (!g.flight) {
        const x = radius / 2 + g.fraction * span;
        const corner = Math.max(0, radius - Math.min(x, width - x));
        g.x = left + x;
        g.y = top + radius - Math.sqrt(radius * radius - corner * corner) - g.height;
        if (pressed || Math.abs(speed) > 45 + g.size * 35) {
          g.vx = (Math.random() - 0.5) * 210;
          g.vy = Math.max(-650, Math.min(0, speed)) - 45 - Math.random() * 115;
          g.flight = dt;
        }
      } else {
        g.flight += dt;
        g.vy += 680 * dt;
        g.x += g.vx * dt;
        g.y += g.vy * dt;
        if (g.flight > 0.62) {
          grains.splice(i, 1);
          continue;
        }
      }
      const pos = offset * 3;
      const attr = offset * 4;
      snow.positions[pos] = (g.x - cx) * unit;
      snow.positions[pos + 1] = (cy - g.y) * unit;
      snow.positions[pos + 2] = 2;
      snow.details[attr] = g.size * unit * (g.flight ? 1 - g.flight : 2.2);
      snow.details[attr + 1] = Math.min(1, (0.62 - g.flight) * 4);
      snow.details[attr + 2] = g.flight ? 4 : 5;
      snow.details[attr + 3] = g.fraction * 100;
      offset++;
    }
    pressed = false;
    return offset;
  }

  return {
    element,
    update,
    press: () => {
      if (!sheet) pressed = true;
    },
  };
}
