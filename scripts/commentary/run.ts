import { draftWithCodex } from './draft';
import { judgeWithCodex } from './ground';
import { scheduledRun } from './scheduled';

// Keep untrusted chart text, source URLs and store diagnostics out of scheduler logs.
console.log = console.warn = () => {};
const report = await scheduledRun(process.argv.slice(2), draftWithCodex, judgeWithCodex);
process.stdout.write(JSON.stringify(report) + '\n');
if (report.status !== 'ok') process.exitCode = 1;
