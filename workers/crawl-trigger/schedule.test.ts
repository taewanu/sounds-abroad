import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { expect, test } from 'vitest';

import { crawlMonitorConfig } from '../../scripts/crawl/staleness-monitor';
import { DUPLICATE_WINDOW_HOURS } from './dispatch';

const repoRoot = join(import.meta.dirname, '../..');
const read = (relPath: string) => readFileSync(join(repoRoot, relPath), 'utf8');

function slotGapsInHours(): number[] {
  const cron = read('workers/crawl-trigger/wrangler.jsonc').match(/"crons":\s*\["([^"]+)"\]/)?.[1];
  const hours = cron?.split(' ')[1].split(',').map(Number);
  if (!hours) throw new Error('Cron expression not found in wrangler.jsonc');
  return hours.map((hour, i) => (hours[(i + 1) % hours.length] - hour + 24) % 24);
}

test('one missed slot never outlasts the staleness window, whatever a run takes under its timeout', () => {
  const gaps = slotGapsInHours();
  const worstTwoGaps = Math.max(...gaps.map((gap, i) => gap + gaps[(i + 1) % gaps.length]));
  const timeoutHours =
    Number(read('.github/workflows/cron-crawl.yml').match(/timeout-minutes:\s*(\d+)/)?.[1]) / 60;
  const { schedule, checkinMargin } = crawlMonitorConfig;

  expect(schedule.unit).toBe('hour');
  expect(schedule.value + checkinMargin / 60).toBeGreaterThanOrEqual(worstTwoGaps + timeoutHours);
});

test('the duplicate window is shorter than the tightest gap between slots', () => {
  expect(DUPLICATE_WINDOW_HOURS).toBeLessThan(Math.min(...slotGapsInHours()));
});
