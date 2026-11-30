import { describe, expect, test } from 'vitest';

import { currentBeat, initialTourState, learnedSoFar, TEACH_ORDER, tourReducer } from './tour-step';

describe('initialTourState', () => {
  test('runs every teachable beat by default, opening on the first', () => {
    const state = initialTourState();

    expect(currentBeat(state)).toBe(TEACH_ORDER[0]);
    expect(learnedSoFar(state)).toEqual([]);
  });

  test('runs only the given subset, opening on its first beat', () => {
    const state = initialTourState(['pull-sheet', 'tap-track']);

    expect(currentBeat(state)).toBe('pull-sheet');
  });

  test('an empty subset is already done', () => {
    expect(currentBeat(initialTourState([]))).toBe('done');
  });
});

describe('tourReducer beat progression', () => {
  test("performing a beat's gesture advances to the next beat and records it learned", () => {
    const next = tourReducer(initialTourState(['drag', 'list']), { type: 'DRAGGED' });

    expect(currentBeat(next)).toBe('list');
    expect(learnedSoFar(next)).toEqual(['drag']);
  });

  test('a beat completes only on its own event; a stray event is ignored', () => {
    const state = initialTourState(['drag', 'list']);

    expect(tourReducer(state, { type: 'LIST_OPENED' })).toEqual(state);
  });

  test('walks the full sequence to done, learning each beat performed', () => {
    let state = initialTourState();
    state = tourReducer(state, { type: 'DRAGGED' });
    state = tourReducer(state, { type: 'LIST_OPENED' });
    state = tourReducer(state, { type: 'SHEET_OPENED' });
    state = tourReducer(state, { type: 'TRACK_PREVIEWED' });

    expect(currentBeat(state)).toBe('done');
    expect(learnedSoFar(state)).toEqual(TEACH_ORDER);
  });

  test('a subset advances through only its beats', () => {
    const next = tourReducer(initialTourState(['pull-sheet']), {
      type: 'SHEET_OPENED',
    });

    expect(currentBeat(next)).toBe('done');
    expect(learnedSoFar(next)).toEqual(['pull-sheet']);
  });
});

describe('tourReducer exit', () => {
  test('Skip dismisses from any beat and learns only what was performed first', () => {
    const performed = tourReducer(initialTourState(['drag', 'list']), { type: 'DRAGGED' });
    const dismissed = tourReducer(performed, { type: 'SKIP' });

    expect(currentBeat(dismissed)).toBe('done');
    expect(dismissed.dismissed).toBe(true);
    expect(learnedSoFar(dismissed)).toEqual(['drag']);
  });

  test('done is terminal', () => {
    const done = initialTourState([]);

    expect(tourReducer(done, { type: 'DRAGGED' })).toEqual(done);
  });
});
