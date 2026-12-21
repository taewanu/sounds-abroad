import { expect, test, vi } from 'vitest';

import { globeContext, GlobeContextUnavailable } from './globe-context';

test('keeps the preferred WebGL context without allocating a second one', () => {
  const canvas = document.createElement('canvas');
  const preferred = { canvas };
  const getContext = vi.fn().mockReturnValue(preferred);
  canvas.getContext = getContext;
  expect(globeContext(canvas)).toBe(preferred);
  expect(getContext).toHaveBeenCalledExactlyOnceWith('webgl2', {
    antialias: true,
    powerPreference: 'high-performance',
  });
});

test('uses the browser defaults on the same canvas when preferred attributes fail', () => {
  const canvas = document.createElement('canvas');
  const fallback = { canvas };
  const getContext = vi.fn().mockReturnValueOnce(null).mockReturnValueOnce(fallback);
  canvas.getContext = getContext;
  expect(globeContext(canvas)).toBe(fallback);
  expect(getContext).toHaveBeenLastCalledWith('webgl2');
});

test('reports missing WebGL only when both attempts fail', () => {
  const canvas = document.createElement('canvas');
  canvas.getContext = vi.fn().mockReturnValue(null);
  expect(() => globeContext(canvas)).toThrow(GlobeContextUnavailable);
});
