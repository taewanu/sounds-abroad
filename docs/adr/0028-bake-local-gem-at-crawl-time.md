# ADR-0028: The crawl picks the Local Gem over the whole songs chart

**Status:** Accepted (2026-11-28). Amends [ADR-0013](0013-bake-track-spread-at-crawl-time.md), whose gem selection ran at read time. The owner approved the payload field on 2026-11-28.

## Context

ADR-0013 kept gem selection at read time so the rule could be tuned without a re-crawl. That held while the payload carried the whole songs chart. [ADR-0016](0016-eager-songs-lazy-playlist-tracks.md) later cut the payload to each chart's first 25 rows and published the rest as a per-country tail, and `selectGem` went on reading only what travelled.

The 25 rows are where tracks charting in many countries sit, so they are the worst place to look for one that charts in a single country. Measured on the live payload of 2026-11-28 14:18 UTC, 15 of 65 countries hold a spread-1 track only past rank 25, between ranks 26 and 69. Each of the 15 showed a weaker gem instead, and 13 of them showed the tier that says the country has nothing exclusive.

Selecting at read time over the whole chart would make the hero card wait on the tail. The tail is read only when a listener scrolls to the end of the list or switches to Only here, so every landing would pay a round trip the card does not otherwise need.

## Decision

**The crawl picks each country's gem over its whole songs chart. When the pick lies past the eager rows, it writes a copy of that track into the payload as `Country.localGem`.**

- **When:** after spread is baked, which the pick reads, and before the chart is split into eager rows and tail. `bakeGem` in `scripts/crawl/run.ts`.
- **What the field holds:** the whole track, in the schema the chart's rows use. A rank alone would point into a tail the reader has not fetched.
- **Why only past the eager rows:** when the whole-chart pick is an eager row, the same rule run over the eager rows alone picks the same track, because every eager row outranks every tail row. A copy there adds bytes and no information, and the bytes matter: the chart file's Next.js data-cache entry stood at 2,068,600 of its 2,097,152-character cap on the payload measured above, and a copy for every country would have pushed it to about 2,118,800, past the cap.
- **The tier stays read-time.** `gemTier` derives it from the gem's own spread and rank, so the copy each tier shows can still change without a crawl. Only the pick moves to crawl time.
- **One read path.** `countryGem` serves the hero card, the shuffle seat and the commentary worklist: the field when present, otherwise the pick over the eager rows. A payload written before the field reads the second way, which is the old behaviour, until its next crawl.
- **A country carried forward keeps its earlier gem while it still wins.** Only its eager rows are in memory, so the earlier copy stands in for the tail that run left, and it keeps that run's spread as the tail does. The eager rows are re-counted this run, so the copy gives way when one of them now beats it.

## Consequences

**Positive**

- The hero card renders a gem from anywhere in the chart with no fetch.
- Commentary queues the track the card shows ([ADR-0014](0014-gem-selection-triggers-commentary.md)), including one from past the eager rows.

**Negative**

- Changing the selection rule needs a crawl to show its effect. Changing the tier copy still does not.
- Measured on the same payload, the field adds 8.3 KB raw and 2.4 KB gzipped, which takes the data-cache entry from 98.6% to 99.2% of its cap. The chart file already sits past the crawl's 98% warning, so this narrows a margin that was already thin.
- Leaving the copy out of most countries ties the payload to the pick rule. A test checks over generated charts that the payload's gem always equals the whole-chart pick, so a change to the rule that breaks the tie fails there.
- A gem from past the eager rows has no neighbours in the payload, so playback that starts on one reads the tail before next and prev can step from it.
