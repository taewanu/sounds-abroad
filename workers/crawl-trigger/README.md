# Crawl trigger

A Cloudflare Worker that starts the chart crawl at each slot in `wrangler.jsonc` by dispatching `.github/workflows/cron-crawl.yml` on `main`. It skips a slot when a crawl run was already started or queued in the last few hours, so a slot never crawls twice. [ADR-0029](../../docs/adr/0029-external-dispatch-for-the-crawl.md) records why.

## Setup

The owner manages the deployment and credentials.

1. **Create the token.** On GitHub, create a fine-grained personal access token with resource owner `taewanu`, repository access limited to `sounds-abroad`, and the repository permission **Actions: Read and write**. Record its expiry date. Before expiry, renew the token on GitHub and repeat step 4 with the new value. The Worker reads its own stored copy of `GITHUB_TOKEN`.
2. **Check the trigger.** Confirm that `cron-crawl.yml` on `main` uses only `workflow_dispatch`. A second schedule on GitHub could start a duplicate crawl. If the Worker is offline, check for an active run in Actions before starting a manual crawl with `gh workflow run cron-crawl.yml --ref main`.
3. **Deploy.** From an up-to-date `main`, run `pnpm crawl-trigger login` once, then `pnpm crawl-trigger deploy`.
4. **Set the secret.** Run `pnpm crawl-trigger secret put GITHUB_TOKEN` and paste the token. A slot that fires before this step fails without crawling.
5. **Confirm the first run.** After the next slot (04:17, 11:17, 16:17 or 22:17 UTC), the Actions tab shows a `workflow_dispatch` run of Cron Crawl. If none appears, the Worker's logs and Cron Events in the Cloudflare dashboard show the error.
6. **Check the alert route.** After a publication, check the Actions log for a successful Sentry check-in. Confirm that the `charts-crawl` monitor received it and expects another within 15 hours. Verify notification delivery separately under [#263](https://github.com/taewanu/sounds-abroad/issues/263).

To change the slots, edit `triggers.crons` and run `pnpm crawl-trigger deploy` again.
