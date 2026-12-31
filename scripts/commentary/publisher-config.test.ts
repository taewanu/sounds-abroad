import { afterEach, expect, test, vi } from 'vitest';

import { assertPublisherConfiguration } from './publisher-config';

const settings = {
  CHARTS_BLOB_URL: 'https://example.invalid/charts.json',
  R2_ACCOUNT_ID: 'account',
  R2_ACCESS_KEY_ID: 'access',
  R2_SECRET_ACCESS_KEY: 'secret',
  R2_PUBLIC_BASE_URL: 'https://example.invalid',
};

afterEach(() => vi.unstubAllEnvs());

test('a configuration check accepts complete local publisher settings without contacting storage', () => {
  for (const [name, value] of Object.entries(settings)) vi.stubEnv(name, value);
  expect(assertPublisherConfiguration).not.toThrow();
});

test.each(Object.keys(settings))('the publisher configuration requires %s', (missing) => {
  for (const [name, value] of Object.entries(settings))
    vi.stubEnv(name, name === missing ? '' : value);
  expect(assertPublisherConfiguration).toThrow(missing);
});
