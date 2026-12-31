import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';

import { z } from 'zod';

const exec = promisify(execFile);
export const MODEL = 'gpt-6.2-sol';
const disabled = [
  'shell_tool',
  'unified_exec',
  'apps',
  'plugins',
  'hooks',
  'computer_use',
  'image_generation',
  'memories',
  'multi_agent_v2',
];
const EventSchema = z.object({
  type: z.string(),
  item: z
    .object({
      type: z.string(),
      text: z.string().optional(),
      action: z.object({ type: z.string() }).optional(),
    })
    .optional(),
});

function readAnswer<T>(stdout: string, schema: z.ZodType<T>, research: boolean) {
  let answer: string | undefined;
  let completed = false;
  let searches = 0;
  try {
    for (const line of stdout.trim().split('\n')) {
      const { type, item } = EventSchema.parse(JSON.parse(line));
      if (completed || type === 'turn.failed' || type === 'error') throw new Error();
      if (type === 'turn.completed') completed = true;
      if (type !== 'item.completed' || !item) continue;
      if (item.type === 'agent_message') answer = item.text;
      else if (research && item.type === 'web_search') {
        answer = undefined;
        if (item.action?.type === 'search') searches++;
      } else if (research && item.type === 'tool_call') continue;
      else if (item.type !== 'reasoning') throw new Error();
    }
    if (!completed || !answer) throw new Error();
    const result = schema.parse(JSON.parse(answer));
    if (research && !searches) throw new Error();
    if (research) console.log(`    Completed searches: ${searches}`);
    return result;
  } catch {
    throw new Error(`Invalid or incomplete Codex response. Searches observed: ${searches}.`);
  }
}

export async function runCodex<T>(
  prompt: string,
  schema: z.ZodType<T>,
  role: 'draft' | 'judge' | 'repair',
) {
  const store = z
    .enum(['file', 'keyring', 'auto'])
    .parse(process.env.COMMENTARY_AUTH_STORE ?? 'file');
  const credentials = ['-c', `cli_auth_credentials_store="${store}"`];
  const cwd = await mkdtemp(join(tmpdir(), 'commentary-'));
  const env = {
    CODEX_HOME: process.env.CODEX_HOME ? resolve(process.env.CODEX_HOME) : undefined,
    NODE_ENV: process.env.NODE_ENV,
    HOME: process.env.HOME,
    PATH: process.env.PATH,
    TMPDIR: process.env.TMPDIR,
  };
  const research = role === 'draft';
  const timeout = research ? 180_000 : 60_000;
  try {
    if (store !== 'file') {
      const features = await exec('codex', ['features', 'list'], {
        cwd,
        env,
        timeout: 10_000,
      }).catch(() => null);
      const encrypted = features?.stdout.match(
        /^secret_auth_storage\s+.*?\s+(true|false)\s*$/m,
      )?.[1];
      if (!encrypted) throw new Error('Could not determine the Codex keychain backend.');
      credentials.push(encrypted === 'true' ? '--enable' : '--disable', 'secret_auth_storage');
    }
    // Enforcing a different login method can sign the current account out.
    const login = await exec('codex', ['login', 'status', ...credentials], {
      cwd,
      env,
      timeout: 10_000,
    }).catch(() => null);
    if (!login || !/^Logged in using ChatGPT$/m.test(login.stderr)) {
      throw new Error('Sign in to Codex with ChatGPT before running commentary.');
    }
    const path = join(cwd, 'schema.json');
    await writeFile(path, JSON.stringify(z.toJSONSchema(schema)));
    const command = exec(
      'codex',
      [
        'exec',
        ...credentials,
        '--ephemeral',
        '--ignore-user-config',
        '--skip-git-repo-check',
        '--sandbox',
        'read-only',
        '--no-subagents',
        ...disabled.flatMap((feature) => ['--disable', feature]),
        '-c',
        'forced_login_method="chatgpt"',
        '-c',
        research ? 'web_search="live"' : 'web_search="disabled"',
        '--model',
        MODEL,
        '--json',
        '--output-schema',
        path,
        '-',
      ],
      {
        cwd,
        timeout,
        maxBuffer: 8 * 1024 * 1024,
        env,
      },
    );
    const { stdin } = command.child;
    if (!stdin) throw new Error('Codex stdin unavailable.');
    const [{ stdout }] = await Promise.all([command, pipeline([prompt], stdin)]).catch(
      (error: NodeJS.ErrnoException & { killed?: boolean; signal?: string }) => {
        const reason = error.killed
          ? `timed out after ${timeout / 1000}s`
          : `failed (${error.code ?? error.signal ?? 'unknown'})`;
        throw new Error(`Codex ${role} ${reason}.${research ? ' Search count unavailable.' : ''}`);
      },
    );
    return readAnswer(stdout, schema, research);
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}
