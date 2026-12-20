import { z } from 'zod';

import { withRetry } from './retry';

const WorkflowRun = z.object({ created_at: z.iso.datetime() });

// Match the Worker's duplicate window even when queueing or setup delays the runner.
export async function crawlSlotTime(sleep: (ms: number) => Promise<void>): Promise<Date> {
  const started = new Date();
  const { GITHUB_REPOSITORY, GITHUB_RUN_ID } = process.env;
  if (!GITHUB_REPOSITORY || !GITHUB_RUN_ID) return started;

  const url = `https://api.github.com/repos/${GITHUB_REPOSITORY}/actions/runs/${GITHUB_RUN_ID}`;
  try {
    const response = await withRetry(
      async () => {
        const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
        if (res.status >= 500) throw new Error(`GitHub HTTP ${res.status}`);
        return res;
      },
      { retries: 1, backoffMs: 1000, sleep },
    );
    if (!response.ok) throw new Error(`GitHub HTTP ${response.status}`);
    return new Date(WorkflowRun.parse(await response.json()).created_at);
  } catch {
    console.warn(
      `[crawl] Workflow creation time unavailable. Using crawl start ${started.toISOString()} for market selection.`,
    );
    return started;
  }
}
