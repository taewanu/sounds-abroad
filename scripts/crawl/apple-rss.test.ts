import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { assert, expect, test } from 'vitest';

import { requestUrl } from '../../src/lib/__fixtures__/request-url';
import { AppleRssError, fetchAppleRss } from './apple-rss';

const FIXTURE_PATH = resolve(dirname(fileURLToPath(import.meta.url)), '__fixtures__/rss-kr.json');

interface RawFeed {
  feed: { results: Record<string, string>[] };
}

async function loadFixture(): Promise<string> {
  return readFile(FIXTURE_PATH, 'utf8');
}

function fakeFetch(response: { ok: boolean; status?: number; body: string }): typeof fetch {
  return async () =>
    new Response(response.body, {
      status: response.status ?? (response.ok ? 200 : 500),
    });
}

test('ranks every result the storefront returns', async () => {
  const body = await loadFixture();
  const raw = (JSON.parse(body) as RawFeed).feed.results[0];
  const tracks = await fetchAppleRss('kr', {
    fetch: fakeFetch({ ok: true, body }),
  });

  expect(tracks).toHaveLength(25);
  expect(tracks[0]).toEqual({
    rank: 1,
    id: raw.id,
    name: raw.name,
    artist: raw.artistName,
    appleUrl: raw.url,
    artworkUrl: raw.artworkUrl100.replace('/100x100bb.jpg', '/600x600bb.jpg'),
  });
});

test('rewrites 100x100 artwork URL to 600x600', async () => {
  const body = await loadFixture();
  const tracks = await fetchAppleRss('kr', {
    fetch: fakeFetch({ ok: true, body }),
  });

  for (const t of tracks) {
    expect(t.artworkUrl).not.toContain('/100x100bb.jpg');
    expect(t.artworkUrl).toContain('/600x600bb.jpg');
  }
});

test('hits the canonical rss.marketingtools.apple.com endpoint', async () => {
  const body = await loadFixture();
  const seen: string[] = [];
  const spyFetch: typeof fetch = async (input: RequestInfo | URL) => {
    seen.push(requestUrl(input));
    return new Response(body, { status: 200 });
  };

  await fetchAppleRss('kr', { fetch: spyFetch });

  expect(seen).toHaveLength(1);
  expect(seen[0]).toBe(
    'https://rss.marketingtools.apple.com/api/v2/kr/music/most-played/100/songs.json',
  );
});

test('throws AppleRssError on non-OK status', async () => {
  await expect(
    fetchAppleRss('kr', {
      fetch: fakeFetch({
        ok: false,
        status: 503,
        body: 'Service Unavailable',
      }),
    }),
  ).rejects.toBeInstanceOf(AppleRssError);
});

test('throws AppleRssError on invalid JSON', async () => {
  await expect(
    fetchAppleRss('kr', {
      fetch: fakeFetch({ ok: true, body: '<html>nope</html>' }),
    }),
  ).rejects.toBeInstanceOf(AppleRssError);
});

test('throws AppleRssError on shape mismatch', async () => {
  await expect(
    fetchAppleRss('kr', {
      fetch: fakeFetch({
        ok: true,
        body: JSON.stringify({ feed: { results: [] } }),
      }),
    }),
  ).rejects.toBeInstanceOf(AppleRssError);
});

test('accepts a storefront that ranks fewer songs than the depth asked for', async () => {
  const body = await loadFixture();
  const fixture = JSON.parse(body) as RawFeed;
  assert.equal(fixture.feed.results.length, 25);

  fixture.feed.results.pop();

  const tracks = await fetchAppleRss('kr', {
    fetch: fakeFetch({ ok: true, body: JSON.stringify(fixture) }),
  });

  expect(tracks).toHaveLength(24);
  expect(tracks.at(-1)?.rank).toBe(24);
});

test('rejects a feed longer than the depth asked for', async () => {
  const body = await loadFixture();
  const fixture = JSON.parse(body) as RawFeed;
  const one = fixture.feed.results[0];
  fixture.feed.results = Array.from({ length: 101 }, () => ({ ...one }));

  await expect(
    fetchAppleRss('kr', {
      fetch: fakeFetch({ ok: true, body: JSON.stringify(fixture) }),
    }),
  ).rejects.toBeInstanceOf(AppleRssError);
});

test('throws AppleRssError when fetch itself rejects', async () => {
  const failingFetch: typeof fetch = async () => {
    throw new TypeError('network down');
  };

  await expect(fetchAppleRss('kr', { fetch: failingFetch })).rejects.toBeInstanceOf(AppleRssError);
});

// Reject disallowed URLs at ingestion, before they can reach the published store.
test.each([
  { field: 'name', value: 'invalid\nrow' },
  { field: 'artistName', value: 'x'.repeat(1001) },
  { field: 'url', value: 'javascript:alert(1)' },
  { field: 'url', value: 'https://evil.test/kr/song/1' },
  { field: 'artworkUrl100', value: 'data:image/svg+xml,<svg/onload=alert(1)>' },
  { field: 'artworkUrl100', value: 'https://evil.test/100x100bb.jpg' },
])('a feed whose $field is $value fails the storefront', async ({ field, value }) => {
  const feed = JSON.parse(await loadFixture()) as RawFeed;
  feed.feed.results[0][field] = value;

  await expect(
    fetchAppleRss('kr', {
      fetch: fakeFetch({ ok: true, body: JSON.stringify(feed) }),
    }),
  ).rejects.toThrow(AppleRssError);
});

test('rejects a valid feed served for another storefront', async () => {
  const body = await loadFixture();
  await expect(fetchAppleRss('us', { fetch: fakeFetch({ ok: true, body }) })).rejects.toThrow(
    'different storefront',
  );
});

test('rejects a local feed whose song links point to another storefront', async () => {
  const raw = JSON.parse(await loadFixture()) as RawFeed;
  raw.feed.results[0].url = 'https://music.apple.com/us/album/1';
  await expect(
    fetchAppleRss('kr', { fetch: fakeFetch({ ok: true, body: JSON.stringify(raw) }) }),
  ).rejects.toThrow('different storefront');
});
