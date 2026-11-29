# ADR-0007: Out-of-band human-curated commentary

**Status:** Accepted (2026-06-15). Trust model superseded by [ADR-0008](0008-risk-tiered-commentary-gate.md) (2026-06-16), which moved the primary guard from a uniform human read-through to a risk-tiered code gate, and then by [ADR-0009](0009-fully-automated-commentary-gate.md) (2026-06-18), which removed the human from the publish path entirely. The rest of this record (out-of-band generation, the sidecar, the crawl contract, the significance trigger, the no-lyric lint) stands. Amended 2026-10-29: the store moved from Vercel Blob to Cloudflare R2 (#270, 2026-07-20), so read "Vercel Blob" below as the object store; the sidecar and the producer split carried over unchanged, and the `*_BLOB_URL` variable names predate the move. An LLM-adjudicated relaxation of the no-lyric lint's `quoted-span` rule was proposed and DEFERRED by [ADR-0010](0010-defer-quoted-span-lyric-judge.md) (2026-06-20): the rule still hard-drops, pending data on how often it false-positives on long titles. Amended by [ADR-0026](0026-why-now-or-nothing-commentary.md) (2026-11-26): a card states why the song is moving now or none is shown, a country's top tracks queue whether or not they moved, a `why-charting` card expires so its track can be redrafted, and drafting runs on a schedule. Only the first of those rules is built, and only for newly drafted cards: the drafter returns a why-now card or none, while the `what-it-is` cards already stored still bake until expiry ships. So the significance trigger no longer stands alone, and these stop holding as it ships: the Selection bullet's "Effort goes only to tracks with a story" and "persists and is reused", the Cadence bullet, and the Consequences lines "The significance trigger bounds effort to tracks that have a story" and "There is no automatic regeneration".

> **No human remains in the publish path**, despite this record's title. See the note on the Decision section for the two steps that got there.

## Context

v1.2.0 adds a per-track song context card (#90): a short, grounded commentary on what a song is about and why it is charting. The architectural question is where that commentary is generated. The feed it attaches to is the scheduled crawl (`scripts/crawl/`), which fetches 40 countries' charts four times a day and serves them static from Vercel Blob.

The commentary makes factual, public claims about real songs, so accuracy and a hard no-lyric-reproduction rule (lyric text needs a paid publisher license) are non-negotiable. A comparable shipped feature, Toss Securities' market-signal explanations, is instructive: it runs under continuous human review, the operator reports spending more effort on verification than on building the generator, and a residual error rate persists even so. Human review is the load-bearing operation, not an add-on.

Options weighed for where commentary is generated:

- **In-crawl, automated:** the crawl generates each new track's commentary during its run and bakes it in. Rejected: it publishes unreviewed claims about real songs to a public surface with no human gate, the no-lyric rule would rest entirely on an unattended filter, and it adds recurring per-run cost and rate-limit exposure to a job whose runtime is already bounded.
- **Out-of-band, human-curated (chosen):** commentary is drafted and reviewed by a human editor between crawls and published to a store the crawl reads. Every entry passes a human gate before it goes live; the crawl stays a pure data feed.

## Decision

> **Trust model superseded, in two steps.** The "human-reviewed every entry" claims in this section describe the original uniform gate. [ADR-0008](0008-risk-tiered-commentary-gate.md) made the code gate primary and narrowed the human to the risky `why-charting` tier plus spot-checks of the safe tier. [ADR-0009](0009-fully-automated-commentary-gate.md) then removed the person entirely: both tiers pass or fail on code alone, and anything unverifiable drops the card rather than reaching a reviewer. Read every mention of review below as a record of what was decided in June, not as current behaviour. Everything else here (out-of-band generation, the store, the significance trigger, the no-lyric lint) stands.

Commentary is generated out-of-band and human-reviewed, never by the crawl. The crawl reads a commentary store and bakes each entry into the served chart data, leaving tracks without an entry as `null` (no card) and never aborting on a miss, the same carry-forward contract it already uses for failed fetches.

- **Store:** a Vercel Blob sidecar, `commentary/v1/commentary.json`, keyed by `lang:normalized(artist|name)`. It is owned by the publish step; the crawl reads it but never writes it, a clean producer split from `charts.json` (which the crawl overwrites every run).
- **Selection:** a deterministic significance trigger (new entry, large rank jump, re-entry) from current versus carried-forward ranks decides which tracks warrant commentary. Effort goes only to tracks with a story; an entry, once written, persists and is reused after the track stabilizes. (The shipped third trigger is top-debut, not re-entry; see the 2026-07-10 amendment.)
- **No-lyric guard:** a deterministic lint hard-blocks publish on any entry resembling reproduced lyric text; the editor's read-through is the second layer. The guard runs at publish, not in the crawl. (Under [ADR-0008](0008-risk-tiered-commentary-gate.md) the lint joins the primary code gate; the read-through second layer narrows to risky-tier review plus safe-tier sampling.)
- **Cadence:** commentary is filled in by re-running the publish flow, not on a schedule. A brand-new track shows no card until the next pass.

### Why out-of-band over in-crawl

Trust is the deciding axis. A public feature that asserts facts about real songs needs a human gate, and the reference above shows review, not generation, is where the work and the risk live. Keeping generation out of the crawl also holds the crawl within its runtime budget and makes commentary a separately cacheable concern with no per-run cost.

### Why a Blob sidecar over a repo-committed file

The data plane is already Vercel Blob: the crawl writes `charts.json` there and the app reads it, and nothing live lives in the repo. A committed data file would be the lone exception. The review a committed file would buy (a pull-request diff) is redundant on a single-maintainer project, where review is the publish lint plus the editor's read-through. The sidecar matches the existing architecture and keeps the producer split clean.

## Consequences

**Positive**

- Every published blurb is human-reviewed, the strongest guard against lyric leakage and inaccurate claims. ([ADR-0008](0008-risk-tiered-commentary-gate.md) supersedes this: only the risky tier gets a full read-through, while the safe tier relies on the code checks plus sampling.)
- The crawl stays a pure, LLM-free data feed with no new per-run cost or rate-limit surface.
- The significance trigger bounds effort to tracks that have a story.

**Negative**

- Coverage is manual: a new track has no card until the next publish pass, and the first backfill is a deliberate effort.
- There is no automatic regeneration; staleness on the "why charting" half is resolved by re-running a pass, not by a cron.

**Neutral**

- The sidecar adds one producer (the publish step) but no new infrastructure type; Blob is already in use.
- Language is a key dimension (`lang:…`), so per-language commentary is additive later without reshaping the store.

## Amendment (2026-07-10): the third movement trigger is top-debut, not re-entry

The Selection bullet lists "(new entry, large rank jump, re-entry)"; the implemented triggers are new-entry, rank-jump, and top-debut (`movementReason` in `scripts/commentary/worklist.ts`), joined later by the gem trigger of [ADR-0014](0014-gem-selection-triggers-commentary.md). Re-entry cannot be detected from the data the worklist reads: with only the current chart and one previous snapshot, a track absent from the snapshot and present now is indistinguishable from a first entry. Top-debut (entering the top ranks, or appearing there with no history to diff) covers the prominent slice of those cases and needs no deeper history. ADR-0014 already describes the live trigger set; this note corrects the original list.
