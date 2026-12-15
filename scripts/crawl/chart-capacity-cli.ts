import { readFileSync } from 'node:fs';

import { compareChartCapacity } from './chart-capacity';

const [snapshotPath, targetMarkets] = process.argv.slice(2);
if (!snapshotPath || !targetMarkets) {
  throw new Error('Usage: pnpm crawl:capacity <local-charts.json> <target-markets>');
}

const report = compareChartCapacity(readFileSync(snapshotPath, 'utf8'), Number(targetMarkets));
console.log(JSON.stringify(report, null, 2));
