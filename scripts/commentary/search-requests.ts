import { z } from 'zod';

const Result = z.object({
  type: z.literal('result'),
  modelUsage: z.record(z.string(), z.object({ webSearchRequests: z.int().nonnegative() })),
});

export function searchRequests(stdout: string): number | null {
  for (const line of stdout.trim().split('\n').reverse()) {
    let event: unknown;
    try {
      event = JSON.parse(line);
    } catch {
      return null;
    }
    const result = Result.safeParse(event);
    if (result.success) {
      const usage = Object.values(result.data.modelUsage);
      return usage.length
        ? usage.reduce((total, model) => total + model.webSearchRequests, 0)
        : null;
    }
  }
  return null;
}
