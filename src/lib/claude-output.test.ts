import { expect, test } from 'vitest';
import { z } from 'zod';

import { ANSWERING_MODEL, claudeStdout, HELPER_MODEL } from './__fixtures__/claude-stdout';
import { CLAUDE_ISOLATION_ARGS, parseClaudeOutput } from './claude-output';

const Answer = z.object({ status: z.string() }).strict();

test('parseClaudeOutput names the model that called StructuredOutput, not a helper model the result also bills', () => {
  const stdout = claudeStdout({ status: 'grounded' });

  const out = parseClaudeOutput(stdout, Answer);

  expect(stdout).toContain(HELPER_MODEL);
  expect(out).toEqual({ ok: true, answer: { status: 'grounded' }, model: ANSWERING_MODEL });
});

test('parseClaudeOutput fails closed on a stream cut off before its result event', () => {
  const lines = claudeStdout({ status: 'grounded' }).trim().split('\n');

  const out = parseClaudeOutput(lines.slice(0, -1).join('\n'), Answer);

  expect(out).toEqual({
    ok: false,
    reason: 'claude -p printed no result event.',
    model: ANSWERING_MODEL,
  });
});

test('CLAUDE_ISOLATION_ARGS starts a call with no MCP servers and no settings files', () => {
  expect(CLAUDE_ISOLATION_ARGS).toContain('--strict-mcp-config');
  expect(CLAUDE_ISOLATION_ARGS).not.toContain('--mcp-config');
  expect(CLAUDE_ISOLATION_ARGS.join(' ')).toContain('--setting-sources ');
});
