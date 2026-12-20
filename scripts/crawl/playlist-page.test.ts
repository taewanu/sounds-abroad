import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { expect, onTestFinished, test, vi } from 'vitest';

import { requestUrl } from '../../src/lib/__fixtures__/request-url';
import {
  createPlaylistPageFetcher,
  fetchPlaylistPage,
  parsePlaylistPage,
  PlaylistPageError,
} from './playlist-page';

const PLAYLIST_ID = 'pl.48229b41bbfc47d7af39dae8e8b5276e';

const FIXTURE_PATH = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '__fixtures__/playlist-page-kr.json',
);

interface RawTrackItem {
  contentDescriptor: { url: string };
  artwork: { dictionary: { url: string } };
}

interface RawServerData {
  data: { data: { sections: { itemKind?: string; items: RawTrackItem[] }[] } }[];
}

/**
 * The fixture holds the embedded block alone, not the ~700 KB page around it.
 * Telemetry keys the parser never reads were pruned when it was captured, so
 * what it pins is exactly the shape the contract depends on.
 */
async function loadServerData(): Promise<string> {
  return readFile(FIXTURE_PATH, 'utf8');
}

function pageHtml(serverData: string): string {
  return [
    '<html><head><title>playlist</title></head><body>',
    `<script type="application/json" id="serialized-server-data">${serverData}</script>`,
    '</body></html>',
  ].join('');
}

function trackItems(serverData: string): unknown[] {
  const sections = (JSON.parse(serverData) as RawServerData).data[0].data.sections;
  return sections.find((s) => s.itemKind === 'trackLockup')!.items;
}

test('reads every track out of the captured kr playlist page', async () => {
  const serverData = await loadServerData();
  const items = trackItems(serverData) as {
    title: string;
    artistName: string;
    contentDescriptor: { identifiers: { storeAdamID: string }; url: string };
  }[];

  const tracks = parsePlaylistPage(pageHtml(serverData), PLAYLIST_ID);

  expect(tracks).toHaveLength(items.length);
  expect(tracks[0]).toMatchObject({
    rank: 1,
    id: items[0].contentDescriptor.identifiers.storeAdamID,
    name: items[0].title,
    artist: items[0].artistName,
    appleUrl: items[0].contentDescriptor.url,
  });
});

test('ranks tracks by their order in the section', async () => {
  const serverData = await loadServerData();

  const tracks = parsePlaylistPage(pageHtml(serverData), PLAYLIST_ID);

  expect(tracks.map((t) => t.rank)).toEqual(tracks.map((_, index) => index + 1));
});

test('renders the artwork template at the requested dimensions', async () => {
  const serverData = await loadServerData();

  const tracks = parsePlaylistPage(pageHtml(serverData), PLAYLIST_ID);

  expect(tracks.every((t) => t.artworkUrl.includes('600x600'))).toBe(true);
  expect(tracks.every((t) => !t.artworkUrl.includes('{'))).toBe(true);
});

test('skips an item that no longer matches, keeping the rest', async () => {
  const serverData = await loadServerData();
  const parsed = JSON.parse(serverData) as RawServerData;
  const items: unknown[] = parsed.data[0].data.sections.find(
    (s) => s.itemKind === 'trackLockup',
  )!.items;
  const kept = items.length - 1;
  items[0] = { title: 'orphan with no descriptor' };

  const tracks = parsePlaylistPage(pageHtml(JSON.stringify(parsed)), PLAYLIST_ID);

  expect(tracks).toHaveLength(kept);
});

test('throws missing-block when the page carries no embedded state', () => {
  expect(() => parsePlaylistPage('<html><body>nope</body></html>', PLAYLIST_ID)).toThrowError(
    PlaylistPageError,
  );
});

test('names the playlist on the thrown error', () => {
  expect(() => parsePlaylistPage('<html></html>', PLAYLIST_ID)).toThrowError(
    expect.objectContaining({
      playlistId: PLAYLIST_ID,
      kind: 'missing-block',
    }),
  );
});

test('throws json when the embedded block is not JSON', () => {
  expect(() => parsePlaylistPage(pageHtml('not json'), PLAYLIST_ID)).toThrowError(
    expect.objectContaining({ kind: 'json' }),
  );
});

test('throws shape when the envelope no longer matches', () => {
  expect(() => parsePlaylistPage(pageHtml(JSON.stringify({ data: [] })), PLAYLIST_ID)).toThrowError(
    expect.objectContaining({ kind: 'shape' }),
  );
});

test('throws shape when no track section is present', () => {
  const serverData = JSON.stringify({
    data: [{ data: { sections: [{ itemKind: 'spacer', items: [] }] } }],
  });

  expect(() => parsePlaylistPage(pageHtml(serverData), PLAYLIST_ID)).toThrowError(
    expect.objectContaining({ kind: 'shape' }),
  );
});

test('throws shape when every item in the track section is unusable', () => {
  const serverData = JSON.stringify({
    data: [
      {
        data: {
          sections: [{ itemKind: 'trackLockup', items: [{ title: 'orphan' }] }],
        },
      },
    ],
  });

  expect(() => parsePlaylistPage(pageHtml(serverData), PLAYLIST_ID)).toThrowError(
    expect.objectContaining({ kind: 'shape' }),
  );
});

test('a transient page error retries through the same request throttle', async () => {
  const body = pageHtml(await loadServerData());
  vi.useFakeTimers();
  onTestFinished(() => {
    vi.useRealTimers();
  });
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(new Response(null, { status: 500 }))
    .mockResolvedValueOnce(new Response(body));
  const page = createPlaylistPageFetcher(undefined, { fetch });
  const result = page(PLAYLIST_ID, 'https://music.apple.com/kr/playlist/x');
  await vi.advanceTimersByTimeAsync(249);
  expect(fetch).toHaveBeenCalledTimes(1);
  await vi.runAllTimersAsync();
  expect((await result).length).toBeGreaterThan(0);
  expect(fetch).toHaveBeenCalledTimes(2);
});

test('the page retry budget is shared across a run and excludes permanent failures', async () => {
  vi.useFakeTimers();
  onTestFinished(() => {
    vi.useRealTimers();
  });
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(new Response(null, { status: 404 }))
    .mockResolvedValue(new Response(null, { status: 503 }));
  const page = createPlaylistPageFetcher(undefined, { fetch });
  const attempts = Promise.allSettled(
    Array.from({ length: 12 }, () => page(PLAYLIST_ID, 'https://music.apple.com/kr/playlist/x')),
  );
  await vi.runAllTimersAsync();
  const results = await attempts;
  expect(results.every((r) => r.status === 'rejected')).toBe(true);
  expect(results[0]).toMatchObject({ reason: { status: 404 } });
  expect(fetch).toHaveBeenCalledTimes(22);
});

test('a broken retry body remains a recoverable playlist failure', async () => {
  const broken = new Response(
    new ReadableStream({
      start(controller) {
        controller.error(new TypeError('incomplete response'));
      },
    }),
  );
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(broken);
  const page = createPlaylistPageFetcher(undefined, { fetch });
  await expect(page(PLAYLIST_ID, 'https://music.apple.com/kr/playlist/x')).rejects.toMatchObject({
    kind: 'network',
    playlistId: PLAYLIST_ID,
  });
});

test('the extra request has a deadline and observes crawl cancellation', async () => {
  const crawl = new AbortController();
  const timeout = vi.spyOn(AbortSignal, 'timeout');
  onTestFinished(() => {
    timeout.mockRestore();
  });
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(new Response(null, { status: 502 }))
    .mockImplementationOnce((_: unknown, init?: RequestInit) => {
      crawl.abort();
      init?.signal?.throwIfAborted();
      return new Response(null, { status: 500 });
    });
  const page = createPlaylistPageFetcher(crawl.signal, { fetch });
  await expect(page(PLAYLIST_ID, 'https://music.apple.com/kr/playlist/x')).rejects.toMatchObject({
    name: 'AbortError',
  });
  expect(timeout).toHaveBeenCalledWith(5000);
});

test('fetchPlaylistPage throws http on non-OK status', async () => {
  const failingFetch: typeof fetch = async () => new Response('', { status: 404 });

  await expect(
    fetchPlaylistPage(PLAYLIST_ID, 'https://music.apple.com/kr/playlist/x', {
      fetch: failingFetch,
    }),
  ).rejects.toMatchObject({ kind: 'http', playlistId: PLAYLIST_ID });
});

test('fetchPlaylistPage throws network when fetch rejects', async () => {
  const failingFetch: typeof fetch = async () => {
    throw new TypeError('boom');
  };

  await expect(
    fetchPlaylistPage(PLAYLIST_ID, 'https://music.apple.com/kr/playlist/x', {
      fetch: failingFetch,
    }),
  ).rejects.toMatchObject({ kind: 'network' });
});

test("fetchPlaylistPage requests the playlist's own URL", async () => {
  const serverData = await loadServerData();
  const appleUrl = 'https://music.apple.com/kr/playlist/kpopwrld/pl.482';
  const seen: string[] = [];
  const spyFetch: typeof fetch = async (input: RequestInfo | URL) => {
    seen.push(requestUrl(input));
    return new Response(pageHtml(serverData), { status: 200 });
  };

  await fetchPlaylistPage(PLAYLIST_ID, appleUrl, { fetch: spyFetch });

  expect(seen).toEqual([appleUrl]);
});

// The URL rules are wired into the track schema, so a lockup carrying a value
// they refuse stops being usable. The parser's existing contract decides what
// that costs: one unusable item is skipped, a section with nothing left throws.
test('a track whose storefront URL is refused is skipped, keeping its section-mates', async () => {
  const data = JSON.parse(await loadServerData()) as RawServerData;
  const items = data.data[0].data.sections[1].items;
  items[0].contentDescriptor.url = 'javascript:alert(1)';

  const tracks = parsePlaylistPage(pageHtml(JSON.stringify(data)), PLAYLIST_ID);

  expect(tracks).toHaveLength(items.length - 1);
});

test('a track whose artwork host is refused is skipped, keeping its section-mates', async () => {
  const data = JSON.parse(await loadServerData()) as RawServerData;
  const items = data.data[0].data.sections[1].items;
  items[0].artwork.dictionary.url = 'https://evil.test/{w}x{h}bb.{f}';

  const tracks = parsePlaylistPage(pageHtml(JSON.stringify(data)), PLAYLIST_ID);

  expect(tracks).toHaveLength(items.length - 1);
});

test('a track section left with nothing usable is a broken contract, not an empty playlist', async () => {
  const data = JSON.parse(await loadServerData()) as RawServerData;
  for (const item of data.data[0].data.sections[1].items) {
    item.contentDescriptor.url = 'javascript:alert(1)';
  }

  expect(() => parsePlaylistPage(pageHtml(JSON.stringify(data)), PLAYLIST_ID)).toThrow(
    PlaylistPageError,
  );
});

test('fetchPlaylistPage refuses a target off the storefront host before fetching', async () => {
  let called = false;
  const recording = (async () => {
    called = true;
    return new Response('');
  }) as typeof fetch;

  await expect(
    fetchPlaylistPage(PLAYLIST_ID, 'https://evil.test/playlist', {
      fetch: recording,
    }),
  ).rejects.toMatchObject({ name: 'PlaylistPageError', kind: 'refused' });
  expect(called).toBe(false);
});
