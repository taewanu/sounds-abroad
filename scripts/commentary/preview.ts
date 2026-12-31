import { commentaryKey, DEFAULT_LANG, type CommentaryStore } from '../../src/lib/commentary-store';
import { fetchPublishedCharts } from '../crawl/published-charts';
import { draftBatch } from './batch';
import { draftWithCodex } from './draft';
import { judgeWithCodex } from './ground';
import { computeWorklist } from './worklist';

const report = console.log;
if (process.env.COMMENTARY_BACKEND === 'openai') console.log = console.warn = () => {};

const current = await fetchPublishedCharts('https://soundsabroad.app/api/charts', fetch);
if (!current) throw new Error('Could not read public charts.');
const commentary: CommentaryStore = {};
for (const country of Object.values(current.countries)) {
  for (const track of [...country.tracks, country.localGem]) {
    if (!track?.commentary) continue;
    commentary[commentaryKey(DEFAULT_LANG, track.artist, track.name)] = track.commentary;
  }
}
const [track] = computeWorklist({
  current,
  previous: null,
  commentary,
  now: new Date(current.lastUpdated),
  include: ({ key }) => !commentary[key],
});
if (!track) {
  report('No public chart candidates.');
} else {
  console.log(`Preview only. Chart snapshot ${current.lastUpdated}`);
  const batch = await draftBatch([track], draftWithCodex, judgeWithCodex);
  const passed = Object.keys(batch.published).length;
  if (batch.sourceLimitedKeys.length) throw new Error('Citation read limit reached.');
  if (!passed && !batch.dropped.length && !batch.noStatedCauseKeys.length) {
    throw new Error(batch.judgeFailures ? 'Judge failed.' : 'Research failed.');
  }
  report(
    `No stated cause: ${batch.noStatedCauseKeys.length}. Dropped: ${batch.dropped.length}. Judge calls: ${batch.judgeCalls}. Repair calls: ${batch.repairCalls}. Repair failures: ${batch.repairFailures}. Passed: ${passed}. Nothing published.`,
  );
}
