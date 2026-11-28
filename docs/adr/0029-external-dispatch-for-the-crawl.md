# ADR-0029: A Cloudflare Worker starts the crawl, and Sentry alerts on staleness

**Status:** Accepted (2026-11-28). Amends [ADR-0002](0002-public-repo-for-actions-budget.md), whose consequences answer GitHub's scheduling delay with a wide check-in margin. The crawl stays on GitHub Actions at the same four UTC slots, as the owner decided on 2026-11-28; only what starts each run and what pages changes.

## Context

GitHub's own `schedule` event stopped starting half the crawl's slots. `cron-crawl.yml` scheduled `17 4,11,16,22 * * *`, and every run came from that event. Read from the Actions run list on 2026-11-28:

- **Since about 2026-11-19, two of four slots never start.** The 21 runs from 2026-11-19 to 2026-11-28 started only between 12:30 and 14:48 UTC or between 21:37 and 02:52 UTC, about two a day. Nothing started near 04:17 or 16:17.
- **Runs that start succeed.** Of the last 200 runs, from 2026-09-24, 199 succeeded, 1 failed and 0 were cancelled, so the `concurrency` group is not dropping them.
- **A run takes 58 to 101 minutes**, median 77, over those 199 successes, against `timeout-minutes: 120`.

The Sentry cron monitor expected a check-in within 150 minutes of each crontab slot, so every slot GitHub skipped or started late opened a "Cron failure: charts-crawl" event, about two a day. A real outage would have looked like the usual noise.

## Decision

**A Cloudflare Workers Cron Trigger dispatches the crawl at each of the four slots, and the Sentry monitor alerts only when no crawl has succeeded for 15 hours.**

### The trigger

- **The Worker (`workers/crawl-trigger`) runs on `17 4,11,16,22 * * *` UTC** and calls GitHub's `POST /repos/{owner}/{repo}/actions/workflows/{workflow_id}/dispatches` for `cron-crawl.yml` on `main`. The workflow keeps `workflow_dispatch` as its only trigger.
- **The Worker skips a slot when any crawl run was created in the 4 hours before it.** Four hours is shorter than the tightest gap between slots, 5 hours, so a run it finds belongs to the current slot: a second Cloudflare invocation, or a run the owner started by hand. Each run writes billed objects, so the skip is logged rather than dispatched.
- **The token is a fine-grained personal access token** limited to this repository, with the Actions permission at read and write: write for the dispatch, read for the duplicate check. It lives only as the Worker's secret.

### The cutover

**The same change removes `schedule:` from the workflow, and the owner deploys the Worker only after it reaches `main`.** At no point do both triggers exist, so no slot can crawl twice during the switch. The cost is any slot that passes between the merge and the deploy, which goes uncrawled. The staleness alert below does not cover that gap: the monitor keeps its old crontab schedule until a run of the new code checks in, so it opens a "Cron failure" issue at each skipped slot. Running `gh workflow run cron-crawl.yml --ref main` crawls by hand in the meantime, and that run's heartbeat switches the monitor to the 15-hour interval.

### The alert

- **The crawl sends one `ok` heartbeat check-in after a run that publishes the charts**, and no check-in at the start or on failure. The monitor's schedule is an interval of 15 hours. Sentry computes an interval monitor's next expected check-in from its last check-in (`get_next_schedule` in `src/sentry/monitors/schedule.py` of getsentry/sentry, read 2026-11-28), so the monitor pages once no crawl has succeeded for 15 hours.
- **15 hours lets any one missed run pass and pages on two in a row.** The widest span across two consecutive slot gaps is 13 hours, from 22:17 to 11:17. Add a run of up to its 120-minute timeout and the longest gap between two successes with one run missing is 15 hours. Two missed runs in a row span three slot gaps, at least 17 hours; less the 43-minute spread between the fastest and slowest measured runs, that leaves at least 16.3 hours, past the threshold. When the alert fires, the newest published charts are 15 hours old.
- **A failed run reports its error as an ordinary Sentry event, not as a monitor failure.** The crawl captures the exception before the run exits, so the cause arrives with the first failure rather than 15 hours later. A playlist contract break (`PlaylistContractError`) is thrown only after the charts are published, so that run also sends the heartbeat: its charts are fresh, and the staleness alert must not page for it.
- **The check-in margin is set to 1 minute explicitly.** Sentry's monitor upsert keeps any field the check-in omits, and the old crontab monitor stored 150 minutes, which would otherwise stretch the threshold to 17.5 hours.

### Alternatives rejected

- **Keep `schedule:` until the Worker's first runs are confirmed, then remove it.** While both exist, GitHub's late run starts hours after the Worker's dispatch, so no check made at dispatch time can see it, and the slot crawls twice.
- **Have the workflow skip itself when a recent run exists.** It would need `actions: read` on `GITHUB_TOKEN`, widening the workflow's empty `permissions`.
- **A crontab monitor that opens an issue only after two failed check-ins.** It still counts slots, so the alert would mean "two slots missed" rather than "the charts are this old", and its margin stays tied to how late a dispatch lands.

## Consequences

- **The billed meters return to four runs a day.** Each run writes the chart objects and revalidates the chart cache tag, so those meters roughly double against the two runs a day since 2026-11-19, back to what ADR-0002 priced.
- **The Worker uses 1 of the free plan's 5 Cron Triggers per account** and makes two GitHub API calls a slot; waiting on the network does not count toward its 10 ms CPU limit (Cloudflare Workers limits page, read 2026-11-28).
- **The token expires.** Once it does, every dispatch fails, and the alert pages 15 hours after the last success. Its expiry date is the owner's to track.
- **Wrangler runs through `pnpm dlx` at an exact version, not as a devDependency.** The workerd binary wrangler depends on unpacks to about 156 MB on linux-x64 (`@cloudflare/workerd-linux-64` 1.20261123.1 on the npm registry, read 2026-11-28), and a devDependency would add it to every CI and crawl install for a tool only the owner runs. A regex custom manager in `.github/renovate.json5` proposes bumps to the pin in the `crawl-trigger` script, held back by the same release-age rule as other npm updates; `compatibility_date` stays a manual bump.
- **Check it** in the Actions run list, where each crawl should show the `workflow_dispatch` event near a slot, and in the Worker's Cron Events in the Cloudflare dashboard.
