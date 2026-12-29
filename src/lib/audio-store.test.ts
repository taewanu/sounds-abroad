import { assert, beforeEach, describe, expect, test, vi } from 'vitest';

import { track as trackEvent } from '@/lib/analytics';
import { DEFAULT_CHART_MODE } from '@/lib/chart-mode';
import { SONGS_CHART, type ChartRef } from '@/lib/chart-ref';
import type { Track } from '@/lib/chart-schema';

import type { AudioEngine } from './audio-engine';
import { createAudioStore } from './audio-store';
import {
  clearNowPlaying,
  setActionHandlers,
  setNowPlaying,
  setPlaybackState,
} from './media-session';

vi.mock('@/lib/analytics', () => ({ track: vi.fn() }));

vi.mock('./media-session', () => ({
  setNowPlaying: vi.fn(),
  clearNowPlaying: vi.fn(),
  setPlaybackState: vi.fn(),
  setActionHandlers: vi.fn(),
}));

// A chart ref outside the songs sentinel, standing for any of a country's
// other charts.
const PLAYLIST_REF = 'pl.other';

// A playback location, defaulting to the chart every country carries.
function at(countryCode: string, chartRef: ChartRef = SONGS_CHART) {
  return { countryCode, chartRef, mode: DEFAULT_CHART_MODE };
}

type EventType = 'ended' | 'error' | 'play' | 'pause';

interface MockAudio extends AudioEngine {
  _trigger: (event: EventType) => void;
  _srcWrites: number;
}

function makeMockAudio(): MockAudio {
  const listeners: Partial<Record<EventType, Array<() => void>>> = {};
  let src = '';
  const audio: MockAudio = {
    get src() {
      return src;
    },
    set src(value: string) {
      audio._srcWrites++;
      src = value;
    },
    _srcWrites: 0,
    play: vi.fn().mockResolvedValue(undefined),
    pause: vi.fn(),
    volumeAdjustable: true,
    setVolume: vi.fn(),
    setMuted: vi.fn(),
    addEventListener: vi.fn((type: EventType, listener: () => void) => {
      (listeners[type] ??= []).push(listener);
    }),
    removeEventListener: vi.fn(),
    _trigger: (event) => {
      (listeners[event] ?? []).forEach((l) => l());
    },
  };
  return audio;
}

function makeTrack(overrides: Partial<Track> = {}): Track {
  return {
    rank: 1,
    name: 'Test Track',
    artist: 'Test Artist',
    previewUrl: 'https://example.com/preview.m4a',
    artworkUrl: 'https://example.com/art.jpg',
    appleUrl: 'https://music.apple.com/x',
    spotifyUrl: 'https://open.spotify.com/search/x',
    ...overrides,
  };
}

describe('createAudioStore', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test('initial state: no track, not playing, no country', () => {
    const store = createAudioStore(() => makeMockAudio());

    expect(store.getState().currentTrack).toBeNull();
    expect(store.getState().isPlaying).toBe(false);
    expect(store.getState().currentCountryCode).toBeNull();
  });

  test('initial volume is full', () => {
    const store = createAudioStore(() => makeMockAudio());

    expect(store.getState().volume).toBe(1);
  });

  test('lastStep starts null so a mounting surface never sees a direction', () => {
    const store = createAudioStore(() => makeMockAudio());

    expect(store.getState().lastStep).toBeNull();
  });

  test('signalStep records the direction and bumps the nonce per call', () => {
    const store = createAudioStore(() => makeMockAudio());

    store.getState().signalStep(1);
    const first = store.getState().lastStep;
    store.getState().signalStep(1);
    const second = store.getState().lastStep;

    expect(first).toEqual({ dir: 1, nonce: 1 });
    expect(second).toEqual({ dir: 1, nonce: 2 });
  });

  test('signalStep keeps the nonce monotonic across a direction flip', () => {
    const store = createAudioStore(() => makeMockAudio());
    store.getState().signalStep(1);

    store.getState().signalStep(-1);

    expect(store.getState().lastStep).toEqual({ dir: -1, nonce: 2 });
  });

  test('a plain toggle never records a step direction', () => {
    const store = createAudioStore(() => makeMockAudio());

    store.getState().toggle(makeTrack());

    expect(store.getState().lastStep).toBeNull();
  });

  test('setVolume updates the volume state', () => {
    const store = createAudioStore(() => makeMockAudio());

    store.getState().setVolume(0.4);

    expect(store.getState().volume).toBe(0.4);
  });

  test('setVolume drives the audio engine volume', () => {
    const audio = makeMockAudio();
    const store = createAudioStore(() => audio);

    store.getState().setVolume(0.4);

    expect(audio.setVolume).toHaveBeenCalledWith(0.4);
  });

  test('setMuted drives the engine and leaves the level alone', () => {
    const audio = makeMockAudio();
    const store = createAudioStore(() => audio);
    const level = store.getState().volume;

    store.getState().setMuted(true);

    expect(audio.setMuted).toHaveBeenCalledWith(true);
    expect(store.getState().muted).toBe(true);
    expect(store.getState().volume).toBe(level);
  });

  test('volumeAdjustable mirrors the engine once playback creates it', () => {
    const audio = { ...makeMockAudio(), volumeAdjustable: false };
    const store = createAudioStore(() => audio);

    store.getState().toggle(makeTrack());

    expect(store.getState().volumeAdjustable).toBe(audio.volumeAdjustable);
  });

  test('volume holds across a track switch', () => {
    const store = createAudioStore(() => makeMockAudio());
    store.getState().setVolume(0.3);

    store.getState().toggle(makeTrack({ previewUrl: 'https://example.com/next.m4a' }));

    expect(store.getState().volume).toBe(0.3);
  });

  test('toggle plays a new track', () => {
    const audio = makeMockAudio();
    const store = createAudioStore(() => audio);
    const track = makeTrack({ previewUrl: 'https://example.com/a.m4a' });

    store.getState().toggle(track);

    expect(audio.src).toBe(track.previewUrl);
    expect(audio.play).toHaveBeenCalledOnce();
    expect(store.getState().currentTrack).toBe(track);
    expect(store.getState().isPlaying).toBe(true);
  });

  test('toggle on same track while playing pauses (currentTrack preserved)', () => {
    const audio = makeMockAudio();
    const store = createAudioStore(() => audio);
    const track = makeTrack();
    store.getState().toggle(track);

    store.getState().toggle(track);

    expect(audio.pause).toHaveBeenCalledOnce();
    expect(store.getState().isPlaying).toBe(false);
    expect(store.getState().currentTrack).toBe(track);
  });

  test('toggle on different track while playing switches', () => {
    const audio = makeMockAudio();
    const store = createAudioStore(() => audio);
    const trackA = makeTrack({
      appleUrl: 'https://music.apple.com/x?i=a',
      previewUrl: 'https://example.com/a.m4a',
    });
    const trackB = makeTrack({
      appleUrl: 'https://music.apple.com/x?i=b',
      previewUrl: 'https://example.com/b.m4a',
    });
    store.getState().toggle(trackA);

    store.getState().toggle(trackB);

    expect(audio.src).toBe(trackB.previewUrl);
    expect(store.getState().currentTrack).toBe(trackB);
    expect(store.getState().isPlaying).toBe(true);
  });

  test('toggle of the current song from another country adopts the new context', () => {
    const audio = makeMockAudio();
    const store = createAudioStore(() => audio);
    // One song charting in two countries: same id, one shared preview asset.
    const inA = makeTrack({
      rank: 3,
      appleUrl: 'https://music.apple.com/kr/album/x/1?i=42',
      previewUrl: 'https://example.com/shared.m4a',
    });
    const inB = makeTrack({
      rank: 7,
      appleUrl: 'https://music.apple.com/us/album/x/1?i=42',
      previewUrl: 'https://example.com/shared.m4a',
    });
    store.getState().toggle(inA, at('kr'));

    store.getState().toggle(inB, at('us'));

    expect(store.getState().currentCountryCode).toBe('us');
    expect(store.getState().currentTrack).toBe(inB);
    expect(store.getState().isPlaying).toBe(true);
    expect(audio.pause).not.toHaveBeenCalled();
  });

  test('toggle of the current song at the same location pauses, not switches', () => {
    const audio = makeMockAudio();
    const store = createAudioStore(() => audio);
    const track = makeTrack({ appleUrl: 'https://music.apple.com/x?i=42' });
    store.getState().toggle(track, at('kr'));

    store.getState().toggle(track, at('kr'));

    expect(audio.pause).toHaveBeenCalledOnce();
    expect(store.getState().isPlaying).toBe(false);
    expect(store.getState().currentCountryCode).toBe('kr');
  });

  test('toggle on new track stores the location it was played from', () => {
    const store = createAudioStore(() => makeMockAudio());
    const track = makeTrack();

    store.getState().toggle(track, at('br', PLAYLIST_REF));

    expect(store.getState().currentCountryCode).toBe('br');
    expect(store.getState().currentChartRef).toBe(PLAYLIST_REF);
  });

  test('toggle on new track with no location leaves the location unset', () => {
    const store = createAudioStore(() => makeMockAudio());
    const track = makeTrack();

    store.getState().toggle(track);

    expect(store.getState().currentCountryCode).toBeNull();
    expect(store.getState().currentChartRef).toBeNull();
  });

  test('the same song reached from another chart of the country switches, not resumes', () => {
    const audio = makeMockAudio();
    const store = createAudioStore(() => audio);
    const track = makeTrack({ appleUrl: 'https://music.apple.com/x?i=42' });
    store.getState().toggle(track, at('br'));

    store.getState().toggle(track, at('br', PLAYLIST_REF));

    expect(audio.pause).not.toHaveBeenCalled();
    expect(store.getState().isPlaying).toBe(true);
    expect(store.getState().currentChartRef).toBe(PLAYLIST_REF);
  });

  test('resume (toggle same track after pause) preserves the location', () => {
    const audio = makeMockAudio();
    const store = createAudioStore(() => audio);
    const track = makeTrack();
    store.getState().toggle(track, at('br', PLAYLIST_REF));
    store.getState().toggle(track); // pause
    assert(store.getState().isPlaying === false, 'arrange: paused');

    store.getState().toggle(track); // resume with no location

    expect(store.getState().currentCountryCode).toBe('br');
    expect(store.getState().currentChartRef).toBe(PLAYLIST_REF);
    expect(store.getState().isPlaying).toBe(true);
  });

  test('stop clears the location', () => {
    const store = createAudioStore(() => makeMockAudio());
    store.getState().toggle(makeTrack(), at('br'));

    store.getState().stop();

    expect(store.getState().currentCountryCode).toBeNull();
    expect(store.getState().currentChartRef).toBeNull();
  });

  test('stop clears currentTrack and isPlaying', () => {
    const audio = makeMockAudio();
    const store = createAudioStore(() => audio);
    store.getState().toggle(makeTrack());

    store.getState().stop();

    expect(audio.pause).toHaveBeenCalledOnce();
    expect(store.getState().currentTrack).toBeNull();
    expect(store.getState().isPlaying).toBe(false);
  });

  test('pause stops playback but preserves currentTrack and location', () => {
    const audio = makeMockAudio();
    const store = createAudioStore(() => audio);
    const track = makeTrack();
    store.getState().toggle(track, at('br'));

    store.getState().pause();

    expect(audio.pause).toHaveBeenCalledOnce();
    expect(store.getState().isPlaying).toBe(false);
    expect(store.getState().currentTrack).toBe(track);
    expect(store.getState().currentCountryCode).toBe('br');
  });

  test('pause does not increment endedSignal so auto-advance stays put', () => {
    const audio = makeMockAudio();
    const store = createAudioStore(() => audio);
    store.getState().toggle(makeTrack());

    store.getState().pause();

    expect(store.getState().endedSignal).toBe(0);
  });

  test('ended event: isPlaying false, currentTrack preserved', () => {
    const audio = makeMockAudio();
    const store = createAudioStore(() => audio);
    const track = makeTrack();
    store.getState().toggle(track);

    audio._trigger('ended');

    expect(store.getState().isPlaying).toBe(false);
    expect(store.getState().currentTrack).toBe(track);
  });

  test('ended event increments endedSignal so subscribers can auto-advance', () => {
    const audio = makeMockAudio();
    const store = createAudioStore(() => audio);
    store.getState().toggle(makeTrack());

    audio._trigger('ended');

    expect(store.getState().endedSignal).toBe(1);
  });

  test('completion reports the finished country and rank when a subscriber advances playback', () => {
    const audio = makeMockAudio();
    const store = createAudioStore(() => audio);
    store.getState().toggle(makeTrack({ rank: 8 }), at('br'));
    store.subscribe((state, previous) => {
      if (state.endedSignal !== previous.endedSignal) {
        state.toggle(makeTrack({ rank: 1 }), at('us'));
      }
    });

    audio._trigger('ended');

    expect(store.getState().currentCountryCode).toBe('us');
    expect(trackEvent).toHaveBeenCalledWith('preview_completed', { country: 'br', rank: 8 });
  });

  test('endedSignal accumulates across consecutive ended events', () => {
    const audio = makeMockAudio();
    const store = createAudioStore(() => audio);
    const trackA = makeTrack();
    const trackB = makeTrack({
      appleUrl: 'https://music.apple.com/x?i=b',
      previewUrl: 'https://example.com/b.m4a',
    });
    store.getState().toggle(trackA);
    audio._trigger('ended');
    store.getState().toggle(trackB);

    audio._trigger('ended');

    expect(store.getState().endedSignal).toBe(2);
  });

  test('error event: isPlaying false, currentTrack preserved', () => {
    const audio = makeMockAudio();
    const store = createAudioStore(() => audio);
    const track = makeTrack();
    store.getState().toggle(track);

    audio._trigger('error');

    expect(store.getState().isPlaying).toBe(false);
    expect(store.getState().currentTrack).toBe(track);
  });

  test("error event records lastError with the errored track's previewUrl", () => {
    const audio = makeMockAudio();
    const store = createAudioStore(() => audio);
    const track = makeTrack({ previewUrl: 'https://example.com/broken.m4a' });
    store.getState().toggle(track);

    audio._trigger('error');

    expect(store.getState().lastError).toEqual({
      previewUrl: track.previewUrl,
    });
  });

  test('toggle clears lastError when switching tracks', () => {
    const audio = makeMockAudio();
    const store = createAudioStore(() => audio);
    const errored = makeTrack({
      appleUrl: 'https://music.apple.com/x?i=broken',
      previewUrl: 'https://example.com/broken.m4a',
    });
    const next = makeTrack({
      appleUrl: 'https://music.apple.com/x?i=working',
      previewUrl: 'https://example.com/working.m4a',
    });
    store.getState().toggle(errored);
    audio._trigger('error');
    assert(store.getState().lastError !== null, 'arrange: error event should set lastError');

    store.getState().toggle(next);

    expect(store.getState().lastError).toBeNull();
  });

  test('stop clears lastError', () => {
    const audio = makeMockAudio();
    const store = createAudioStore(() => audio);
    const track = makeTrack();
    store.getState().toggle(track);
    audio._trigger('error');
    assert(store.getState().lastError !== null, 'arrange: error event should set lastError');

    store.getState().stop();

    expect(store.getState().lastError).toBeNull();
  });

  test('play rejection clears isPlaying and records lastError', async () => {
    const audio = makeMockAudio();
    const store = createAudioStore(() => audio);
    const track = makeTrack({ previewUrl: 'https://example.com/blocked.m4a' });
    vi.mocked(audio.play).mockRejectedValueOnce(
      new DOMException('autoplay blocked', 'NotAllowedError'),
    );

    store.getState().toggle(track);
    await Promise.resolve();

    expect(store.getState().isPlaying).toBe(false);
    expect(store.getState().lastError).toEqual({
      previewUrl: track.previewUrl,
    });
  });

  test('play rejection with AbortError leaves state untouched (benign interrupt)', async () => {
    const audio = makeMockAudio();
    const store = createAudioStore(() => audio);
    const track = makeTrack();
    vi.mocked(audio.play).mockRejectedValueOnce(new DOMException('interrupted', 'AbortError'));

    store.getState().toggle(track);
    await Promise.resolve();

    expect(store.getState().isPlaying).toBe(true);
    expect(store.getState().lastError).toBeNull();
  });

  test("a stale play rejection does not clobber a newer track's state", async () => {
    const audio = makeMockAudio();
    const store = createAudioStore(() => audio);
    const trackA = makeTrack({
      appleUrl: 'https://music.apple.com/x?i=a',
      previewUrl: 'https://example.com/a.m4a',
    });
    const trackB = makeTrack({
      appleUrl: 'https://music.apple.com/x?i=b',
      previewUrl: 'https://example.com/b.m4a',
    });
    vi.mocked(audio.play).mockRejectedValueOnce(
      new DOMException('autoplay blocked', 'NotAllowedError'),
    );

    store.getState().toggle(trackA);
    store.getState().toggle(trackB);
    await Promise.resolve();

    expect(store.getState().currentTrack).toBe(trackB);
    expect(store.getState().isPlaying).toBe(true);
    expect(store.getState().lastError).toBeNull();
  });

  test("a stale rejection sharing the live track's previewUrl does not clobber it", async () => {
    const audio = makeMockAudio();
    const store = createAudioStore(() => audio);
    const trackA = makeTrack({
      appleUrl: 'https://music.apple.com/x?i=a',
      previewUrl: 'https://example.com/a.m4a',
    });
    const trackB = makeTrack({
      appleUrl: 'https://music.apple.com/x?i=b',
      previewUrl: 'https://example.com/b.m4a',
    });
    // Only the first attempt rejects; re-selecting trackA succeeds. The stale
    // rejection shares trackA's previewUrl, so a value-keyed guard would let it
    // through and mark the live re-attempt as errored.
    vi.mocked(audio.play).mockRejectedValueOnce(
      new DOMException('autoplay blocked', 'NotAllowedError'),
    );

    store.getState().toggle(trackA); // attempt 1 (rejects)
    store.getState().toggle(trackB); // attempt 2
    store.getState().toggle(trackA); // attempt 3 (live)
    await Promise.resolve();

    expect(store.getState().currentTrack).toBe(trackA);
    expect(store.getState().isPlaying).toBe(true);
    expect(store.getState().lastError).toBeNull();
  });

  test('browser pause event syncs store (Layer 1)', () => {
    const audio = makeMockAudio();
    const store = createAudioStore(() => audio);
    const track = makeTrack();
    store.getState().toggle(track);

    audio._trigger('pause');

    expect(store.getState().isPlaying).toBe(false);
    expect(store.getState().currentTrack).toBe(track);
  });

  test('browser play event syncs store (Layer 1)', () => {
    const audio = makeMockAudio();
    const store = createAudioStore(() => audio);
    const track = makeTrack();
    store.getState().toggle(track);
    audio._trigger('pause');

    audio._trigger('play');

    expect(store.getState().isPlaying).toBe(true);
  });

  test('audio element is created lazily on first action', () => {
    const factory = vi.fn(() => makeMockAudio());
    createAudioStore(factory);

    expect(factory).not.toHaveBeenCalled();
  });

  test('audio element is reused across actions', () => {
    const factory = vi.fn(() => makeMockAudio());
    const store = createAudioStore(factory);

    store.getState().toggle(makeTrack({ previewUrl: 'a' }));
    store.getState().toggle(makeTrack({ previewUrl: 'b' }));
    store.getState().stop();

    expect(factory).toHaveBeenCalledOnce();
  });

  test('resume in place replays without rewriting src so the preview continues', () => {
    const audio = makeMockAudio();
    const store = createAudioStore(() => audio);
    const track = makeTrack();
    store.getState().toggle(track);
    store.getState().pause();

    store.getState().toggle(track);

    expect(audio._srcWrites).toBe(1);
    expect(audio.play).toHaveBeenCalledTimes(2);
    expect(store.getState().isPlaying).toBe(true);
  });

  test('toggle on a new track publishes now-playing metadata', () => {
    const store = createAudioStore(() => makeMockAudio());
    const track = makeTrack();

    store.getState().toggle(track);

    expect(setNowPlaying).toHaveBeenCalledWith(track);
  });

  test('resume in place does not republish metadata', () => {
    const store = createAudioStore(() => makeMockAudio());
    const track = makeTrack();
    store.getState().toggle(track);
    store.getState().pause();

    store.getState().toggle(track);

    expect(setNowPlaying).toHaveBeenCalledOnce();
  });

  test('stop clears now-playing metadata', () => {
    const store = createAudioStore(() => makeMockAudio());
    store.getState().toggle(makeTrack());

    store.getState().stop();

    expect(clearNowPlaying).toHaveBeenCalledOnce();
  });

  test('play event reports playing to the OS', () => {
    const audio = makeMockAudio();
    const store = createAudioStore(() => audio);
    store.getState().toggle(makeTrack());

    audio._trigger('play');

    expect(setPlaybackState).toHaveBeenCalledWith('playing');
  });

  test('pause event reports paused to the OS', () => {
    const audio = makeMockAudio();
    const store = createAudioStore(() => audio);
    store.getState().toggle(makeTrack());

    audio._trigger('pause');

    expect(setPlaybackState).toHaveBeenCalledWith('paused');
  });

  test('ended event reports none to the OS', () => {
    const audio = makeMockAudio();
    const store = createAudioStore(() => audio);
    store.getState().toggle(makeTrack());

    audio._trigger('ended');

    expect(setPlaybackState).toHaveBeenCalledWith('none');
  });

  test('registers OS transport handlers when the audio element is created', () => {
    const store = createAudioStore(() => makeMockAudio());

    store.getState().toggle(makeTrack());

    expect(setActionHandlers).toHaveBeenCalledOnce();
  });

  test('OS play handler resumes the current track in place', () => {
    const audio = makeMockAudio();
    const store = createAudioStore(() => audio);
    const track = makeTrack();
    store.getState().toggle(track);
    store.getState().pause();
    const { play } = vi.mocked(setActionHandlers).mock.calls[0][0];

    play();

    expect(store.getState().isPlaying).toBe(true);
    expect(audio._srcWrites).toBe(1);
  });

  test('OS pause handler pauses but keeps the current track', () => {
    const audio = makeMockAudio();
    const store = createAudioStore(() => audio);
    const track = makeTrack();
    store.getState().toggle(track);
    const { pause } = vi.mocked(setActionHandlers).mock.calls[0][0];

    pause();

    expect(audio.pause).toHaveBeenCalledOnce();
    expect(store.getState().isPlaying).toBe(false);
    expect(store.getState().currentTrack).toBe(track);
  });
});
