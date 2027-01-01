# Commentary refinement playbook

How to write and publish the per-track context blurbs ("commentary") shown on the chart card. Commentary is curated out of band, never by the crawl (see [ADR-0007](adr/0007-out-of-band-human-curated-commentary.md)). `pnpm commentary:draft` drafts blurbs, or a person writes them; either way the automated gate, not a reviewer, decides what publishes (ADR-0009). This is the runbook a pass follows.

## What commentary is

A short, grounded note about a charting track: what the song is about and why it is charting in that market. Structured, not a paragraph:

- `lead` (required): a one-line conclusion, the first thing a reader sees.
- `detail` (optional): a sentence or two of support, shown when the card expands.
- `tag` (required): a few words naming how the song gained or kept listeners, as the sources state it. Grounding checks it like the lead and detail, so a tag the sources do not state drops the card. A tag like "viral" belongs only on a `why-charting` blurb.
- `claim` (required): which kind of claim the blurb makes, `what-it-is` or `why-charting`. See "Classifying the claim" below.
- `sources` (required): the URLs the claims rest on.
- `generatedAt` (required): ISO timestamp of when the blurb was written.

It is never the song's lyrics. Commentary describes a song; it does not reproduce its words. Full-lyric display needs a publisher license we do not hold.

## Draft batch

`pnpm commentary:draft` drafts blurbs for the worklist, routes each through the gate, and merges the survivors into the live store. A survivor replaces only an expired or `what-it-is` card under its key, since the worklist skips every key with a bakeable card, and the run backs up the store first. It takes `--limit <n>` (default 5) and an optional `--grep <text>` to target tracks. The drafter writes only `why-charting` cards. When no source states how a track gained or kept listeners, it returns no card, and the run reports the track as "no stated cause", apart from a gate drop (ADR-0026). Drops and no-stated-cause results go to a ledger: a key that runs out of gate attempts leaves the worklist, and a no-stated-cause result records its time without spending an attempt, so the worklist holds the key for 14 days and then tries it again if the track still holds a top-10 rank.

### Preview one track on a Mac

Sign in to the [Codex CLI with ChatGPT](https://developers.openai.com/codex/auth/) and check `codex login status -c 'cli_auth_credentials_store="file"'`. Both subprocesses honor `CODEX_HOME` and default to the file store. For an existing keychain login, set `COMMENTARY_AUTH_STORE=keyring` and use `keyring` in the status command too. Use `auto` in both places if that is your configured store. Run `pnpm commentary:preview` to research one track from the public chart. This uses plan quota. It needs no object store credentials and makes no store writes. The preview skips cards already on the chart but cannot see the previous snapshot or private retry ledger, so it can pick the same track again.

For a [desktop scheduled task](https://learn.chatgpt.com/docs/automations?surface=app), select the local checkout with dependencies installed. Keep the Mac and app running. Use this prompt for a preview:

> Run `pnpm commentary:preview` once. Report the track, search count, sources, gate result and any errors. Do not publish, edit files, load credentials or retry.

### Publish a batch

Run `pnpm commentary:judge-eval` after a judge change and inspect any disagreements before publishing. With the chart and object store settings available locally, run `pnpm commentary:draft --limit 1` after the crawl finishes. This writes to the live store. The next crawl picks up new cards.

Check the search counts, judge calls, repair calls, failures and completed writes. A completed judgment that explicitly rejects the card can trigger one text-only repair and one fresh judgment against the same fetched evidence. This adds at most two Codex calls per rejected card, one for repair and one for judging. Each has a 60-second execution timeout plus a 10-second login check and, for non-file authentication, a 10-second feature check. Together they add up to 160 seconds of subprocess timeout allowances, excluding setup and cleanup. The repair may remove unsupported particulars or reduce specificity without adding facts, changing the recording or replacing the explanation. Any numeric token or capitalized word absent from the original also blocks the repair before rejudging, a conservative check against newly invented particulars that can also reject valid rewordings. The repair prompt asks the model to reuse words from the original at sentence starts and in tags. Its result runs through the unchanged schema, local checks and independently invoked grounding check. Uncertain answers, unavailable citations, source-authority failures and judge invocation errors do not trigger repair. A failed repair keeps the original rejection; a failed second judge defers the key without spending a gate attempt. A conditional write can fail after earlier writes succeeded. Refresh the worklist before retrying. Research failures and judge outages do not consume gate attempts. Only a completed search can start the no-cause wait.

### Schedule Most Played commentary with ChatGPT

Use a local ChatGPT task on a Mac signed in to Codex with ChatGPT. Manage the schedule and pause it in ChatGPT. Keep personal settings and credentials outside the repository. The chart crawl runs independently.

1. Use a clean, trusted main checkout with dependencies installed. Skip the run if the Mac is locked, has been idle for at least ten minutes, or activity cannot be verified. Skip missed slots and avoid overlapping publishers.
2. Check that the task already has the required chart and object store settings in its environment. Never print credentials or load a local settings file from the task. If configured, run `pnpm --silent commentary:run --limit 50` once. The limit counts research attempts. Existing active cards stay in place. Each accepted draft must pass the evidence gate before publication.
3. If settings are unavailable before research, use the public chart with `computeWorklist` and `draftBatch` to prepare up to 50 candidates. Exclude previously attempted keys using a private log where available. Public research lacks the private retry ledger and previous snapshot. Save validated candidates as a dated JSON file in the private archive when permitted, or return them privately. This fallback is part of the task instructions. The command itself stops on missing configuration.
4. Keep public drafts unpublished until a trusted operator can run `pnpm --silent commentary:todo --json` with current store settings. Immediately before any manual fill, keep only candidate keys present in that fresh worklist. It checks the private drop ledger for spent attempts and waiting periods. If the check fails, defer the fill. The fill command alone does not check that ledger.
5. Report the counts available for the path taken. Scheduled runs return counts for selected tracks, missing evidence, drops, failures and published cards. A saved draft counts as zero publications. On partial writes, inspect the report and refresh the worklist before retrying.
6. To identify published keys, compare authorized snapshots of `commentary.json` before and after an isolated run. Look for new or changed `publishId` values, match them to `publishes.json`, and reconcile the count with the report. If snapshots are missing or multiple writers overlap, report only the count. Check the next public chart snapshot separately for visibility.

### Optional LaunchAgent schedule

Use this alternative only after pausing the ChatGPT task and waiting for any active run to finish. It uses the Mac's calendar without the task's activity check.

Run `pnpm --silent commentary:run` from a trusted checkout to publish a batch with exported settings. The command defaults to five tracks, accepts `--limit` from 1 through 50, and uses the same queue, checks, backups and conditional writes as `commentary:draft`. Use `pnpm --silent commentary:run:local` to opt into existing `.env.local` settings. Both commands write live data. Exported settings take precedence over the file.

1. Install dependencies and check the local sign-in with the read-only preview. Use the same account and home directory for all publishing commands.
2. Provide `CHARTS_BLOB_URL`, `CHARTS_READ_KEY` for a protected store, `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` and `R2_PUBLIC_BASE_URL`. Add `CHARTS_PREV_BLOB_URL` for movement triggers. Keep credentials out of task prompts, arguments, logs and scheduler files. For the LaunchAgent, provide these settings and any custom `CODEX_HOME` or `COMMENTARY_AUTH_STORE` in `.env.local`. Terminal exports from the installation shell do not carry into the LaunchAgent. Check the destination and run one small batch with `commentary:run:local` using the same settings before installing a schedule. The activation command then checks the local settings in the same restricted environment used by the LaunchAgent, with no research or store writes. Chart URLs must be absolute HTTP(S) addresses, and a configured read key requires HTTPS.
3. On a trusted Mac, run `pnpm commentary:schedule` to print the proposed schedule, which defaults to 12:30 local time daily. The dry run prints an activation command. Run that command from the same checkout to check the local publisher configuration and then install the LaunchAgent under the current account. The installer only accepts the configuration check for the same checkout, restricted path and local settings revision. It runs `commentary:run:local` directly in the checkout, captures JSON reports in `~/Library/Logs/app.soundsabroad.commentary/runs.jsonl`, and has no automatic retry. Leave the Mac logged in and awake. A missed calendar event may run on wake, with missed events coalesced by launchd. Keep the checkout and its dependencies available, reinstalling the agent after changing the checkout path or tool installations. The installer checks pnpm and Codex execution with the restricted environment, and validates the generated property list even during a dry run. Dry runs leave local publisher settings untouched. `--runs-per-day` accepts 1, 2, 3, 4 or 6, spaced evenly from the 12:30 anchor. `--limit` accepts 1 through 50. Both flags apply to dry runs and installations.
4. Check logs and `launchctl print gui/$(id -u)/app.soundsabroad.commentary` after the next slot. To stop it, run `launchctl bootout gui/$(id -u) ~/Library/LaunchAgents/app.soundsabroad.commentary.plist`. Remove the stopped agent’s plist with `rm ~/Library/LaunchAgents/app.soundsabroad.commentary.plist` before installing a new plan with the desired limits. Never run multiple schedules against the same store. Before replacing or stopping a schedule, wait until the current publication finishes. The next crawl includes eligible cards.

### Measure and adjust throughput

With a 14-day card lifetime, sustaining 200 distinct explanations requires at least 15 newly verified visible explanations a day, plus replacements for tracks that leave the charts. Five attempts daily cannot meet that target even if every attempt succeeds. The December 29, 2026 sample yielded one accepted candidate in 15 automatic research attempts. At that yield, sustaining 200 explanations would require about 215 attempts daily, before accounting for chart turnover, duplicate texts and failed publication. A preview of `pnpm commentary:schedule --limit 50 --runs-per-day 6` shows a ceiling of 300 attempts daily. The default remains five attempts daily. The upper bound requires explicit configuration, and actual capacity depends on plan quota. A 50-track batch can outlast a four-hour interval when research, repair and judge calls reach their timeouts. Start small, measure seven days of completed runs, and increase only if observed yield, usage and publication time support it. Change neither provenance requirements nor expiry to meet the target.

Each report includes `startedAt`, the configured `limit`, `eligible` queue size, `selected`, research and judge outcomes, completed writes and two outcome counts. `published` counts successfully written keys. `stale` counts completed outcomes skipped because their keys became ineligible during research. `coverage` measures the latest public chart snapshot before the run, including distinct song keys, distinct explanation texts, top-ten markets and top-ten row appearances. Several keys can share one text. Newly published keys become visible on a later crawl. Compare snapshots over a week, count successful runs, and compare quota in the signed-in account. Check that public coverage approaches 200. If coverage stalls despite quota and sufficient throughput, inspect why research has no qualifying cause or fails the gate.

The `repairCalls` and `repairFailures` counts distinguish repair invocations from grounding judge calls. A failed repair invocation also yields a `partial` report. An `ok` report can mean an empty queue, rejected cards, deferred sources or no stated cause. A `partial` report means research or judging failed for some tracks, or eligibility changed during research. Independent results may still have been recorded. A `previous` error means the configured previous snapshot was unavailable, so no data was written. Other failures name the stage. Check `draftFailures`, `judgeFailures`, `writes` and `published` before running again. A failed upload can leave earlier writes in place. Check the store before retrying if the final response was lost.

The local commands `commentary:run`, `commentary:run:local`, `commentary:draft`, `commentary:fill`, `commentary:fill:local` and `commentary:publish` share an exclusive directory at `~/.sounds-abroad-commentary.lock`. For a lock or release error, check for running publishers and directory permissions. If a process was killed, stop scheduling and confirm every local publisher has exited before using `rmdir ~/.sounds-abroad-commentary.lock`. Never break the lock based on elapsed time.

## Writing by hand

1. **Get the worklist.** Run `pnpm commentary:todo`. It lists every track in a country's top 10, every significant mover and every local gem that has no bakeable card, deduped across countries, so a track is written once and reused everywhere it charts. An unwithdrawn `why-charting` card less than 14 days old qualifies whether it covers current demand or a dated breakout. The queue favors countries with the fewest cards in their Most played top 10. Each pick counts toward every top 10 it reaches before the queue picks again. The movement triggers need `CHARTS_PREV_BLOB_URL` in the environment, pointing at the crawl-maintained `charts/v1/charts-prev.json` snapshot; the script states on stderr whether they are live. Without the snapshot only the top-10 and gem triggers fire.
2. **Research each track** under the source policy below. Find a documented breakout, revival or reason for continuing demand. Skip tracks with no such evidence (ADR-0026).
3. **Write the entry** in the style below, into a candidate file keyed by the worklist key (`pnpm commentary:todo --json` emits the keys). The file holds only the new entries. Keep intentional corrections in a separate file so they can go through the correction command.
4. **Sanity-check the blurbs** as you draft: no reproduced lyrics, claims match the sources, no overstatement. The publish gate is the load-bearing guard now (ADR-0009); this read only catches drafting slips early.
5. **Fill gaps.** Run `pnpm commentary:fill <file>` with exported object store settings. To use an existing `.env.local` in a trusted checkout, run `pnpm commentary:fill:local <file>`. Both commands write to the live store. Check the target first because exported values take precedence over file values. Each command preserves active cards and unrecognized records and skips expired, withdrawn or future candidates. Fill may narrow a rejected card once under the same evidence and rejudgment rules as draft batches. For an intentional correction, use `pnpm commentary:publish <file>`, which never rewrites the candidate. It hard-blocks the whole file only on a schema error, then routes each blurb through the gate (no-lyric, source-authority, tier-consistency, grounding): a blurb that clears every check publishes, any final failure drops that one card. It backs up the live store, then merges the survivors in, keeping every other card. If no blurb clears, or the live store can't be read, it uploads nothing.
6. **Withdraw a revision.** If a card fails a later source check, add its exact `generatedAt` under its worklist key in [withdrawn.json](../scripts/commentary/withdrawn.json). The next crawl omits that revision even if it carries a chart forward. The original stays in storage and a corrected card with a new timestamp can pass the usual gate. Remove the withdrawal once the revision expires.
7. **Spot-check** the card on the site.

## Classifying the claim

Set `claim` to the blurb's risk tier, judged by its `lead`. The two tiers differ in how fast they go stale:

- `what-it-is`: a stable note about the song itself. What it is about, its genre or mood, the artist, how it was made. These claims hold whether the track is at rank 1 or rank 50, so they age slowly. Example lead: "A long-running chart favorite."
- `why-charting` explains how the recording gained or kept listeners. For a past breakout, use past tense and give at least the year in the lead. For example, “In July 2026, fans used the song in a dance challenge that spread across short videos.”

Classify by what the lead asserts, not by the worklist reason. The lead, detail and tag must all fit: causal or momentum wording anywhere in a `what-it-is` blurb, such as the tag "viral", drops it. If a blurb makes both kinds of claim, take the higher-risk tier: a lead that explains why a song is moving is `why-charting` even when it also says what the song is about. For claims about ongoing demand, require a source that links the cause to this recording’s current popularity. For a historical account, date the event or attribute the account to a dated article. Never treat the publication date as proof of the event date. A ranking, chronology alone or a revival of another recording cannot establish a cause. The gate still accepts `what-it-is`, but the drafter no longer writes it and the crawl does not bake it. The crawl also stops baking a `why-charting` card 14 days after its `generatedAt`, so date a cause ("the game's release on 2026-11-19") instead of writing "this week".

## Source-authority policy

Ground every claim. Every blurb, in either tier, needs at least two sources, and at least one must be on the authority allowlist in `src/lib/source-authority.ts`. Below that, the gate drops it.

**Required, at least one:** journalism on the allowlist, such as Billboard, Pitchfork, Rolling Stone, NPR and The Guardian, plus regional outlets. For a non-English track, prefer reputable sources from the track's own market.

**Supporting only:** official artist and label channels, Wikipedia where it cites primary sources, and Genius for credits. They count toward the two but never satisfy the allowlist. A chart site corroborates a rank, never a cause.

**Avoid:** gossip aggregators, fan wikis, and lyric or SEO content farms. Citing a site on the denylist drops the blurb, so never source a claim from a lyrics site.

## Writing style

Card copy follows the house writing principles, tuned for a fast read:

- **Lead with the point.** The `lead` states the conclusion, not a wind-up.
- **Plain and concise.** One lead sentence plus brief support; cut filler and hedges.
- **No em-dashes.** Use a colon, a semicolon, or a period.
- **No reproduced lyrics.** Do not wrap a long phrase or a lyric-like line in double quotes: the lint treats a long double-quoted run as a lyric signal and will block it. Refer to a title bare.

## The no-lyric guard

Publishing runs a deterministic lint that flags lyric-shaped content: long double-quoted runs, several short enjambed lines, and repeated lines. It is tuned to flag rather than miss, so it can flag a legitimate long quote or a list. When that happens, reword the copy or confirm it carries no lyrics and adjust. The lint cannot prove the absence of lyrics, only flag shapes that look like them; a flagged blurb drops at the gate (ADR-0009), so reword until it clears rather than expecting a reviewer to wave it through.

## The grounding check

The automated accuracy guard, added by [ADR-0008](adr/0008-risk-tiered-commentary-gate.md) and made the sole gate by [ADR-0009](adr/0009-fully-automated-commentary-gate.md): an LLM confirms that a blurb's cited sources actually state its claims, in place of a human's claim-to-source read. Both tiers run it. A draft or fill candidate may get one repair after a substantive grounding rejection. A card that ultimately fails is dropped without a human queue.

**Threshold: the source must STATE the claim.** A claim is grounded only when a source explicitly states it. Being merely consistent with a source, or not contradicted by one, is not enough. The judge prompt encodes this threshold and asks for a three-way answer, `grounded`, `ungrounded`, or `uncertain`, so "I cannot tell" is a first-class verdict rather than a coin flip between pass and fail.

**Fail-closed.** Only a confident `grounded` lets a blurb through. `ungrounded`, `uncertain`, a malformed answer, and a judge error all resolve to not-grounded, which drops the card. A missed ungrounded claim auto-publishes a wrong public claim; a dropped card costs only coverage. The check errs toward the cheaper mistake.

**Scope.** It grounds the lead, the optional detail and the tag against the cited sources, counting a claim as grounded when any one source states it. On a partial fetch failure the judge reads whichever sources loaded: a claim whose only support was unreachable simply reads as ungrounded and drops. A non-HTTPS citation fails the schema, which blocks the whole file. The card is dropped without judging in two cases: every source is unreachable, or any cited source is a refused target (an address the pipeline must not dial). A blurb citing a forbidden target is suspect as a whole, so none of its sources are fetched.

**Backend.** Research and judging run in separate [Codex CLI sessions](https://developers.openai.com/codex/noninteractive/) with ChatGPT sign-in. Only research enables live search. The judge reads the claim and the text fetched by the guarded source reader. A source that exceeds 4 MiB or 30 seconds counts as unavailable. If the remaining sources cannot support the card, the publishing batch records a 48-hour deferral in the private drop ledger. This gives a daily batch time to move on without charging a gate attempt or starting the 14-day no-cause wait. The public preview neither reads nor writes this ledger.

**Model.** Both calls request the model in `scripts/commentary/codex.ts`. The CLI event stream does not confirm which model answered. Ledger entries prefixed with `requested:` record the request. Earlier entries retain the model reported by the previous backend.

To find a live card's models, look up `<publishId>:<track key>` in `publishes.json` using the ID in `commentary.json`. Older cards without an ID use the track key alone. Ignore unmatched records because a failed upload can leave a ledger entry behind.

## Judge eval

`pnpm commentary:judge-eval` reports agreement for baseline cases and dated movement cases separately (`scripts/commentary/__fixtures__/judge-eval.json`). Only the movement cases supply a recording and date to test historical and current claims. The report lists each verdict and the requested model. The command exits 1 on any disagreement or unanswered case and prints the reason.

- **When:** after any change to the judge model, prompt or `JudgeAnswerSchema`.
- **Cost:** one judge call per fixture on the ChatGPT plan. Count the cases with `jq length scripts/commentary/__fixtures__/judge-eval.json` before running. It needs no store credentials, and it never runs in CI or in `pnpm verify`.
- **After a run:** record the agreement and the requested model in ADR-0026's amendment. A disagreement is read against the case's `note`: a judge that passes a `not-grounded` case would publish a wrong claim, so fix the prompt before the next publish; one that fails a `grounded` case only costs coverage.
- **Changing the set:** add a case when a live drop or publish shows a judgment the set does not cover. A `live` case cuts its source to the passages the claims rest on, and a `synthetic` one uses an invented artist and page.
