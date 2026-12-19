import { NoSuchKey } from '@aws-sdk/client-s3';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { getJsonSnapshot, putJson } from './object-store';

const send = vi.hoisted(() => vi.fn<(command: { input: unknown }) => Promise<unknown>>());
vi.mock('@aws-sdk/client-s3', async (original) => ({
  ...(await original<typeof import('@aws-sdk/client-s3')>()),
  S3Client: class {
    send = send;
  },
}));

beforeEach(() => {
  for (const key of [
    'R2_ACCOUNT_ID',
    'R2_ACCESS_KEY_ID',
    'R2_SECRET_ACCESS_KEY',
    'R2_PUBLIC_BASE_URL',
  ]) {
    vi.stubEnv(key, 'fixture');
  }
  send.mockReset().mockResolvedValue({});
});

afterEach(() => {
  vi.unstubAllEnvs();
});

test('a changed document rejects a stale write without an unconditional retry', async () => {
  send.mockResolvedValueOnce({ ETag: '"original"', Body: { transformToString: async () => '{}' } });
  const snapshot = await getJsonSnapshot('document');
  expect(snapshot.value).toEqual({});
  send.mockRejectedValueOnce(new Error('Precondition failed'));
  await expect(putJson('document', '{}', snapshot.etag)).rejects.toThrow('Precondition failed');
  expect(send).toHaveBeenCalledTimes(2);
  expect(send.mock.calls[1][0].input).toMatchObject({
    IfMatch: '"original"',
    IfNoneMatch: undefined,
  });
});

test('only a missing document permits a create-only write', async () => {
  send.mockRejectedValueOnce(new NoSuchKey({ message: 'missing', $metadata: {} }));
  const snapshot = await getJsonSnapshot('document');
  await putJson('document', '{}', snapshot.etag);
  expect(send.mock.calls[1][0].input).toMatchObject({ IfNoneMatch: '*', IfMatch: undefined });
});

test('a missing version on a successful read stops publication', async () => {
  send.mockResolvedValueOnce({ Body: { transformToString: async () => '{}' } });
  await expect(getJsonSnapshot('document')).rejects.toThrow('Missing version');
});

test('a crawl upload without a merge base remains unconditional', async () => {
  await putJson('chart', '{}');
  expect(send.mock.calls[0][0].input).toMatchObject({ IfMatch: undefined, IfNoneMatch: undefined });
});
