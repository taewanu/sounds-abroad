/** The model the fixture stream's assistant messages name. */
export const ANSWERING_MODEL = 'claude-opus-5-5';

/** A model the result event bills that writes no message in the stream. */
export const HELPER_MODEL = 'claude-haiku-5-5';

interface StreamOptions {
  /** Fields merged into the result event, after the defaults. */
  result?: Record<string, unknown>;
  /** Whether the stream holds the `StructuredOutput` call; false for a model that never answered. */
  answered?: boolean;
}

/**
 * A `claude -p --output-format stream-json --verbose` stdout carrying
 * `structured_output`, shaped like the stream Claude Code 2.1.332 prints: an
 * init event, a thinking and a text message, the CLI's enforce turn, the
 * `StructuredOutput` call and its result, then the result event, whose
 * `modelUsage` bills a helper model next to the answering one, as a real call does.
 */
export function claudeStdout(
  structuredOutput: unknown,
  { result = {}, answered = true }: StreamOptions = {},
): string {
  const assistant = (content: unknown[]) => ({
    type: 'assistant',
    message: { model: ANSWERING_MODEL, role: 'assistant', content },
  });
  const events = [
    { type: 'system', subtype: 'init', model: ANSWERING_MODEL, tools: ['StructuredOutput'] },
    assistant([{ type: 'thinking', thinking: '' }]),
    assistant([{ type: 'text', text: 'Checking the source.' }]),
    { type: 'user', message: { role: 'user', content: [{ type: 'text', text: 'enforce' }] } },
    ...(answered
      ? [
          assistant([
            { type: 'tool_use', id: 't1', name: 'StructuredOutput', input: structuredOutput },
          ]),
          {
            type: 'user',
            message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1' }] },
          },
        ]
      : []),
    {
      type: 'result',
      subtype: 'success',
      is_error: false,
      num_turns: 2,
      result: '',
      structured_output: structuredOutput,
      modelUsage: {
        [HELPER_MODEL]: { inputTokens: 1236, outputTokens: 149 },
        [ANSWERING_MODEL]: { inputTokens: 6, outputTokens: 391 },
      },
      ...result,
    },
  ];
  return `${events.map((event) => JSON.stringify(event)).join('\n')}\n`;
}
