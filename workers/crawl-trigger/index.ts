const WORKFLOW_API =
  'https://api.github.com/repos/taewanu/sounds-abroad/actions/workflows/cron-crawl.yml';

// Shorter than the tightest gap between slots, so any run it finds belongs to the current slot.
export const DUPLICATE_WINDOW_HOURS = 4;

interface Env {
  GITHUB_TOKEN: string;
}

export async function dispatchCrawl(
  token: string,
  scheduledTime: number,
): Promise<'dispatched' | 'skipped'> {
  const headers = {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${token}`,
    'User-Agent': 'sounds-abroad-crawl-trigger',
    'X-GitHub-Api-Version': '2026-03-10',
  };
  const since = new Date(scheduledTime - DUPLICATE_WINDOW_HOURS * 3_600_000)
    .toISOString()
    .replace(/\.\d{3}Z$/, '+00:00');
  const query = new URLSearchParams({ per_page: '1', created: `>=${since}` });

  const recent = await fetch(`${WORKFLOW_API}/runs?${query}`, { headers });
  if (!recent.ok) {
    throw new Error(`Listing crawl runs failed: ${recent.status} ${await recent.text()}`);
  }
  const { total_count } = (await recent.json()) as { total_count: number };
  if (total_count > 0) {
    console.warn(`Skipped: a crawl run was created at or after ${since}.`);
    return 'skipped';
  }

  const dispatch = await fetch(`${WORKFLOW_API}/dispatches`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ ref: 'main' }),
  });
  if (!dispatch.ok) {
    throw new Error(`Dispatching the crawl failed: ${dispatch.status} ${await dispatch.text()}`);
  }
  return 'dispatched';
}

const worker = {
  async scheduled(controller: { scheduledTime: number }, env: Env): Promise<void> {
    await dispatchCrawl(env.GITHUB_TOKEN, controller.scheduledTime);
  },
};

export default worker;
