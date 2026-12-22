import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import type { Group, Mesh, Points } from 'three';

import { createSnowfall } from './snow';
import { createLedgeSnow } from './snow-ledges';

const vertexShader = `
  attribute vec4 flake;
  uniform float pixels;
  varying vec3 detail;
  void main() {
    vec4 view = modelViewMatrix * vec4(position, 1.);
    gl_Position = projectionMatrix * view;
    gl_PointSize = max(1., flake.x * pixels / -view.z);
    detail = flake.yzw;
  }
`;

const fragmentShader = `
  varying vec3 detail;
  uniform float time;
  void main() {
    vec2 p = gl_PointCoord * 2. - 1.;
    float r = length(p);
    vec3 color = vec3(.84, .94, 1.);
    float mask;
    if (detail.y < .5) {
      mask = 1. - smoothstep(.18, 1., length(vec2(1.65 * p.x + .38 * p.y, p.y)));
    } else if (detail.y > 3.5 || detail.y < 1.5) {
      // Overlapping tufts keep the core dense while softening only the outer fibres.
      float a = atan(p.y, p.x) + detail.z;
      float edge = r + .065 * sin(3. * a) + .045 * cos(7. * a);
      float grain = fract(sin(dot(floor(p * 13.), vec2(41.7, 23.1)) + detail.z) * 4375.);
      float core = detail.y > 3.5 ? .54 : .28;
      mask = 1. - smoothstep(core, .97, edge + .13 * (grain - .5));
      float shade = smoothstep(-.24, .96, p.y + .22 * (grain - .5));
      color = mix(vec3(.97, .99, 1.), vec3(.63, .8, .94), shade);
    } else if (detail.y > 2.5) {
      mask = exp(-3.5 * r * r) * (1. - smoothstep(.75, 1., r));
    } else {
      // Fold the crystal into six arms, each with a pair of branches.
      float angle = atan(p.y, p.x) + detail.z + .7 * time * sin(detail.z);
      float a = abs(mod(angle + .523599, 1.047198) - .523599);
      vec2 arm = r * vec2(cos(a), sin(a));
      float branch = abs(arm.x - arm.y - .43) + max(0., arm.y - .22);
      mask = (1. - smoothstep(.025, .15, min(arm.y, branch))) * (1. - smoothstep(.76, 1., r));
    }
    gl_FragColor = vec4(color, mask * detail.x);
  }
`;

export function Snowfall({ onSheetHeight }: { onSheetHeight: (height: number) => void }) {
  const sheetHeight = useRef<number | null>(null);
  const group = useRef<Group>(null);
  const cap = useRef<Mesh>(null);
  const points = useRef<Points>(null);
  const snow = useMemo(() => createSnowfall(), []);
  const ledges = useMemo(() => createLedgeSnow(), []);
  const overlay = useRef<{ ctx: CanvasRenderingContext2D; sprite: HTMLCanvasElement } | null>(null);
  useEffect(() => {
    // The globe canvas moves behind the sheet, but falling powder crosses its front.
    const layer = document.createElement('canvas');
    layer.className = 'pointer-events-none fixed inset-0 z-[46] h-full w-full';
    layer.setAttribute('aria-hidden', 'true');
    document.body.append(layer);
    const ctx = layer.getContext('2d');
    if (ctx) overlay.current = { ctx, sprite: powderSprite() };
    const onClick = (event: MouseEvent) => {
      for (const edge of ledges.surfaces) {
        if (edge.movesWithSheet || edge.name === 'map') continue;
        if (event.target instanceof Node && edge.element()?.contains(event.target))
          edge.pressed = true;
      }
    };
    document.addEventListener('click', onClick, true);
    return () => {
      document.removeEventListener('click', onClick, true);
      overlay.current = null;
      layer.remove();
    };
  }, [ledges]);

  useFrame(({ camera, gl, size }, delta) => {
    const cloud = points.current;
    if (!cloud || !group.current || !cap.current || delta <= 0 || !size.width || !size.height)
      return;
    group.current.quaternion.copy(camera.quaternion);
    cap.current.geometry.attributes.position.needsUpdate = true;
    snow.update(camera, gl.domElement.height, delta);
    const canvas = gl.domElement.getBoundingClientRect();
    let remainingRise = 0;
    for (const surface of ledges.surfaces) {
      const element = surface.element();
      const bounds = element?.getBoundingClientRect();
      if (surface.name === 'sheet' && bounds) {
        // Until the drag commits, the sheet can still travel to the top.
        const target = Number(element?.getAttribute('data-snow-target-pct') ?? 0);
        remainingRise = Math.max(0, bounds.top - (bounds.height * target) / 100);
      }
      if (surface.name === 'sheet' && (bounds?.height ?? 0) !== sheetHeight.current) {
        sheetHeight.current = bounds?.height ?? 0;
        onSheetHeight(sheetHeight.current);
      }
      ledges.measure(surface, bounds, delta);
    }
    ledges.update(snow, canvas, camera, delta, remainingRise);
    if (overlay.current)
      drawPowder(overlay.current.ctx, overlay.current.sprite, ledges, canvas.width, canvas.height);
    cloud.geometry.attributes.position.needsUpdate = true;
    cloud.geometry.attributes.flake.needsUpdate = true;
  });

  return (
    <group ref={group}>
      <mesh ref={cap} frustumCulled={false}>
        <bufferGeometry>
          <bufferAttribute attach="index" args={[snow.cap.indices, 1]} />
          <bufferAttribute attach="attributes-position" args={[snow.cap.positions, 3]} />
          <bufferAttribute attach="attributes-color" args={[snow.cap.colors, 3]} />
        </bufferGeometry>
        <meshBasicMaterial vertexColors />
      </mesh>
      <points ref={points} frustumCulled={false} renderOrder={1}>
        <bufferGeometry>
          <bufferAttribute attach="attributes-position" args={[snow.positions, 3]} />
          <bufferAttribute attach="attributes-flake" args={[snow.details, 4]} />
        </bufferGeometry>
        <shaderMaterial
          transparent
          depthWrite={false}
          args={[snow.material]}
          vertexShader={vertexShader}
          fragmentShader={fragmentShader}
        />
      </points>
    </group>
  );
}

// Reuse one tuft for the entire bank instead of rebuilding paths for every grain each frame.
function powderSprite() {
  const sprite = document.createElement('canvas');
  sprite.width = sprite.height = 24;
  const ctx = sprite.getContext('2d')!;
  const tint = ctx.createLinearGradient(0, 6, 0, 23);
  tint.addColorStop(0, '#fff');
  tint.addColorStop(0.55, '#e2efff');
  tint.addColorStop(1, '#91bcdc');
  ctx.fillStyle = tint;
  for (let i = 0; i < 32; i++) {
    const angle = (i * Math.PI) / 16;
    const radius = 10.7 + 0.8 * Math.cos(5 * angle) + 0.5 * Math.sin(9 * angle);
    ctx.lineTo(12 + radius * Math.cos(angle), 12 + radius * Math.sin(angle));
  }
  ctx.fill();
  return sprite;
}

function drawPowder(
  ctx: CanvasRenderingContext2D,
  sprite: HTMLCanvasElement,
  ledges: ReturnType<typeof createLedgeSnow>,
  width: number,
  height: number,
) {
  const scale = Math.min(2, window.devicePixelRatio);
  if (
    ctx.canvas.width !== Math.round(width * scale) ||
    ctx.canvas.height !== Math.round(height * scale)
  ) {
    ctx.canvas.width = Math.round(width * scale);
    ctx.canvas.height = Math.round(height * scale);
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
  }
  ctx.clearRect(0, 0, width, height);
  const map = ledges.surfaces.find((e) => e.name === 'map')?.bounds;
  for (const grain of ledges.grains) {
    const { x, y, size, support } = grain;
    if (
      map &&
      support?.movesWithSheet &&
      x >= map.left &&
      x < map.left + map.width &&
      y > map.top &&
      y < map.top + map.height
    )
      continue;
    const stretch = support ? 1.28 : 1;
    const rx = (size * stretch) / 2;
    const ry = size / (2 * stretch);
    ctx.drawImage(sprite, x - rx, y - ry, rx * 2, ry * 2);
  }
}
