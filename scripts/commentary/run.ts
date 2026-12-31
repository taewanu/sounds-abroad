import { draftWithCodex } from './draft';
import { judgeWithCodex } from './ground';
import { assertPublisherConfiguration } from './publisher-config';
import { isScheduledPreflight, publisherReadiness } from './schedule-readiness';
import { scheduledRun } from './scheduled';

// Keep untrusted chart text, source URLs and store diagnostics out of scheduler logs.
console.log = console.warn = () => {};
const args = process.argv.slice(2);
if (args[0] === '--check-config') {
  try {
    if (args.length !== 2 || !isScheduledPreflight(args[1], process.env)) throw new Error();
    assertPublisherConfiguration();
    process.stdout.write(publisherReadiness(process.cwd(), args[1]) + '\n');
  } catch {
    process.exitCode = 1;
  }
} else {
  const report = await scheduledRun(args, draftWithCodex, judgeWithCodex);
  process.stdout.write(JSON.stringify(report) + '\n');
  if (report.status !== 'ok') process.exitCode = 1;
}
