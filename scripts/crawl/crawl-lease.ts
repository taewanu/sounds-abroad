import { randomUUID } from 'node:crypto';

import { z } from 'zod';

import { getJsonSnapshot, putJson } from '../lib/object-store';

const LEASE_PATH = 'charts/v1/crawl-lease.json';
const LEASE_MS = 125 * 60 * 1000;
const Lease = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/),
  until: z.number(),
  workflow: z.boolean(),
});

export async function releaseStoppedLocalCrawl(id: string): Promise<void> {
  const current = await getJsonSnapshot(LEASE_PATH);
  const held = Lease.parse(current.value);
  if (!id || held.workflow || held.id !== id || !current.etag) {
    throw new Error('No matching local crawl lease.');
  }
  await putJson(LEASE_PATH, 'null', current.etag);
}

export async function withCrawlLease<T>(run: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  const stop = () => controller.abort();
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  try {
    return await publish(run, controller.signal);
  } finally {
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
  }
}

async function publish<T>(
  run: (signal: AbortSignal) => Promise<T>,
  signal: AbortSignal,
): Promise<T> {
  const workflow =
    process.env.GITHUB_ACTIONS === 'true' && process.env.GITHUB_WORKFLOW === 'Cron Crawl';
  const prior = await getJsonSnapshot(LEASE_PATH);
  if (prior.value !== null) {
    const held = Lease.parse(prior.value);
    // Only the serialized workflow can prove its previous runner has stopped.
    if (!held.workflow || !workflow || held.until > Date.now()) {
      throw new Error(
        held.workflow
          ? 'A scheduled chart publisher holds the lease.'
          : `A local chart publisher holds the lease. Only after verifying it has stopped, run pnpm crawl --release-stopped-local ${held.id}`,
      );
    }
  }
  signal.throwIfAborted();
  const lease = { id: randomUUID(), until: Date.now() + LEASE_MS, workflow };
  await putJson(LEASE_PATH, JSON.stringify(lease), prior.etag);
  try {
    signal.throwIfAborted();
    return await run(signal);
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
