import { z } from 'zod';

/**
 * The `claude -p` structured-output contract shared by the grounding judge and
 * the drafter: each passes a Zod schema of its answer, which becomes the
 * `--json-schema` it sends and the parser it reads the answer with, so a caller
 * that passes the same schema to both cannot send one shape and accept another.
 */

/**
 * The output flags every structured `claude -p` call passes. The stream, unlike
 * `--output-format json`, names the model on each assistant message, so the
 * parser can tell the model that answered from the helper models the CLI also
 * bills (`stream-json` requires `--verbose` under `-p`).
 */
export const CLAUDE_OUTPUT_ARGS = ['--output-format', 'stream-json', '--verbose'];

/**
 * The isolation flags every `claude -p` call passes, because each one reads
 * untrusted web text: `--tools` does not remove the account's MCP connectors,
 * and only `--strict-mcp-config` with no `--mcp-config` starts the call with none.
 */
export const CLAUDE_ISOLATION_ARGS = ['--setting-sources', '', '--strict-mcp-config'];

/**
 * The answer schema as the JSON Schema `--json-schema` takes. Zod stamps a
 * draft 2020-12 `$schema` URI, which Claude Code 2.1.332 rejects ("no schema
 * with key or ref"), so it is left out and the CLI reads the default dialect.
 */
export function toCliJsonSchema(answer: z.ZodType): string {
  const { $schema: _dialect, ...schema } = z.toJSONSchema(answer);
  return JSON.stringify(schema);
}

/** The tool `--json-schema` makes the model call to give its answer. */
const STRUCTURED_OUTPUT_TOOL = 'StructuredOutput';

/** The final stream event's fields this pipeline reads; the rest are ignored. */
const ResultEventSchema = z.object({
  type: z.literal('result'),
  is_error: z.boolean(),
  subtype: z.string().optional(),
  structured_output: z.unknown(),
});

/** An assistant message, read only for its model and the tools it called. */
const AssistantEventSchema = z.object({
  type: z.literal('assistant'),
  message: z.object({
    model: z.string().min(1),
    content: z.array(z.object({ type: z.string(), name: z.string().optional() })),
  }),
});

export type ClaudeOutput<T> =
  | { ok: true; answer: T; model: string }
  | { ok: false; reason: string; model?: string };

/**
 * The model of the last assistant message that called `StructuredOutput`: the
 * model that gave the answer. The result event's `modelUsage` is no substitute,
 * since it also bills a helper model that writes no message in the stream.
 */
function answeringModel(events: readonly unknown[]): string | undefined {
  return events
    .map((event) => AssistantEventSchema.safeParse(event))
    .filter((parsed) => parsed.success)
    .map((parsed) => parsed.data.message)
    .filter((message) =>
      message.content.some((c) => c.type === 'tool_use' && c.name === STRUCTURED_OUTPUT_TOOL),
    )
    .at(-1)?.model;
}

/**
 * Reads one `claude -p` stream into the parsed answer and the model that gave
 * it. Fails closed: a line that is not JSON, a stream with no result event, an
 * error result, an answer the schema rejects, or an answer no message claims
 * each come back as `ok: false` with a one-line reason, and `model` is kept
 * when the stream named it, so a failed answer still records who gave it.
 */
export function parseClaudeOutput<T>(stdout: string, answer: z.ZodType<T>): ClaudeOutput<T> {
  const events: unknown[] = [];
  for (const line of stdout.split('\n')) {
    if (!line.trim()) continue;
    try {
      events.push(JSON.parse(line));
    } catch {
      return { ok: false, reason: 'claude -p printed a line that is not JSON.' };
    }
  }

  const model = answeringModel(events);
  const result = events
    .map((event) => ResultEventSchema.safeParse(event))
    .filter((parsed) => parsed.success)
    .at(-1)?.data;
  if (!result) return { ok: false, reason: 'claude -p printed no result event.', model };
  if (result.is_error) {
    return {
      ok: false,
      reason: `claude -p reported an error (${result.subtype ?? 'no subtype'}).`,
      model,
    };
  }

  const parsed = answer.safeParse(result.structured_output);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((issue) => `${issue.path.join('.') || 'answer'}: ${issue.message}`)
      .join('; ');
    return { ok: false, reason: `claude -p answer failed its schema (${issues}).`, model };
  }
  // An answer whose model is unknown cannot be traced when the alias moves.
  if (!model) return { ok: false, reason: 'claude -p named no model for its answer.' };
  return { ok: true, answer: parsed.data, model };
}
