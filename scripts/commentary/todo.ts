import { fetchPublishedCharts } from '../crawl/published-charts';
import { assertObjectStoreEnv } from '../lib/object-store';
import { fetchCommentaryStore } from './fetch-commentary';
import { readDrops } from './fetch-drops';
import { loadPreviousCharts } from './previous-charts';
import { computeWorklist } from './worklist';

// Prints the tracks a drafting pass still needs to write: the worklist's tracks
// with no bakeable card, deduped across countries. See docs/commentary-playbook.md.

assertObjectStoreEnv('Run via: pnpm commentary:todo.');

const chartsUrl = process.env.CHARTS_BLOB_URL;
if (!chartsUrl) {
  throw new Error('CHARTS_BLOB_URL missing. Set it to the published charts.json URL.');
}

const current = await fetchPublishedCharts(chartsUrl);
if (!current) {
  throw new Error(`Could not read published charts from ${chartsUrl}.`);
}

// Optional prior snapshot (the crawl maintains it next to the live charts).
// Without it, the movement triggers are inert and only the top-N and gem
// triggers fire; loadPreviousCharts says which on stderr.
const previous = await loadPreviousCharts(process.env.CHARTS_PREV_BLOB_URL);

const commentaryUrl = process.env.COMMENTARY_BLOB_URL;
const commentary = commentaryUrl ? ((await fetchCommentaryStore(commentaryUrl)) ?? {}) : {};

// The same ledger the drafting pass reads, so the list leaves out tracks that
// spent their gate attempts or are inside a no-stated-cause wait.
const drops = await readDrops();

const worklist = computeWorklist({ current, previous, commentary, drops });

if (process.argv.includes('--json')) {
  console.log(JSON.stringify(worklist, null, 2));
} else {
  console.log(`${worklist.length} track(s) to write:\n`);
  for (const item of worklist) {
    const where = item.countries.map((c) => `${c.cc}#${c.rank}`).join(', ');
    const flag = item.confidence === 'low' ? ' [low-confidence]' : '';
    console.log(`  [${item.reason}]${flag} ${item.name} by ${item.artist}`);
    console.log(`      key: ${item.key}`);
    console.log(`      best rank ${item.bestRank} · ${where}\n`);
  }
}
