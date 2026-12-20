import { randomUUID } from 'node:crypto';

import { z } from 'zod';

import { getJsonSnapshot, putJson } from '../lib/object-store';

const LEASE_PATH = 'charts/v1/crawl-lease.json';
const LEASE_MS = 125 * 60 * 1000;
const Lease = z.object({ id: z.string(), until: z.number() });

export async function withCrawlLease<T>(run: (check: () => void) => Promise<T>): Promise<T> {
  const prior = await getJsonSnapshot(LEASE_PATH);
  if (prior.value !== null && Lease.parse(prior.value).until > Date.now()) {
    throw new Error('A chart publisher is already running.');
  }
  const lease = { id: randomUUID(), until: Date.now() + LEASE_MS };
  await putJson(LEASE_PATH, JSON.stringify(lease), prior.etag);
  try {
    return await run(() => {
      if (Date.now() >= lease.until) throw new Error('The chart publication lease expired.');
    });
  } finally {
    const current = await getJsonSnapshot(LEASE_PATH);
    if (current.value !== null && Lease.parse(current.value).id === lease.id) {
      await putJson(LEASE_PATH, 'null', current.etag);
    }
  }
}
