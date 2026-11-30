import { createMirroredStorage, type MirroredStorage } from '@/lib/mirrored-storage';

import { emptyRecord, recordLearned, type TourRecord } from './teaching-record';
import { TEACH_ORDER, type TeachBeat } from './tour-step';

// Persists the tour record across sessions. :v3 because the beats were renamed
// for the inputs they teach; :v2 learned entries name lessons that no longer
// exist. Private-mode resilience (the in-memory mirror) comes from the shared
// createMirroredStorage, the same one the seen-flags use.
const KEY = 'sounds-abroad:tour:v3';

// Teaching records no running code reads any more.
const ABANDONED_KEYS = ['sounds-abroad:tour:v2', 'sounds-abroad:edge-tap-hint:v2'];

const store = createMirroredStorage();
const listeners = new Set<() => void>();

const TEACHABLE = new Set<string>(TEACH_ORDER);

// Reads tolerantly: any malformed or partial value degrades to the empty record
// (the tour re-teaches) rather than throwing. Unknown `learned` entries are
// dropped so a stale or hand-edited key can't inject beats the machine can't run.
function parseRecord(raw: string): TourRecord {
  const parsed: unknown = JSON.parse(raw);
  if (typeof parsed !== 'object' || parsed === null) return emptyRecord;
  const value = parsed as Record<string, unknown>;
  const learned = Array.isArray(value.learned)
    ? value.learned.filter(
        (beat): beat is TeachBeat => typeof beat === 'string' && TEACHABLE.has(beat),
      )
    : [];
  return {
    learned,
    shows: typeof value.shows === 'number' ? value.shows : 0,
    dismissed: value.dismissed === true,
  };
}

export function readRecord(storage: MirroredStorage = store): TourRecord {
  try {
    const raw = storage.getItem(KEY);
    return raw ? parseRecord(raw) : emptyRecord;
  } catch {
    return emptyRecord;
  }
}

export function writeRecord(record: TourRecord, storage: MirroredStorage = store): void {
  try {
    storage.setItem(KEY, JSON.stringify(record));
  } catch {
    // An injected storage may throw; the default's mirror already recorded it.
  }
  for (const listener of listeners) listener();
}

// Record a gesture performed outside the tour, so a cue waiting on it notices
// even after the tour is dismissed or capped.
export function markLearned(beat: TeachBeat, storage: MirroredStorage = store): void {
  const record = readRecord(storage);
  if (record.learned.includes(beat)) return;
  writeRecord(recordLearned(record, { learned: [beat], dismissedByX: false }), storage);
}

// Same-session subscription, so a cue notices a lesson learned mid-session (a
// localStorage write fires no storage event in the writing tab).
export function subscribeRecord(onChange: () => void): () => void {
  listeners.add(onChange);
  return () => listeners.delete(onChange);
}

export function removeAbandonedKeys(storage?: Pick<Storage, 'removeItem'>): void {
  try {
    // Inside the try: merely touching localStorage can throw.
    const target = storage ?? localStorage;
    for (const key of ABANDONED_KEYS) target.removeItem(key);
  } catch {
    // Storage can be unreachable (private mode); nothing to clean there.
  }
}
