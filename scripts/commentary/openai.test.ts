import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { MODEL } from './codex';
import { draftWithCodex } from './draft';
import { judgeWithCodex } from './ground';
import { repairWithCodex } from './repair';

const request = vi.fn<typeof fetch>();
const search = { type: 'web_search_call', status: 'completed', action: { type: 'search' } };
const message = (answer: unknown) => ({
  type: 'message',
  role: 'assistant',
  status: 'completed',
  content: [{ type: 'output_text', text: JSON.stringify(answer) }],
});
const noCause = message({ draft: { outcome: 'no-stated-cause' } });
const judgment = message({ status: 'grounded', reason: 'Supported.' });
const revision = message({ revision: null });

function respond(output: unknown[], status = 'completed') {
  request.mockResolvedValueOnce(Response.json({ status, output }));
}

beforeEach(() => {
  vi.stubEnv('COMMENTARY_BACKEND', 'openai');
  vi.stubEnv('OPENAI_API_KEY', 'example-secret');
  vi.stubGlobal('fetch', request.mockReset());
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

test('draft uses only live web search and strict structured output', async () => {
  const counts = vi.spyOn(console, 'info').mockImplementation(() => {});
  respond([search, noCause]);
  expect(await draftWithCodex('song')).toEqual({
    outcome: 'no-stated-cause',
    model: `requested:${MODEL}`,
  });
  expect(counts).toHaveBeenCalledExactlyOnceWith('Observed searches: 1');
  expect(request).toHaveBeenCalledOnce();
  const [url, init] = request.mock.calls[0];
  expect(url).toBe('https://api.openai.com/v1/responses');
  expect(init).toMatchObject({
    method: 'POST',
    redirect: 'error',
    headers: { Authorization: 'Bearer example-secret', 'Content-Type': 'application/json' },
  });
  expect(init?.signal).toBeInstanceOf(AbortSignal);
  if (typeof init?.body !== 'string') throw new Error('Missing JSON body');
  expect(JSON.parse(init.body)).toMatchObject({
    model: MODEL,
    input: 'song',
    store: false,
    max_output_tokens: 8192,
    max_tool_calls: 12,
    tools: [{ type: 'web_search', external_web_access: true }],
    tool_choice: 'required',
    text: {
      format: {
        name: 'draft',
        type: 'json_schema',
        strict: true,
        schema: { type: 'object', additionalProperties: false },
      },
    },
  });
});

test('judge and repair use only the supplied evidence and never enable tools', async () => {
  respond([judgment]);
  respond([revision]);
  expect(await judgeWithCodex('evidence')).toEqual({
    status: 'grounded',
    reason: 'Supported.',
    model: `requested:${MODEL}`,
  });
  expect(await repairWithCodex('evidence')).toEqual({ revision: null });
  for (const [, init] of request.mock.calls) {
    if (typeof init?.body !== 'string') throw new Error('Missing JSON body');
    expect(JSON.parse(init.body)).toMatchObject({
      input: 'evidence',
      store: false,
      max_output_tokens: 4096,
      tools: [],
      tool_choice: 'none',
      text: { format: { type: 'json_schema', strict: true } },
    });
  }
});

test.each([
  [noCause],
  [noCause, search],
  [{ ...search, status: 'in_progress' }, noCause],
  [{ ...search, action: { type: 'open_page' } }, noCause],
  [search, message({ draft: { outcome: 'card' } })],
  [search, message({ draft: { outcome: 'no-stated-cause', detail: 'extra' } })],
  [search, { ...noCause, content: [{ type: 'refusal', refusal: 'refused' }] }],
  [search, { ...noCause, status: 'incomplete' }],
  [search, { type: 'function_call' }, noCause],
])(
  'draft rejects missing search, unsupported activity, or invalid output (%#)',
  async (...output) => {
    respond(output);
    await expect(draftWithCodex('song')).rejects.toThrow('OpenAI draft failed');
  },
);

test('incomplete responses never yield a result', async () => {
  respond([search, noCause], 'incomplete');
  await expect(draftWithCodex('song')).rejects.toThrow('OpenAI draft failed');
});

test('unexpected tool activity prevents grounding and repair', async () => {
  respond([search, judgment]);
  respond([search, revision]);
  expect(await judgeWithCodex('evidence')).toMatchObject({ status: 'error' });
  await expect(repairWithCodex('evidence')).rejects.toThrow('OpenAI repair failed');
});

test('missing key and invalid backend fail before sending a request', async () => {
  vi.stubEnv('OPENAI_API_KEY', '');
  await expect(draftWithCodex('song')).rejects.toThrow('OPENAI_API_KEY');
  vi.stubEnv('COMMENTARY_BACKEND', 'unknown');
  await expect(draftWithCodex('song')).rejects.toThrow('Invalid COMMENTARY_BACKEND');
  expect(request).not.toHaveBeenCalled();
});

test('HTTP and connection failures never reveal response text or retry', async () => {
  request.mockResolvedValueOnce(new Response('private response', { status: 429 }));
  await expect(draftWithCodex('song')).rejects.toThrow(
    /^OpenAI draft failed. Searches observed: 0\.$/,
  );
  expect(request).toHaveBeenCalledOnce();
  request.mockRejectedValueOnce(new Error('private connection failure'));
  expect(await judgeWithCodex('evidence')).toEqual({
    status: 'error',
    reason: 'Judge invocation failed.',
  });
  expect(request).toHaveBeenCalledTimes(2);
});
