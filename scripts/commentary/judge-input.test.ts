import { Writable } from 'node:stream';

import { expect, test, vi } from 'vitest';

import { claudeStdout } from '../../src/lib/__fixtures__/claude-stdout';
import { createClaudeJudge, SOURCE_TEXT_CEILING } from './ground';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('node:child_process', async () => {
  const { promisify } = await import('node:util');
  return { execFile: Object.assign(vi.fn(), { [promisify.custom]: invoke }) };
});

test('long multilingual source text reaches the judge on stdin without entering argv', async () => {
  const prompt = '文'.repeat(2 * SOURCE_TEXT_CEILING);
  const chunks: Buffer[] = [];
  const stdin = new Writable({
    write(chunk: Buffer, _encoding, done) {
      chunks.push(chunk);
      done();
    },
  });
  const stdout = claudeStdout({ status: 'grounded', reason: 'Supported.' });
  invoke.mockReturnValue(Object.assign(Promise.resolve({ stdout }), { child: { stdin } }));
  const judgment = await createClaudeJudge()(prompt);
  expect(judgment.status).toBe('grounded');
  expect(Buffer.concat(chunks).toString() === prompt).toBe(true);
  const args = invoke.mock.calls[0][1] as string[];
  expect(args.some((arg) => arg.includes('文'))).toBe(false);
});
