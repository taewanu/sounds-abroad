import { z } from 'zod';

import { runCodex } from './codex';
import { runOpenAI } from './openai';

export async function runCommentary<T>(
  prompt: string,
  schema: z.ZodType<T>,
  role: 'draft' | 'judge' | 'repair',
): Promise<T> {
  switch (process.env.COMMENTARY_BACKEND ?? 'codex') {
    case 'codex':
      return runCodex(prompt, schema, role);
    case 'openai':
      return runOpenAI(prompt, schema, role);
    default:
      throw new Error('Invalid COMMENTARY_BACKEND.');
  }
}
