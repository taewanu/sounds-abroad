import { describe, expect, test } from 'vitest';

import {
  commentaryCueOwed,
  decideShow,
  emptyRecord,
  hasDragged,
  recordLearned,
  recordShown,
  stepCueOwed,
  type TourRecord,
} from './teaching-record';
import { TEACH_ORDER } from './tour-step';

describe('decideShow', () => {
  test('a first-run (empty) record shows every teachable beat in order', () => {
    expect(decideShow(emptyRecord)).toEqual({ show: true, beats: TEACH_ORDER });
  });

  test('shows only the beats the user has not yet learned', () => {
    const record: TourRecord = {
      learned: ['drag', 'list', 'tap-track'],
      shows: 1,
      dismissed: false,
    };

    expect(decideShow(record)).toEqual({ show: true, beats: ['pull-sheet'] });
  });

  test('a fully-learned user is shown nothing', () => {
    const record: TourRecord = { learned: [...TEACH_ORDER], shows: 1, dismissed: false };

    expect(decideShow(record)).toEqual({ show: false, beats: [] });
  });

  test('a dismissed record never shows again, even with un-learned beats', () => {
    const record: TourRecord = { learned: ['drag'], shows: 1, dismissed: true };

    expect(decideShow(record)).toEqual({ show: false, beats: [] });
  });

  test('the tour is capped at two appearances', () => {
    const record: TourRecord = { learned: ['drag'], shows: 2, dismissed: false };

    expect(decideShow(record)).toEqual({ show: false, beats: [] });
  });
});

describe('recordShown', () => {
  test('counts an appearance so the cap can be reached, without touching learned or dismissed', () => {
    expect(recordShown(emptyRecord)).toEqual({ learned: [], shows: 1, dismissed: false });
  });

  test('increments from a prior count', () => {
    const record: TourRecord = { learned: ['drag'], shows: 1, dismissed: false };

    expect(recordShown(record).shows).toBe(2);
  });
});

describe('recordLearned', () => {
  test("unions the run's performed gestures into learned without duplicating", () => {
    const record: TourRecord = { learned: ['drag'], shows: 1, dismissed: false };

    const next = recordLearned(record, { learned: ['drag', 'list'], dismissedByX: false });

    expect(next.learned).toEqual(['drag', 'list']);
  });

  test('latches dismissed on an X dismissal', () => {
    const next = recordLearned(emptyRecord, { learned: [], dismissedByX: true });

    expect(next.dismissed).toBe(true);
  });

  test('keeps dismissed once latched, even on a later non-X outcome', () => {
    const record: TourRecord = { learned: [], shows: 1, dismissed: true };

    const next = recordLearned(record, { learned: ['drag'], dismissedByX: false });

    expect(next.dismissed).toBe(true);
  });

  test("does not change the shows count (that is recordShown's job)", () => {
    const next = recordLearned(emptyRecord, { learned: ['drag'], dismissedByX: false });

    expect(next.shows).toBe(0);
  });
});

describe('stepCueOwed', () => {
  test('is owed once the tour is done for the visit and the user has dragged', () => {
    expect(stepCueOwed({ tourDone: true, dragged: true, stepUsed: false })).toBe(true);
  });

  test('waits while this visit still has a tour run on screen or pending', () => {
    expect(stepCueOwed({ tourDone: false, dragged: true, stepUsed: false })).toBe(false);
  });

  test('waits until the user has dragged, even after the tour is gone', () => {
    expect(stepCueOwed({ tourDone: true, dragged: false, stepUsed: false })).toBe(false);
  });

  test('retires for good once the user has stepped', () => {
    expect(stepCueOwed({ tourDone: true, dragged: true, stepUsed: true })).toBe(false);
  });
});

describe('hasDragged', () => {
  test('reads the drag lesson from the record', () => {
    expect(hasDragged(emptyRecord)).toBe(false);
    expect(hasDragged({ learned: ['drag'], shows: 0, dismissed: false })).toBe(true);
  });

  test('a dismissed tour still counts a drag learned', () => {
    expect(hasDragged({ learned: ['drag'], shows: 1, dismissed: true })).toBe(true);
  });
});

describe('commentaryCueOwed', () => {
  test('is owed as soon as this visit has no tour run left', () => {
    expect(commentaryCueOwed({ tourDone: true, seen: false })).toBe(true);
  });

  test("waits for this visit's tour run to end", () => {
    expect(commentaryCueOwed({ tourDone: false, seen: false })).toBe(false);
  });

  test('never repeats once seen', () => {
    expect(commentaryCueOwed({ tourDone: true, seen: true })).toBe(false);
  });
});
