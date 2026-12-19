import {
  CopyObjectCommand,
  GetObjectCommand,
  NoSuchKey,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';

/**
 * How long a published object may be served from cache before it is
 * revalidated. The crawl republishes in place, so this bounds how stale a
 * reader can be between runs.
 */
const CACHE_MAX_AGE_SECONDS = 60;

const BUCKET = 'sounds-abroad-charts';

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

const REQUIRED_ENV = [
  'R2_ACCOUNT_ID',
  'R2_ACCESS_KEY_ID',
  'R2_SECRET_ACCESS_KEY',
  'R2_PUBLIC_BASE_URL',
] as const;

/**
 * Fails before any work starts when the bucket is unreachable, so a long run
 * cannot get most of the way through and then die on its first upload.
 */
export function assertObjectStoreEnv(howToRun: string): void {
  const missing = REQUIRED_ENV.filter((name) => !process.env[name]);
  if (missing.length > 0) {
    throw new Error(`${missing.join(', ')} missing. ${howToRun}`);
  }
}

let client: S3Client | undefined;

/**
 * The bucket client, built once per process.
 *
 * Deferred rather than built at import time so a script that never uploads
 * (a dry run, a test importing a sibling export) does not require credentials
 * just to load this module.
 */
function objectStore(): S3Client {
  client ??= new S3Client({
    region: 'auto',
    endpoint: `https://${requireEnv('R2_ACCOUNT_ID')}.r2.cloudflarestorage.com`,
    credentials: {
      accessKeyId: requireEnv('R2_ACCESS_KEY_ID'),
      secretAccessKey: requireEnv('R2_SECRET_ACCESS_KEY'),
      sessionToken: process.env.R2_SESSION_TOKEN,
    },
  });
  return client;
}

/** The public URL a published object is served from. */
export function publicUrl(key: string): string {
  return `${requireEnv('R2_PUBLIC_BASE_URL').replace(/\/$/, '')}/${key}`;
}

/**
 * Reads the JSON document at `key` from the bucket itself, past any edge cache,
 * so a writer reads the same object it overwrites. Null when nothing is there.
 */
export async function getJson(key: string): Promise<unknown> {
  return (await getJsonSnapshot(key)).value;
}

export async function getJsonSnapshot(
  key: string,
): Promise<{ value: unknown; etag: string | null }> {
  try {
    const res = await objectStore().send(new GetObjectCommand({ Bucket: BUCKET, Key: key }));
    const body = await res.Body?.transformToString();
    if (body === undefined) throw new Error(`Empty body at ${key}.`);
    if (!res.ETag) throw new Error(`Missing version at ${key}.`);
    return { value: JSON.parse(body), etag: res.ETag };
  } catch (error) {
    if (error instanceof NoSuchKey) return { value: null, etag: null };
    throw error;
  }
}

/** A null version permits creation only. Omit the version for unconditional writes. */
export async function putJson(key: string, body: string, etag?: string | null): Promise<string> {
  await objectStore().send(
    new PutObjectCommand({
      Bucket: BUCKET,
      Key: key,
      Body: body,
      IfMatch: etag ?? undefined,
      IfNoneMatch: etag === null ? '*' : undefined,
      ContentType: 'application/json',
      CacheControl: `max-age=${CACHE_MAX_AGE_SECONDS}`,
    }),
  );
  return publicUrl(key);
}

/** Copies an already-published object to a second key within the bucket. */
export async function copyObject(fromKey: string, toKey: string): Promise<string> {
  await objectStore().send(
    new CopyObjectCommand({
      Bucket: BUCKET,
      CopySource: `${BUCKET}/${fromKey}`,
      Key: toKey,
      ContentType: 'application/json',
      MetadataDirective: 'REPLACE',
      CacheControl: `max-age=${CACHE_MAX_AGE_SECONDS}`,
    }),
  );
  return publicUrl(toKey);
}
