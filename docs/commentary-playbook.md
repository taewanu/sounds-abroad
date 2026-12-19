# Commentary refinement playbook

How to write and publish the per-track context blurbs ("commentary") shown on the chart card. Commentary is curated out of band, never by the crawl (see [ADR-0007](adr/0007-out-of-band-human-curated-commentary.md)). `pnpm commentary:draft` drafts blurbs, or a person writes them; either way the automated gate, not a reviewer, decides what publishes (ADR-0009). This is the runbook a pass follows.

## What commentary is

A short, grounded note about a charting track: what the song is about and why it is charting in that market. Structured, not a paragraph:

- `lead` (required): a one-line conclusion, the first thing a reader sees.
- `detail` (optional): a sentence or two of support, shown when the card expands.
- `tag` (required): a few words naming why the song is moving now, as the sources state it. Grounding checks it like the lead and detail, so a tag the sources do not state drops the card. A tag like "viral" belongs only on a `why-charting` blurb.
- `claim` (required): which kind of claim the blurb makes, `what-it-is` or `why-charting`. See "Classifying the claim" below.
- `sources` (required): the URLs the claims rest on.
- `generatedAt` (required): ISO timestamp of when the blurb was written.

It is never the song's lyrics. Commentary describes a song; it does not reproduce its words. Full-lyric display needs a publisher license we do not hold.

## Draft batch

`pnpm commentary:draft` drafts blurbs for the worklist, routes each through the gate, and merges the survivors into the live store. A survivor replaces only an expired or `what-it-is` card under its key, since the worklist skips every key with a bakeable card, and the run backs up the store first. It takes `--limit <n>` (default 5) and an optional `--grep <text>` to target tracks. The local command and the manual GitHub Actions workflow share the same worklist, gate and publisher. The drafter writes only `why-charting` cards. When no source states why a track is moving now, it returns no card, and the run reports the track as "no stated cause", apart from a gate drop (ADR-0026). Drops and no-stated-cause results go to a ledger: a key that runs out of gate attempts leaves the worklist, and a no-stated-cause result records its time without spending an attempt, so the worklist holds the key for 14 days and then tries it again if the track still holds a top-10 rank.

### Measure a batch in GitHub Actions

**Draft commentary** publishes to the live store from `main` on manual dispatch. Wait for the crawl to finish and avoid concurrent local publishes. The next crawl bakes the new cards. If another publisher changes a file after the final read, its conditional write fails. Earlier writes to other files can still have succeeded, so check the write count and refresh the worklist before retrying.

1. **Configure the Claude token.** Store the output of [`claude setup-token`](https://code.claude.com/docs/en/authentication) as the repository secret `CLAUDE_CODE_OAUTH_TOKEN`. Only research receives this token. Renew it after a year.
2. **Check the crawl settings.** The workflow reuses `R2_ACCOUNT_ID`, `R2_PUBLIC_BASE_URL`, `CHARTS_BLOB_URL` and `CHARTS_READ_KEY`. Set `CHARTS_PREV_BLOB_URL` to the previous snapshot for movement triggers.
3. **Issue two [temporary R2 sessions](https://developers.cloudflare.com/api/r2/temporary-credentials/methods/create/) just before dispatch.** Keep the parent token off GitHub. Restrict both sessions to bucket `sounds-abroad-charts`, prefix `commentary/v1/`, with enough lifetime for queueing and the 30-minute job. Grant selection `GetObject` and publication `GetObject`, `PutObject` and `CopyObject`. Save each session's access key ID, secret access key and session token in repository secrets. Use `COMMENTARY_READ_ACCESS_KEY_ID`, `COMMENTARY_READ_SECRET_ACCESS_KEY`, `COMMENTARY_READ_SESSION_TOKEN` for selection and `COMMENTARY_PUBLISH_ACCESS_KEY_ID`, `COMMENTARY_PUBLISH_SECRET_ACCESS_KEY`, `COMMENTARY_PUBLISH_SESSION_TOKEN` for publication.
4. **Measure an isolated run.** Record the Claude plan usage percentages and reset times before dispatch. Pause other plan use. In Actions, choose **Draft commentary**, select `main` and a limit of one to five tracks, then run it. Refresh the same usage meters afterward. Discard a comparison if a window reset or another session spent quota.
5. **Record the run on the tracking issue.** Include the run link, limit, outcome counts, web searches, completed store writes and elapsed seconds from the summary. For each plan window, divide the percentage-point change by the number of published cards. Record the total change alone if none published. Flag rounding and incomplete search counts. A successful zero can mean an empty queue, gate drops or no stated cause. Judge failures spend no gate attempts. If every judge call fails, the workflow records any independent gate drops and no-cause results, then fails. A failed upload can leave completed writes, so inspect the ledgers before retrying.

The owner sets batch size and cadence after measurement ([ADR-0026](adr/0026-why-now-or-nothing-commentary.md)).

## Writing by hand

1. **Get the worklist.** Run `pnpm commentary:todo`. It lists every track in a country's top 10, every significant mover and every local gem that has no bakeable card, deduped across countries, so a track is written once and reused everywhere it charts. A bakeable card is a `why-charting` card younger than 14 days; an older card or a `what-it-is` card counts as none, so its track is listed again. Tracks charting across regions or in three or more countries come first. The movement triggers need `CHARTS_PREV_BLOB_URL` in the environment, pointing at the crawl-maintained `charts/v1/charts-prev.json` snapshot; the script states on stderr whether they are live. Without the snapshot only the top-10 and gem triggers fire.
2. **Research each track** under the source policy below. Establish what the song is and why it is moving. Every blurb needs the sources the policy below asks for. If they do not state why it is moving now, or you cannot find them at all, skip the track: a card says why, or there is none (ADR-0026).
3. **Write the entry** in the style below, into a candidate file keyed by the worklist key (`pnpm commentary:todo --json` emits the keys). The file holds only the new entries. An entry with a live card's key replaces that card, which is how to correct one.
4. **Sanity-check the blurbs** as you draft: no reproduced lyrics, claims match the sources, no overstatement. The publish gate is the load-bearing guard now (ADR-0009); this read only catches drafting slips early.
5. **Publish.** Run `pnpm commentary:publish <file>`. It hard-blocks the whole file only on a schema error, then routes each blurb through the gate (no-lyric, source-authority, tier-consistency, grounding): a blurb that clears every check publishes, any failure drops that one card. It backs up the live store, then merges the survivors in, keeping every other card. If no blurb clears, or the live store can't be read, it uploads nothing. To take a card down, add `--replace`: the survivors then become the whole store, so the file must hold every card to keep. Every card in it goes through the gate again, so a kept card whose source has since gone stale drops too.
6. **Spot-check** the card on the site.

## Classifying the claim

Set `claim` to the blurb's risk tier, judged by its `lead`. The two tiers differ in how fast they go stale:

- `what-it-is`: a stable note about the song itself. What it is about, its genre or mood, the artist, how it was made. These claims hold whether the track is at rank 1 or rank 50, so they age slowly. Example lead: "A long-running chart favorite."
- `why-charting`: a time-sensitive note about the track's current chart movement. Why it entered, jumped, or went viral this week. These claims rest on a moment and go stale when the moment passes, so they carry higher risk. Example lead: "Climbing since its use in a trailer released on 2026-10-15."

Classify by what the lead asserts, not by the worklist reason. The lead, detail and tag must all fit: causal or momentum wording anywhere in a `what-it-is` blurb, such as the tag "viral", drops it. If a blurb makes both kinds of claim, take the higher-risk tier: a lead that explains why a song is moving is `why-charting` even when it also says what the song is about. When the sources do not state why it is charting, write no card rather than a `what-it-is` blurb (ADR-0026). The gate still accepts `what-it-is`, but the drafter no longer writes it and the crawl does not bake it. The crawl also stops baking a `why-charting` card 14 days after its `generatedAt`, so date a cause ("the game's release on 2026-11-19") instead of writing "this week".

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

The automated accuracy guard, added by [ADR-0008](adr/0008-risk-tiered-commentary-gate.md) and made the sole gate by [ADR-0009](adr/0009-fully-automated-commentary-gate.md): an LLM confirms that a blurb's cited sources actually state its claims, in place of a human's claim-to-source read. Both tiers run it; a blurb that fails is dropped (no card), never queued for a person.

**Threshold: the source must STATE the claim.** A claim is grounded only when a source explicitly states it. Being merely consistent with a source, or not contradicted by one, is not enough. The judge prompt encodes this threshold and asks for a three-way answer, `grounded`, `ungrounded`, or `uncertain`, so "I cannot tell" is a first-class verdict rather than a coin flip between pass and fail.

**Fail-closed.** Only a confident `grounded` lets a blurb through. `ungrounded`, `uncertain`, a malformed answer, and a judge error all resolve to not-grounded, which drops the card. A missed ungrounded claim auto-publishes a wrong public claim; a dropped card costs only coverage. The check errs toward the cheaper mistake.

**Scope.** It grounds the lead, the optional detail and the tag against the cited sources, counting a claim as grounded when any one source states it. On a partial fetch failure the judge reads whichever sources loaded: a claim whose only support was unreachable simply reads as ungrounded and drops. A non-HTTPS citation fails the schema, which blocks the whole file. The card is dropped without judging in two cases: every source is unreachable, or any cited source is a refused target (an address the pipeline must not dial). A blurb citing a forbidden target is suspect as a whole, so none of its sources are fetched.

**Backend.** The judge runs through the local Claude Code binary (`claude -p` with structured output), the only sanctioned way to spend the Claude subscription programmatically: the raw API rejects subscription OAuth and the consumer terms forbid reusing that token elsewhere. Each call carries a fixed harness cost billed against subscription quota, not dollars, so the check fits the current low-volume passes. A high-volume drafting pass would swap the backend for a metered API key, which touches only the injected client, not the verdict logic.

**Model.** The judge and the drafter both pass `--model opus`, an alias that follows the current Opus, so the model can change between runs with no change in the repo. Each records the model that answered: the drop ledger on each drop and no-stated-cause result, and `commentary/v1/publishes.json` for each card published from 2026-11-28 on (ADR-0026).

To find a live card's models, look up `<publishId>:<track key>` in `publishes.json` using the ID in `commentary.json`. Older cards without an ID use the track key alone. Ignore unmatched records because a failed upload can leave a ledger entry behind.

## Judge eval

`pnpm commentary:judge-eval` runs the real judge over 20 fixed cases (`scripts/commentary/__fixtures__/judge-eval.json`) and prints, per case, whether the judge agreed with the expected verdict, then the agreement count and the model that answered. A case the judge failed to answer counts as an error, apart from agreement. It exits 1 on any disagreement or error and prints the judge's reason beside the case's note.

- **When:** whenever the `judge` model recorded in `publishes.json` or `drops.json` differs from the one ADR-0026's 2026-11-28 amendment last measured, and after any change to the judge prompt or `JudgeAnswerSchema`.
- **Cost:** one judge call per case, 20 in all, on the Claude plan. It needs no store credentials, and it never runs in CI or in `pnpm verify`.
- **After a run:** record the agreement and the answering model in ADR-0026's amendment. A disagreement is read against the case's `note`: a judge that passes a `not-grounded` case would publish a wrong claim, so fix the prompt before the next publish; one that fails a `grounded` case only costs coverage.
- **Changing the set:** add a case when a live drop or publish shows a judgment the set does not cover. A `live` case cuts its source to the passages the claims rest on, and a `synthetic` one uses an invented artist and page.
