import {
  LineBasicMaterial,
  type Material,
  MeshBasicMaterial,
  ShaderLib,
  Vector3,
  type WebGLRenderer,
} from 'three';
import { describe, expect, test } from 'vitest';

import {
  LENS_DRAG_MAGNIFY,
  LENS_RADIUS,
  LENS_REST_MAGNIFY,
  LENS_TOUCH_MAGNIFY,
  lensPoint,
  lensTarget,
  lensUniforms,
  magnifiedAngle,
  patchLens,
  rampToward,
  unlensPoint,
} from './country-lens';

describe('lensTarget', () => {
  test('motion uses drag zoom while moving and resting zoom when stopped', () => {
    for (const coarse of [true, false]) {
      expect(lensTarget('motion', false, coarse)).toBe(lensTarget('promise', false, coarse));
      expect(lensTarget('motion-rest', false, coarse)).toBe(LENS_REST_MAGNIFY);
    }
  });

  test('a coarse pointer increases drag magnification without changing hover or rest', () => {
    expect(lensTarget('promise', false, false)).toBe(2.4);
    expect(lensTarget('promise', false, true)).toBe(2.8);
    expect(lensTarget('preview', false, true)).toBe(2.4);
    expect(lensTarget('rest', false, true)).toBe(1.2);
    expect(lensTarget('off', false, true)).toBe(1);
    expect(lensTarget('promise', true, true)).toBe(1);
  });

  test('a promise magnifies more strongly than the resting emphasis, which still magnifies', () => {
    expect(lensTarget('promise', false)).toBeGreaterThan(lensTarget('rest', false));
    expect(lensTarget('rest', false)).toBeGreaterThan(1);
  });

  test('a touch fling too fast to read switches the lens off', () => {
    expect(lensTarget('off', false)).toBe(1);
  });

  test('reduced motion switches the lens off for every emphasis', () => {
    const emphases = ['promise', 'rest', 'off', 'motion', 'motion-rest'] as const;

    for (const emphasis of emphases) expect(lensTarget(emphasis, true)).toBe(1);
  });
});

describe('magnifiedAngle', () => {
  test('leaves the axis on the axis and everything at or past the lens edge in place', () => {
    expect(magnifiedAngle(0, LENS_DRAG_MAGNIFY)).toBe(0);
    expect(magnifiedAngle(LENS_RADIUS, LENS_DRAG_MAGNIFY)).toBe(LENS_RADIUS);
    expect(magnifiedAngle(2 * LENS_RADIUS, LENS_DRAG_MAGNIFY)).toBe(2 * LENS_RADIUS);
  });

  test('magnifies the axis by the requested gain', () => {
    const theta = 1e-5;

    expect(magnifiedAngle(theta, LENS_DRAG_MAGNIFY) / theta).toBeCloseTo(LENS_DRAG_MAGNIFY, 3);
  });

  test.each([LENS_REST_MAGNIFY, LENS_DRAG_MAGNIFY, LENS_TOUCH_MAGNIFY])(
    'never folds the lens over itself at a gain of %s',
    (magnification) => {
      const angles = Array.from({ length: 101 }, (_, i) => (i / 100) * LENS_RADIUS);

      const mapped = angles.map((theta) => magnifiedAngle(theta, magnification));

      for (let i = 1; i < mapped.length; i++) expect(mapped[i]).toBeGreaterThan(mapped[i - 1]);
    },
  );

  test('meets the unlensed globe at the edge without a crease', () => {
    const h = 1e-6;

    const slope =
      (magnifiedAngle(LENS_RADIUS, LENS_DRAG_MAGNIFY) -
        magnifiedAngle(LENS_RADIUS - h, LENS_DRAG_MAGNIFY)) /
      h;

    expect(slope).toBeCloseTo(1, 3);
  });
});

describe('lensPoint', () => {
  const axis = new Vector3(0, 0, 1);
  const inside = new Vector3(Math.sin(LENS_RADIUS / 3), 0, Math.cos(LENS_RADIUS / 3));

  test('moves a point inside the lens away from the axis along their great circle', () => {
    const out = lensPoint(new Vector3(), inside, axis, LENS_DRAG_MAGNIFY);

    expect(out.length()).toBeCloseTo(1);
    expect(out.y).toBeCloseTo(0);
    expect(Math.acos(out.dot(axis))).toBeCloseTo(
      magnifiedAngle(LENS_RADIUS / 3, LENS_DRAG_MAGNIFY),
    );
  });

  test('leaves a point outside the lens, and any point under no gain, where it is', () => {
    const outside = new Vector3(1, 0, 0);

    expect(lensPoint(new Vector3(), outside, axis, LENS_DRAG_MAGNIFY)).toEqual(outside);
    expect(lensPoint(new Vector3(), inside, axis, 1)).toEqual(inside);
  });
});

describe('unlensPoint', () => {
  const axis = new Vector3(0, 0, 1);

  test.each([LENS_REST_MAGNIFY, LENS_DRAG_MAGNIFY, LENS_TOUCH_MAGNIFY])(
    'returns every point inside the lens to where it was before a gain of %s moved it',
    (magnification) => {
      for (const fraction of [0.01, 0.25, 0.5, 0.9]) {
        const theta = fraction * LENS_RADIUS;
        const point = new Vector3(Math.sin(theta), 0, Math.cos(theta));
        const drawn = lensPoint(new Vector3(), point, axis, magnification);

        const back = unlensPoint(new Vector3(), drawn, axis, magnification);

        expect(back.distanceTo(point)).toBeLessThan(1e-9);
      }
    },
  );

  test('may write into the point it reads', () => {
    const drawn = new Vector3(Math.sin(0.2), 0, Math.cos(0.2));
    const expected = unlensPoint(new Vector3(), drawn, axis, LENS_DRAG_MAGNIFY);

    expect(unlensPoint(drawn, drawn, axis, LENS_DRAG_MAGNIFY).distanceTo(expected)).toBe(0);
  });
});

describe('rampToward', () => {
  test('covers 95% of the distance within the stated duration without passing the target', () => {
    const after = rampToward(1, 2, 200, 0.2);

    expect(after - 1).toBeCloseTo(0.95, 2);
    expect(after).toBeLessThan(2);
  });

  test('falls as readily as it rises', () => {
    const rising = rampToward(0, 1, 150, 1 / 60);
    const falling = rampToward(1, 0, 150, 1 / 60);

    expect(1 - falling).toBeCloseTo(rising);
  });

  test('jumps straight to the target when no duration is given', () => {
    expect(rampToward(1, 2, 0, 1 / 60)).toBe(2);
  });
});

type Patched = Parameters<NonNullable<Material['onBeforeCompile']>>[0];

// Compiles the patch against the shader source three hands the material, so a chunk
// name missing from it fails here rather than as a silently unlensed layer.
function compile(material: Material, source: string): Patched {
  patchLens(material);
  const shader = { uniforms: {}, vertexShader: source, fragmentShader: '' } as unknown as Patched;
  material.onBeforeCompile(shader, {} as WebGLRenderer);
  return shader;
}

test.each([
  ['a country fill', () => new MeshBasicMaterial()],
  ['an outline', () => new LineBasicMaterial()],
])('patchLens bends %s through the lens', (_layer, make) => {
  const shader = compile(make(), ShaderLib.basic.vertexShader);

  expect(shader.vertexShader).not.toContain('#include <begin_vertex>');
  expect(shader.vertexShader).toContain('lensApply( position )');
  expect(shader.vertexShader).toContain('uniform vec3 uLensAxis');
});

test('every lensed layer reads one uniform set, so they bend together', () => {
  const fill = compile(new MeshBasicMaterial(), ShaderLib.basic.vertexShader);
  const outline = compile(new LineBasicMaterial(), ShaderLib.basic.vertexShader);

  expect(fill.uniforms.uLensAxis).toBe(lensUniforms.uLensAxis);
  expect(outline.uniforms.uLensMagnify).toBe(lensUniforms.uLensMagnify);
});

test('a material is patched once however often it is updated', () => {
  const material = new MeshBasicMaterial();

  patchLens(material);
  const first = material.onBeforeCompile;
  patchLens(material);

  expect(material.onBeforeCompile).toBe(first);
});
