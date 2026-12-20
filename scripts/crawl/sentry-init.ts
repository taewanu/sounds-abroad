import * as Sentry from '@sentry/node';

import { dataCollection, v10Behavior } from '../../src/lib/sentry-options';
import { observeCheckIns } from './check-in-transport';

const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN;
if (!dsn) {
  throw new Error('NEXT_PUBLIC_SENTRY_DSN missing: set it as a GitHub Secret.');
}

// Reject malformed input before the SDK can print the raw value.
const target = URL.parse(dsn);
const valid =
  target &&
  /^https?:$/.test(target.protocol) &&
  /^\w+$/.test(target.username) &&
  !target.password &&
  /\/\d+$/.test(target.pathname);

Sentry.init({
  dsn: valid ? dsn : '',
  environment: 'production-cron',
  release: process.env.GITHUB_SHA?.slice(0, 7),
  tracesSampleRate: 0,
  transport: (options) => observeCheckIns(Sentry.makeNodeTransport(options)),
  dataCollection,
  ...v10Behavior,
});
if (!Sentry.isEnabled())
  console.warn('::warning::Crawl monitoring is disabled. Check NEXT_PUBLIC_SENTRY_DSN.');
