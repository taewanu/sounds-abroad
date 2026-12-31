import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { assertPublisherConfiguration } from './publisher-config';

const settings = {
  CHARTS_BLOB_URL: 'https://example.invalid/charts.json',
  R2_ACCOUNT_ID: 'account',
  R2_ACCESS_KEY_ID: 'access',
  R2_SECRET_ACCESS_KEY: 'secret',
  R2_PUBLIC_BASE_URL: 'https://example.invalid',
};

beforeEach(() => vi.stubEnv('CHARTS_READ_KEY', ''));
afterEach(() => vi.unstubAllEnvs());

test('a configuration check accepts complete local publisher settings without contacting storage', () => {
  for (const [name, value] of Object.entries(settings)) vi.stubEnv(name, value);
  vi.stubEnv('CHARTS_PREV_BLOB_URL', '');
  expect(assertPublisherConfiguration).not.toThrow();
});

test.each(Object.keys(settings))('the publisher configuration requires %s', (missing) => {
  for (const [name, value] of Object.entries(settings))
    vi.stubEnv(name, name === missing ? '' : value);
  vi.stubEnv('CHARTS_PREV_BLOB_URL', '');
  expect(assertPublisherConfiguration).toThrow(missing);
});

test.each([
  'charts.example.invalid/chart.json',
  '/chart.json',
  'https://',
  'ftp://example.invalid/chart.json',
  'https://user:pass@example.invalid/chart.json',
])('malformed or unsupported current and previous chart URLs fail configuration', (value) => {
  for (const [name, setting] of Object.entries(settings)) vi.stubEnv(name, setting);
  vi.stubEnv('CHARTS_PREV_BLOB_URL', value);
  expect(assertPublisherConfiguration).toThrow('CHARTS_PREV_BLOB_URL');
  vi.stubEnv('CHARTS_PREV_BLOB_URL', '');
  vi.stubEnv('CHARTS_BLOB_URL', value);
  expect(assertPublisherConfiguration).toThrow('CHARTS_BLOB_URL');
});

test('HTTP and HTTPS chart endpoints are supported including an optional previous snapshot', () => {
  for (const [name, setting] of Object.entries(settings)) vi.stubEnv(name, setting);
  vi.stubEnv('CHARTS_BLOB_URL', 'http://127.0.0.1:8000/current.json');
  vi.stubEnv('CHARTS_PREV_BLOB_URL', 'https://example.invalid/previous.json');
  expect(assertPublisherConfiguration).not.toThrow();
});

test('a configured read key requires HTTPS for every chart endpoint', () => {
  for (const [name, setting] of Object.entries(settings)) vi.stubEnv(name, setting);
  vi.stubEnv('CHARTS_READ_KEY', 'synthetic');
  vi.stubEnv('CHARTS_PREV_BLOB_URL', 'http://example.invalid/previous.json');
  expect(assertPublisherConfiguration).toThrow('CHARTS_PREV_BLOB_URL must use HTTPS');
  vi.stubEnv('CHARTS_PREV_BLOB_URL', 'https://example.invalid/previous.json');
  vi.stubEnv('CHARTS_BLOB_URL', 'http://example.invalid/current.json');
  expect(assertPublisherConfiguration).toThrow('CHARTS_BLOB_URL must use HTTPS');
  vi.stubEnv('CHARTS_BLOB_URL', 'https://example.invalid/current.json');
  expect(assertPublisherConfiguration).not.toThrow();
});
