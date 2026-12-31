import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir, userInfo } from 'node:os';
import { join } from 'node:path';

import { parseScheduleArgs, scheduleCalendar } from './schedule-config';
import { publisherReadiness, readReadinessMarker, shellCommand } from './schedule-readiness';
import { persistentTools, selectScheduleTools } from './schedule-tools';

const config = parseScheduleArgs(process.argv.slice(2));
if (!config)
  throw new Error(
    'Usage: pnpm commentary:schedule [--limit 1-50] [--runs-per-day 1|2|3|4|6] [--install]',
  );
if (process.platform !== 'darwin') throw new Error('Local schedule installation requires macOS.');
const root = process.cwd();
const home = homedir();
const label = 'app.soundsabroad.commentary';
const agents = join(home, 'Library', 'LaunchAgents');
const plist = join(agents, `${label}.plist`);
const logs = join(home, 'Library', 'Logs', label);
const calendar = scheduleCalendar(config.runsPerDay);
const maxDailyAttempts = config.limit * config.runsPerDay;
const user = userInfo().username;
const account = { HOME: home, USER: user, LOGNAME: user, NODE_ENV: 'production' as const };
const { pnpm, path } = selectScheduleTools(
  persistentTools('pnpm'),
  persistentTools('codex'),
  (command, candidatePath) =>
    spawnSync(command, ['--version'], {
      cwd: root,
      env: { ...account, PATH: candidatePath },
      stdio: 'ignore',
      timeout: 10_000,
    }).status === 0,
  (candidatePath) =>
    spawnSync('/usr/bin/which', ['codex'], {
      env: { ...account, PATH: candidatePath },
      encoding: 'utf8',
    }).stdout?.trimEnd(),
);
const environment = { ...account, PATH: path };
const agent = {
  Label: label,
  ProgramArguments: [pnpm, '--silent', 'commentary:run:local', '--limit', String(config.limit)],
  WorkingDirectory: root,
  EnvironmentVariables: environment,
  StartCalendarInterval: calendar,
  StandardOutPath: join(logs, 'runs.jsonl'),
  StandardErrorPath: join(logs, 'errors.log'),
  Umask: 63,
};
const xml = execFileSync('/usr/bin/plutil', ['-convert', 'xml1', '-o', '-', '-'], {
  input: JSON.stringify(agent),
});
execFileSync('/usr/bin/plutil', ['-lint', '-'], { input: xml });
const checkCommand = shellCommand([
  '/usr/bin/env',
  '-i',
  ...Object.entries(environment).map(([key, value]) => `${key}=${value}`),
  'COMMENTARY_SCHEDULE_PREFLIGHT=1',
  pnpm,
  '--silent',
  'commentary:run:local',
  '--check-config',
  path,
]);
const installCommand = shellCommand([
  pnpm,
  '--silent',
  'commentary:schedule',
  '--limit',
  String(config.limit),
  '--runs-per-day',
  String(config.runsPerDay),
  '--install',
]);
console.log(
  JSON.stringify({
    calendar,
    limit: config.limit,
    maxDailyAttempts,
    plist,
    logs,
    program: agent.ProgramArguments,
    path,
    plistValid: true,
  }),
);
if (!config.install) {
  console.log(`${checkCommand} | ${installCommand}`);
  process.exit(0);
}
const marker = await readReadinessMarker(process.stdin);
if (!marker || marker !== publisherReadiness(root, path)) {
  throw new Error(
    'Run the activation command from the schedule dry run. The local publisher configuration must pass first.',
  );
}
mkdirSync(agents, { recursive: true });
mkdirSync(logs, { recursive: true, mode: 0o700 });
writeFileSync(plist, xml, { flag: 'wx', mode: 0o600 });
const domain = `gui/${process.getuid!()}`;
try {
  execFileSync('/bin/launchctl', ['bootstrap', domain, plist], { stdio: 'inherit' });
} catch (error) {
  unlinkSync(plist);
  throw error;
}
