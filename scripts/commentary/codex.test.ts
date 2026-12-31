import { existsSync, readFileSync } from 'node:fs';
import { Writable } from 'node:stream';

import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { MODEL } from './codex';
import { draftWithCodex } from './draft';
import { judgeWithCodex, SOURCE_TEXT_CEILING } from './ground';
import { repairWithCodex } from './repair';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('node:child_process', async () => {
  const { promisify } = await import('node:util');
  return { execFile: Object.assign(vi.fn(), { [promisify.custom]: invoke }) };
});

afterEach(() => {
  vi.unstubAllEnvs();
});

beforeEach(() => {
  vi.stubEnv('COMMENTARY_BACKEND', undefined);
  vi.stubEnv('COMMENTARY_AUTH_STORE', undefined);
  invoke.mockReset().mockResolvedValueOnce({ stderr: 'Logged in using ChatGPT\n' });
});

test('a different login stops before enforcing a sign-in method', async () => {
  invoke.mockReset().mockResolvedValueOnce({ stderr: 'Logged in using an API key' });
  await expect(draftWithCodex('song')).rejects.toThrow('Sign in');
  expect(invoke).toHaveBeenCalledExactlyOnceWith(
    'codex',
    ['login', 'status', '-c', 'cli_auth_credentials_store="file"'],
    expect.any(Object),
  );
});

const completed = JSON.stringify({ type: 'turn.completed' });
const item = (type: string, data = {}) =>
  JSON.stringify({ type: 'item.completed', item: { type, ...data } });
const message = (answer: unknown) => item('agent_message', { text: JSON.stringify(answer) });
const search = item('web_search', { action: { type: 'search' } });
const noCause = message({ draft: { outcome: 'no-stated-cause' } });
const grounded = message({ status: 'grounded', reason: 'Supported.' });

function respond(...events: string[]) {
  const chunks: Buffer[] = [];
  const stdin = new Writable({
    write(chunk: Buffer, _encoding, done) {
      chunks.push(chunk);
      done();
    },
  });
  let path = '';
  invoke.mockImplementationOnce(
    (binary: string, args: string[], options: { env: NodeJS.ProcessEnv }) => {
      expect(binary).toBe('codex');
      expect(args).toEqual(
        expect.arrayContaining([
          'exec',
          'read-only',
          '--ignore-user-config',
          '--no-subagents',
          '--ephemeral',
          'forced_login_method="chatgpt"',
          'shell_tool',
          'apps',
          'plugins',
          'hooks',
        ]),
      );
      expect(Object.keys(options.env).sort()).toEqual([
        'CODEX_HOME',
        'HOME',
        'NODE_ENV',
        'PATH',
        'TMPDIR',
      ]);
      path = args[args.indexOf('--output-schema') + 1];
      expect(JSON.parse(readFileSync(path, 'utf8'))).toMatchObject({
        additionalProperties: false,
        type: 'object',
      });
      return Object.assign(Promise.resolve({ stdout: events.join('\n') }), { child: { stdin } });
    },
  );
  return () => {
    expect(existsSync(path)).toBe(false);
    return Buffer.concat(chunks).toString();
  };
}

test('long multilingual source text reaches the isolated judge only on stdin', async () => {
  const prompt = '文'.repeat(2 * SOURCE_TEXT_CEILING);
  const input = respond(grounded, completed);
  expect(await judgeWithCodex(prompt)).toEqual({
    status: 'grounded',
    reason: 'Supported.',
    model: `requested:${MODEL}`,
  });
  expect(input() === prompt).toBe(true);
  const args = invoke.mock.lastCall?.[1] as string[];
  expect(args.some((arg) => arg.includes('文'))).toBe(false);
  expect(args).toContain('web_search="disabled"');
});

test('research accepts the final reply after progress and wrapped web searches', async () => {
  respond(
    item('agent_message', { text: 'Searching' }),
    search,
    item('tool_call'),
    noCause,
    completed,
  );
  expect(await draftWithCodex('song')).toEqual({
    outcome: 'no-stated-cause',
    model: `requested:${MODEL}`,
  });
  expect(invoke.mock.lastCall?.[1]).toContain('web_search="live"');
});

test('a null detail is omitted from the card', async () => {
  const card = {
    outcome: 'card',
    lead: 'Lead',
    tag: 'Cause',
    sources: ['https://example.org/a', 'https://example.org/b'],
  };
  respond(search, message({ draft: { ...card, detail: null } }), completed);
  expect(await draftWithCodex('song')).toEqual({ ...card, model: `requested:${MODEL}` });
});

test.each([
  [noCause, completed],
  [noCause, search, completed],
  [item('tool_call'), noCause, completed],
  [search, noCause],
  [search, message({ draft: { outcome: 'card' } }), completed],
  [search, message({ draft: { outcome: 'no-stated-cause', tag: 'extra' } }), completed],
])('incomplete research never starts the retry wait (%#)', async (...events) => {
  respond(...events);
  await expect(draftWithCodex('song')).rejects.toThrow('Invalid');
});

test.each([
  [grounded],
  [search, grounded, completed],
  [item('command_execution'), grounded, completed],
  ['invalid', grounded, completed],
  [grounded, JSON.stringify({ type: 'turn.failed' }), completed],
  [grounded, completed, grounded],
  [message({ status: 'grounded' }), completed],
  [message({ status: 'maybe', reason: 'r' }), completed],
  [message({ status: 'grounded', reason: 'r', extra: true }), completed],
])('an invalid judge response counts as an outage (%#)', async (...events) => {
  respond(...events);
  expect(await judgeWithCodex('evidence')).toMatchObject({ status: 'error' });
});

test('subprocess errors exclude stderr and command contents', async () => {
  const failure = Object.assign(new Error('private command'), { code: 1, stderr: 'private text' });
  invoke.mockImplementationOnce(() =>
    Object.assign(Promise.reject(failure), {
      child: {
        stdin: new Writable({
          write(_chunk, _encoding, done) {
            done();
          },
        }),
      },
    }),
  );
  await expect(draftWithCodex('song')).rejects.toThrow(
    /^Codex draft failed \(1\)\. Search count unavailable\.$/,
  );
});

test.each([
  ['keyring', 'true', '--enable'],
  ['auto', 'false', '--disable'],
])('preflight and research select the same %s backend', async (store, enabled, flag) => {
  vi.stubEnv('CODEX_HOME', '/custom/login');
  vi.stubEnv('COMMENTARY_AUTH_STORE', store);
  invoke
    .mockReset()
    .mockResolvedValueOnce({ stdout: `secret_auth_storage             stable        ${enabled}\n` })
    .mockResolvedValueOnce({ stderr: 'Logged in using ChatGPT\n' });
  respond(search, noCause, completed);
  await draftWithCodex('song');
  expect(invoke).toHaveBeenCalledTimes(3);
  expect(invoke.mock.calls[0][1]).toEqual(['features', 'list']);
  for (const [, rawArgs, options] of invoke.mock.calls.slice(1)) {
    const args = rawArgs as string[];
    const index = args.indexOf('secret_auth_storage');
    expect(args).toContain(`cli_auth_credentials_store="${store}"`);
    expect(args.slice(index - 1, index + 1)).toEqual([flag, 'secret_auth_storage']);
    expect(options).toMatchObject({ env: { CODEX_HOME: '/custom/login' } });
  }
});

test('unrecognized keychain settings stop before accessing a login', async () => {
  vi.stubEnv('COMMENTARY_AUTH_STORE', 'keyring');
  invoke.mockReset().mockResolvedValueOnce({ stdout: 'unrecognized' });
  await expect(draftWithCodex('song')).rejects.toThrow('keychain backend');
  expect(invoke).toHaveBeenCalledOnce();
});

test('repair accepts a text-only revision with web access disabled', async () => {
  const revision = { lead: 'Lead', detail: null, tag: 'Cause' };
  respond(message({ revision }), completed);
  expect(await repairWithCodex('evidence')).toEqual({ revision });
  expect(invoke.mock.lastCall?.[1]).toContain('web_search="disabled"');
});

test.each([
  [search, message({ revision: null }), completed],
  [item('command_execution'), message({ revision: null }), completed],
  [
    message({
      revision: { lead: 'Lead', detail: null, tag: 'Cause', sources: ['https://example.com'] },
    }),
    completed,
  ],
])('repair rejects tool activity or extra fields (%#)', async (...events) => {
  respond(...events);
  await expect(repairWithCodex('evidence')).rejects.toThrow('Invalid');
});
