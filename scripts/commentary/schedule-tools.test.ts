import { expect, test } from 'vitest';

import { selectScheduleTools } from './schedule-tools';

test('a working client takes precedence over a broken shim beside the package manager', () => {
  const selected = selectScheduleTools(
    ['/shims/pnpm'],
    ['/shims/codex', '/standalone/codex'],
    (command, path) =>
      command === '/shims/pnpm' ||
      (command === '/standalone/codex' && path.includes('/standalone:/shims')),
    (path) => path.split(':')[1] + '/codex',
  );
  expect(selected.path.split(':').slice(1, 3)).toEqual(['/standalone', '/shims']);
});

test('a later package manager can launch when the first shim cannot', () => {
  const { pnpm } = selectScheduleTools(
    ['/first/pnpm', '/second/pnpm'],
    ['/tools/codex'],
    (command) => command !== '/first/pnpm',
    () => '/tools/codex',
  );
  expect(pnpm).toBe('/second/pnpm');
});

test('failure identifies the unusable tool', () => {
  const select = (works: string) =>
    selectScheduleTools(
      ['/bin/pnpm'],
      ['/bin/codex'],
      (command) => command === works,
      () => '/bin/codex',
    );
  expect(() => select('codex')).toThrow('pnpm');
  expect(() => select('/bin/pnpm')).toThrow('codex');
});

test('a different executable earlier on the scheduled path cannot stand in for a vetted client', () => {
  expect(() =>
    selectScheduleTools(
      ['/bin/pnpm'],
      ['/tools/codex'],
      () => true,
      () => '/other/codex',
    ),
  ).toThrow('codex');
});

test('a missing interpreter cannot let a later binary pass the selected client probe', () => {
  const { path } = selectScheduleTools(
    ['/second/pnpm'],
    ['/first/codex', '/second/codex'],
    (command) => command !== '/first/codex',
    (search) => search.split(':')[1] + '/codex',
  );
  expect(path.split(':')[1]).toBe('/second');
});
