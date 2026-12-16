import { readFileSync } from 'node:fs';

import { compareChartCapacity } from './chart-capacity';

const [snapshotPath, targetCountries] = process.argv.slice(2);
if (!snapshotPath || !targetCountries) {
  throw new Error('Usage: pnpm crawl:capacity <local-charts.json> <target-country-entries>');
}

const report = compareChartCapacity(readFileSync(snapshotPath, 'utf8'), Number(targetCountries));
console.log(JSON.stringify(report, null, 2));
