import { expect, test } from 'vitest';

import { DATA_CACHE_ENTRY_OVERHEAD, dataCacheEntrySize } from './data-cache-entry';

test('sizes a body by its base64 length plus the entry overhead', () => {
  // Multi-byte characters, so a count of characters and a count of bytes differ.
  const body = 'é'.repeat(1000);

  const size = dataCacheEntrySize(body);

  expect(size).toBe(Buffer.from(body).toString('base64').length + DATA_CACHE_ENTRY_OVERHEAD);
});
