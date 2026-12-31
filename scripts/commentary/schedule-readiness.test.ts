import { expect, test } from 'vitest';

import { isScheduledPreflight, readinessMarker, shellCommand } from './schedule-readiness';

const settings = { dev: 1, ino: 2, size: 3, mtimeMs: 4 };

test('a configuration receipt identifies the checkout, scheduled path and settings revision', () => {
  const marker = readinessMarker('/checkout', '/bin', settings);
  expect(readinessMarker('/checkout', '/bin', { ...settings })).toBe(marker);
  expect(readinessMarker('/other', '/bin', settings)).not.toBe(marker);
  expect(readinessMarker('/checkout', '/other/bin', settings)).not.toBe(marker);
  expect(readinessMarker('/checkout', '/bin', { ...settings, mtimeMs: 5 })).not.toBe(marker);
});

test('the explicit local preflight requires the scheduled path and its marker', () => {
  const environment = {
    COMMENTARY_SCHEDULE_PREFLIGHT: '1',
    npm_lifecycle_event: 'commentary:run:local',
    PATH: '/checkout/node_modules/.bin:/bin',
  };
  expect(isScheduledPreflight('/bin', environment)).toBe(true);
  expect(isScheduledPreflight('/bin', { ...environment, COMMENTARY_SCHEDULE_PREFLIGHT: '' })).toBe(
    false,
  );
  expect(
    isScheduledPreflight('/bin', { ...environment, npm_lifecycle_event: 'commentary:run' }),
  ).toBe(false);
  expect(isScheduledPreflight('/other/bin', environment)).toBe(false);
});

test('the displayed activation command preserves arguments with spaces and quotes', () => {
  expect(shellCommand(['/path with spaces/pnpm', "user's file", 'value$(command)'])).toBe(
    `'/path with spaces/pnpm' 'user'"'"'s file' 'value$(command)'`,
  );
});
