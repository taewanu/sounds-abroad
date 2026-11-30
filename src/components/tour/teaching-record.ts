// What to teach and when, for every teaching cue: the linear tour, the step
// chevrons and the commentary pulse. Pure: callers read the persisted records,
// ask what is owed, and fold what the user performed back in.
//
// The schedule all cues share: the tour runs first, and a contextual cue waits
// only for this visit's tour run to end, never for the tour to stop being owed
// across visits, so no cue arrives visits later with nothing to explain it.

import type { TeachBeat } from './tour-step';
import { TEACH_ORDER } from './tour-step';

export interface TourRecord {
  learned: TeachBeat[];
  shows: number;
  dismissed: boolean;
}

export const emptyRecord: TourRecord = {
  learned: [],
  shows: 0,
  dismissed: false,
};

// A dismissal is permanent and the tour appears at most twice, so a user who
// keeps ignoring gestures still isn't nagged past the cap.
const MAX_SHOWS = 2;

// Whether to run the tour this launch, and which beats: the teachable order
// minus what's already learned. An empty beat list means nothing left to teach.
export function decideShow(record: TourRecord): {
  show: boolean;
  beats: TeachBeat[];
} {
  if (record.dismissed || record.shows >= MAX_SHOWS) {
    return { show: false, beats: [] };
  }
  const beats = TEACH_ORDER.filter((beat) => !record.learned.includes(beat));
  return { show: beats.length > 0, beats };
}

// Count this appearance. Persisted at show time, not at the end, so the cap
// holds even if the user closes the app mid-tour.
export function recordShown(record: TourRecord): TourRecord {
  return { ...record, shows: record.shows + 1 };
}

// Fold performed gestures back in: union them into learned, and latch dismissed
// if the user closed the tour with the X. Leaves shows untouched (recordShown
// owns that).
export function recordLearned(
  record: TourRecord,
  outcome: { learned: TeachBeat[]; dismissedByX: boolean },
): TourRecord {
  return {
    ...record,
    learned: [...new Set([...record.learned, ...outcome.learned])],
    dismissed: record.dismissed || outcome.dismissedByX,
  };
}

// The step chevrons teach the one-thumb version of a drag, so they wait until
// the user has dragged, and retire for good once they have stepped.
export function stepCueOwed(input: {
  tourDone: boolean;
  dragged: boolean;
  stepUsed: boolean;
}): boolean {
  return input.tourDone && input.dragged && !input.stepUsed;
}

// Whether the record shows the user has dragged, the lesson the step cue waits on.
export function hasDragged(record: TourRecord): boolean {
  return record.learned.includes('drag');
}

// The commentary pulse fires once, as soon as this visit's tour is out of the way.
export function commentaryCueOwed(input: { tourDone: boolean; seen: boolean }): boolean {
  return input.tourDone && !input.seen;
}
