import { randomUUID } from 'node:crypto';

import { z } from 'zod';

import { getJsonSnapshot, putJson } from '../lib/object-store';

const LEASE_PATH = 'charts/v1/crawl-lease.json';
const LEASE_MS = 125 * 60 * 1000;
const Lease = z.object({ id: z.string(), until: z.number(), workflow: z.boolean() });

export async function withCrawlLease<T>(run: () => Promise<T>): Promise<T> {
  const workflow =
    process.env.GITHUB_ACTIONS === 'true' && process.env.GITHUB_WORKFLOW === 'Cron Crawl';
  const prior = await getJsonSnapshot(LEASE_PATH);
  if (prior.value !== null) {
    const held = Lease.parse(prior.value);
    // Only the serialized workflow can prove its previous runner has stopped.
    if (!held.workflow || !workflow || held.until > Date.now()) {
      throw new Error(
        'A chart publisher holds the lease. Verify the prior publisher has stopped before recovering a local lease.',
      );
    }
  }
  const lease = { id: randomUUID(), until: Date.now() + LEASE_MS, workflow };
  await putJson(LEASE_PATH, JSON.stringify(lease), prior.etag);
  try {
    return await run();
  } finally {
    try {
      const current = await getJsonSnapshot(LEASE_PATH);
      if (current.value !== null && Lease.parse(current.value).id === lease.id) {
        await putJson(LEASE_PATH, 'null', current.etag);
      }
    } catch {
      console.warn('[crawl] failed to release the chart publication lease');
    }
  }
}
