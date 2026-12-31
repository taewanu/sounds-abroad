const DEFAULT_LIMIT = 5;
const MAX_LIMIT = 50;
const ALLOWED_RUNS_PER_DAY = [1, 2, 3, 4, 6];

function parseInteger(value: string | undefined) {
  return value && /^\d+$/.test(value) ? Number(value) : NaN;
}

export function parseRunLimit(args: string[]): number | null {
  if (!args.length) return DEFAULT_LIMIT;
  if (args.length !== 2 || args[0] !== '--limit') return null;
  const limit = parseInteger(args[1]);
  return limit >= 1 && limit <= MAX_LIMIT ? limit : null;
}

export function parseScheduleArgs(args: string[]) {
  const install = args.includes('--install');
  const flags = args.filter((arg) => arg !== '--install');
  const limitArgs: string[] = [];
  let runsPerDay = 1;
  let runsSpecified = false;
  if (args.length - flags.length > 1) return null;
  for (let i = 0; i < flags.length; i += 2) {
    const flag = flags[i];
    const value = flags[i + 1];
    if (!value) return null;
    if (flag === '--limit' && !limitArgs.length) limitArgs.push(flag, value);
    else if (flag === '--runs-per-day' && !runsSpecified) {
      runsPerDay = parseInteger(value);
      runsSpecified = true;
    } else return null;
  }
  const limit = parseRunLimit(limitArgs);
  if (limit === null || !ALLOWED_RUNS_PER_DAY.includes(runsPerDay)) return null;
  return { install, limit, runsPerDay };
}

export function scheduleCalendar(runsPerDay: number) {
  return Array.from({ length: runsPerDay }, (_, i) => ({
    Hour: (12 + (24 / runsPerDay) * i) % 24,
    Minute: 30,
  }));
}
