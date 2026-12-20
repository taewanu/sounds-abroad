import {
  CopyObjectCommand,
  GetObjectCommand,
  NoSuchKey,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';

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

export function assertObjectStoreEnv(howToRun: string): void {
  const missing = REQUIRED_ENV.filter((name) => !process.env[name]);
  if (missing.length > 0) {
    throw new Error(`${missing.join(', ')} missing. ${howToRun}`);
  }
}

let client: S3Client | undefined;

// Defer credential checks so dry runs can import this module.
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

export function publicUrl(key: string): string {
  return `${requireEnv('R2_PUBLIC_BASE_URL').replace(/\/$/, '')}/${key}`;
}

// Read directly from the bucket so writes never start from a cached copy.
export async function getJson(key: string): Promise<unknown> {
  return (await getJsonSnapshot(key)).value;
}

export async function getJsonSnapshot(
  key: string,
): Promise<{ value: unknown; etag: string | null; metadata?: Record<string, string> }> {
  try {
    const res = await objectStore().send(new GetObjectCommand({ Bucket: BUCKET, Key: key }));
    const body = await res.Body?.transformToString();
    if (body === undefined) throw new Error(`Empty body at ${key}.`);
    if (!res.ETag) throw new Error(`Missing version at ${key}.`);
    return { value: JSON.parse(body), etag: res.ETag, metadata: res.Metadata };
  } catch (error) {
    if (error instanceof NoSuchKey) return { value: null, etag: null };
    throw error;
  }
}

// A null ETag permits creation only, while an omitted ETag allows unconditional writes.
export async function putJson(
  key: string,
  body: string,
  etag?: string | null,
  metadata?: Record<string, string>,
): Promise<string> {
  await objectStore().send(
    new PutObjectCommand({
      Bucket: BUCKET,
      Key: key,
      Body: body,
      Metadata: metadata,
      IfMatch: etag ?? undefined,
      IfNoneMatch: etag === null ? '*' : undefined,
      ContentType: 'application/json',
      CacheControl: `max-age=${CACHE_MAX_AGE_SECONDS}`,
    }),
  );
  return publicUrl(key);
}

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
