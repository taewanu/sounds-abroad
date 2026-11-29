import { expect, test } from 'vitest';

test('the Worker entry exports only its handler, because workerd reads every named export as an entrypoint', async () => {
  const entry = await import('./index');

  expect(Object.keys(entry)).toEqual(['default']);
});
