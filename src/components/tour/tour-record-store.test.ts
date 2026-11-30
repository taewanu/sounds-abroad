import { afterEach, describe, expect, test, vi } from 'vitest';

import { emptyRecord, type TourRecord } from './teaching-record';
import {
  markLearned,
  readRecord,
  removeAbandonedKeys,
  subscribeRecord,
  writeRecord,
} from './tour-record-store';

const KEY = 'sounds-abroad:tour:v3';

function fakeStorage(seed: Record<string, string> = {}) {
  const map = new Map(Object.entries(seed));
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
  };
}

describe('readRecord', () => {
  test('is the empty record when nothing is stored (a fresh v3 key)', () => {
    expect(readRecord(fakeStorage())).toEqual(emptyRecord);
  });

  test('round-trips a written record', () => {
    const record: TourRecord = {
      learned: ['drag', 'pull-sheet'],
      shows: 1,
      dismissed: false,
    };
    const storage = fakeStorage();

    writeRecord(record, storage);

    expect(readRecord(storage)).toEqual(record);
  });

  test('falls back to the empty record on corrupt JSON rather than throwing', () => {
    expect(readRecord(fakeStorage({ [KEY]: '{not json' }))).toEqual(emptyRecord);
  });

  test('ignores an unrecognised learned entry rather than counting it as learned', () => {
    // A beat identifier this version does not teach, such as one a renamed
    // beat used to carry.
    const stored = JSON.stringify({
      learned: ['drag', 'gesture', 'bogus'],
      shows: 1,
      dismissed: false,
    });

    expect(readRecord(fakeStorage({ [KEY]: stored })).learned).toEqual(['drag']);
  });

  test('returns the empty record instead of throwing when reading throws', () => {
    const hostile = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: vi.fn(),
    };

    expect(readRecord(hostile)).toEqual(emptyRecord);
  });
});

describe('writeRecord', () => {
  test('swallows a failing write rather than throwing', () => {
    const hostile = {
      getItem: () => null,
      setItem: () => {
        throw new Error('quota');
      },
    };

    expect(() => writeRecord(emptyRecord, hostile)).not.toThrow();
  });
});

describe('subscribeRecord', () => {
  test('notifies a subscriber when the record is written', () => {
    const onChange = vi.fn();
    const unsubscribe = subscribeRecord(onChange);

    writeRecord(emptyRecord, fakeStorage());

    expect(onChange).toHaveBeenCalledTimes(1);
    unsubscribe();
  });

  test('stops notifying after unsubscribe', () => {
    const onChange = vi.fn();

    subscribeRecord(onChange)();
    writeRecord(emptyRecord, fakeStorage());

    expect(onChange).not.toHaveBeenCalled();
  });
});

describe('falls back to the in-memory mirror when localStorage throws', () => {
  test('round-trips through the mirror when access throws (private mode)', () => {
    const getSpy = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    const setSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    try {
      const record: TourRecord = {
        learned: ['tap-track'],
        shows: 2,
        dismissed: true,
      };
      expect(readRecord()).toEqual(emptyRecord);

      writeRecord(record);

      expect(readRecord()).toEqual(record);
    } finally {
      getSpy.mockRestore();
      setSpy.mockRestore();
    }
  });
});

describe('through the real localStorage', () => {
  afterEach(() => {
    localStorage.clear();
  });

  test('persists under the v3 key', () => {
    const record: TourRecord = {
      learned: ['drag'],
      shows: 1,
      dismissed: false,
    };

    writeRecord(record);

    expect(localStorage.getItem(KEY)).toBe(JSON.stringify(record));
  });
});

describe('markLearned', () => {
  test('adds a lesson performed outside the tour, keeping the rest of the record', () => {
    const storage = fakeStorage();
    writeRecord({ learned: ['list'], shows: 1, dismissed: true }, storage);

    markLearned('drag', storage);

    expect(readRecord(storage)).toEqual({ learned: ['list', 'drag'], shows: 1, dismissed: true });
  });

  test('writes nothing for a lesson already learned', () => {
    const storage = fakeStorage();
    writeRecord({ learned: ['drag'], shows: 1, dismissed: false }, storage);
    const onChange = vi.fn();
    const unsubscribe = subscribeRecord(onChange);

    markLearned('drag', storage);

    expect(onChange).not.toHaveBeenCalled();
    unsubscribe();
  });
});

describe('removeAbandonedKeys', () => {
  afterEach(() => {
    localStorage.clear();
  });

  test('removes the retired teaching keys and leaves the live ones', () => {
    localStorage.setItem('sounds-abroad:tour:v2', '{}');
    localStorage.setItem('sounds-abroad:edge-tap-hint:v2', '{}');
    localStorage.setItem(KEY, '{}');
    localStorage.setItem('sounds-abroad:edge-tap-hint:v3', '{}');

    removeAbandonedKeys();

    expect(localStorage.getItem('sounds-abroad:tour:v2')).toBeNull();
    expect(localStorage.getItem('sounds-abroad:edge-tap-hint:v2')).toBeNull();
    expect(localStorage.getItem(KEY)).toBe('{}');
    expect(localStorage.getItem('sounds-abroad:edge-tap-hint:v3')).toBe('{}');
  });

  test('swallows storage that throws', () => {
    const hostile = {
      removeItem: () => {
        throw new Error('blocked');
      },
    };

    expect(() => removeAbandonedKeys(hostile)).not.toThrow();
  });
});
