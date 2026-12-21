import type * as Sentry from '@sentry/node';

type CrawlTransport = ReturnType<typeof Sentry.makeNodeTransport>;

export function observeCheckIns(transport: CrawlTransport): CrawlTransport {
  return {
    ...transport,
    async send(envelope) {
      if (!envelope[1].some(([header]) => header.type === 'check_in')) {
        return transport.send(envelope);
      }
      try {
        const response = await transport.send(envelope);
        const status = response.statusCode;
        if (status && status >= 200 && status < 300) {
          console.log(`[crawl] Sentry accepted crawl check-in (HTTP ${status})`);
        } else {
          console.warn(
            `::warning::Sentry check-in failed (${status ? 'HTTP ' + status : 'no response'})`,
          );
        }
        return response;
      } catch (error) {
        console.warn('::warning::Sentry check-in failed during transport');
        throw error;
      }
    },
  };
}
