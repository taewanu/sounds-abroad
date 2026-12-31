import { expect, test } from 'vitest';

import { parseRunLimit, parseScheduleArgs, scheduleCalendar } from './schedule-config';

test('runs default to five tracks and accept only bounded integer overrides', () => {
  expect(parseRunLimit([])).toBe(5);
  expect(parseRunLimit(['--limit', '1'])).toBe(1);
  expect(parseRunLimit(['--limit', '50'])).toBe(50);
  for (const value of ['0', '51', '1.5', '-1', '1e1', 'Infinity', '']) {
    expect(parseRunLimit(['--limit', value])).toBeNull();
  }
  expect(parseRunLimit(['--limit'])).toBeNull();
  expect(parseRunLimit(['--grep', 'song'])).toBeNull();
});

test('the installer requires an explicit install flag and caps scheduled work', () => {
  expect(parseScheduleArgs([])).toEqual({ install: false, limit: 5, runsPerDay: 1 });
  expect(parseScheduleArgs(['--runs-per-day', '6', '--install', '--limit', '50'])).toEqual({
    install: true,
    limit: 50,
    runsPerDay: 6,
  });
  for (const args of [
    ['--runs-per-day', '7'],
    ['--limit', '51'],
    ['--install', '--install'],
    ['--limit', '3', '--limit', '9'],
    ['--limit', '--install', '5'],
    ['--runs-per-day', '--install', '2'],
  ]) {
    expect(parseScheduleArgs(args)).toBeNull();
  }
});

test('schedule slots preserve the daily anchor and spread other runs through the day', () => {
  expect(scheduleCalendar(1)).toEqual([{ Hour: 12, Minute: 30 }]);
  expect(scheduleCalendar(6)).toEqual([12, 16, 20, 0, 4, 8].map((Hour) => ({ Hour, Minute: 30 })));
});
