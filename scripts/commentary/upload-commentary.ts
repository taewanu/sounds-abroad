import type { CommentaryStore } from '../../src/lib/commentary-store';
import { copyObject, getJson, putJson } from '../lib/object-store';

export const COMMENTARY_PATHNAME = 'commentary/v1/commentary.json';

// Keep unrecognized entries so a merge cannot silently erase them.
export async function readLiveCommentary(
  read: (key: string) => Promise<unknown> = getJson,
): Promise<CommentaryStore> {
  const json = await read(COMMENTARY_PATHNAME);
  if (json === null) return {};
  if (typeof json !== 'object' || Array.isArray(json)) {
    throw new Error(`Commentary store at ${COMMENTARY_PATHNAME} is not a JSON object.`);
  }
  return json as CommentaryStore;
}

export async function uploadCommentary(
  store: CommentaryStore,
  etag: string | null,
): Promise<string> {
  return putJson(COMMENTARY_PATHNAME, JSON.stringify(store, null, 2), etag);
}

export async function backupCommentary(timestamp: string): Promise<string> {
  const safe = timestamp.replace(/[:.]/g, '-');
  return copyObject(COMMENTARY_PATHNAME, `commentary/v1/backups/commentary-${safe}.json`);
}
