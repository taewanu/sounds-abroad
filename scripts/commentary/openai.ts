import { z } from 'zod';

import { MODEL } from './codex';

const ResponseSchema = z.object({
  status: z.literal('completed'),
  output: z.array(
    z.discriminatedUnion('type', [
      z.object({ type: z.literal('reasoning') }),
      z.object({
        type: z.literal('web_search_call'),
        status: z.literal('completed'),
        action: z.object({ type: z.enum(['search', 'open_page', 'find_in_page']) }),
      }),
      z.object({
        type: z.literal('message'),
        role: z.literal('assistant'),
        status: z.literal('completed'),
        content: z.array(z.object({ type: z.literal('output_text'), text: z.string() })).min(1),
      }),
    ]),
  ),
});

export async function runOpenAI<T>(
  prompt: string,
  schema: z.ZodType<T>,
  role: 'draft' | 'judge' | 'repair',
): Promise<T> {
  const key = process.env.OPENAI_API_KEY?.trim();
  if (!key) throw new Error('OPENAI_API_KEY is required for the OpenAI commentary backend.');
  const research = role === 'draft';
  const timeout = research ? 180_000 : 60_000;
  const signal = AbortSignal.timeout(timeout);
  let searches = 0;
  try {
    const { $schema: _dialect, ...jsonSchema } = z.toJSONSchema(schema, { target: 'draft-04' });
    const response = await fetch('https://api.openai.com/v1/responses', {
      method: 'POST',
      redirect: 'error',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      signal,
      body: JSON.stringify({
        model: MODEL,
        input: prompt,
        store: false,
        max_output_tokens: research ? 8192 : 4096,
        ...(research ? { max_tool_calls: 12 } : {}),
        tools: research ? [{ type: 'web_search', external_web_access: true }] : [],
        tool_choice: research ? 'required' : 'none',
        text: { format: { type: 'json_schema', name: role, strict: true, schema: jsonSchema } },
      }),
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error();
    }
    const { output } = ResponseSchema.parse(await response.json());
    let answer: string | undefined;
    for (const item of output) {
      if (item.type === 'web_search_call') {
        if (!research) throw new Error();
        answer = undefined;
        if (item.action.type === 'search') searches++;
      } else if (item.type === 'message') {
        answer = item.content.map(({ text }) => text).join('');
      }
    }
    if (!answer || (research && !searches)) throw new Error();
    const result = schema.parse(JSON.parse(answer));
    return result;
  } catch {
    const reason = signal.aborted ? `timed out after ${timeout / 1000}s` : 'failed';
    throw new Error(`OpenAI ${role} ${reason}. Searches observed: ${searches}.`);
  } finally {
    if (research) console.info(`Observed searches: ${searches}`);
  }
}
