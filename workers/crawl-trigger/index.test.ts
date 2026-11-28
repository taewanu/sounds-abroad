import { expect, test } from 'vitest';

test('the Worker entry exports only its handler, because workerd refuses any other named export', async () => {
  const entry = await import('./index');

  expect(Object.keys(entry)).toEqual(['default']);
});
