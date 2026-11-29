import type { CommentaryStore } from '../../src/lib/commentary-store';

export interface PublishStoreDeps {
  backupLiveStore: () => Promise<string>;
  uploadPublishLedger: () => Promise<string>;
  uploadStore: (store: CommentaryStore) => Promise<string>;
}

export interface PublishedStore {
  url: string;
  backupUrl: string | null;
  publishesUrl: string;
  total: number;
}

/**
 * Publishes gate survivors over `live`, keeping every live card unless `replace`
 * asks for the survivors to become the whole store. A failed backup throws
 * before the upload, so the store is never overwritten without one. The publish
 * ledger is written before the store, so a failed write never leaves a live
 * card without a record of the models that made it (ADR-0026).
 */
export async function publishStore(
  survivors: CommentaryStore,
  live: CommentaryStore,
  { replace }: { replace: boolean },
  { backupLiveStore, uploadPublishLedger, uploadStore }: PublishStoreDeps,
): Promise<PublishedStore> {
  const next = replace ? survivors : { ...live, ...survivors };

  const backupUrl = Object.keys(live).length > 0 ? await backupLiveStore() : null;
  const publishesUrl = await uploadPublishLedger();
  const url = await uploadStore(next);

  return { url, backupUrl, publishesUrl, total: Object.keys(next).length };
}
