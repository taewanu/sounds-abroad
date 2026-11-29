# ADR-0016: Songs stay eager, playlist tracks load on demand

**Status:** Accepted (2026-07-20). Governs how chart data reaches the browser, independent of where that data comes from. [ADR-0015](0015-apple-storefront-playlists-as-chart-axis.md) is what forced the question, but this decision outlives any particular source and applies to axes added later. Amended 2026-10-29 by ADR-0021: the eager set now reaches the browser as its own fetched file, not embedded in the page. Its keying of playlist files by id alone is superseded by [ADR-0027](0027-playlist-files-keyed-by-country.md) (2026-11-28): one id serves a different list per storefront, so each country stores its own. Amended 2026-11-29: playlist metadata is now each playlist's id and name only.

## Context

Every visitor downloads every country's chart on first load. `page.tsx` fetches the whole chart blob server-side and passes it as a prop to `ChartScreen`, which is a client component, so the entire `ChartFile` is serialized into the RSC payload and shipped to the browser.

That was free at the current size and deliberate. The globe's core interaction is that spinning to any country paints its chart instantly ([ADR-0011](0011-globe-as-output-gesture-model.md)), and instant means the data is already there. Measured live: 1.22 MB, 63 countries, 1,575 tracks, roughly 812 bytes per track.

[ADR-0015](0015-apple-storefront-playlists-as-chart-axis.md) makes each playlist its own chart, at a measured mean of 106 tracks each and fifteen playlists per country. Carried the same way, that is tens of megabytes on first load. The existing approach does not survive a second axis, so the question is not whether to split the payload but along which seam.

The seam matters because splitting has a cost the current design was buying its way out of. Any data that is not already in the browser needs a network round trip at the moment it is wanted, and where that moment falls decides whether the split is felt as latency or not felt at all.

## Decision

**Eager is reserved for what must be instant. Everything else hangs off an explicit user action.**

Concretely:

- **`charts.json` keeps the songs chart, and gains playlist metadata:** each playlist's id, name, artwork, genre histogram, and spread. This is what the chart selector needs to render, so a country's full list of available charts appears with no fetch. Measured at 592 bytes per playlist on disk, against 812 for a single track, and roughly 66 bytes once compressed.
- **Each playlist's track list becomes its own blob,** keyed by playlist id, fetched when the user switches to that chart.

The seam is drawn at the chart switch because that is a deliberate act. A user who picks "Pagode 2026" from a list has asked for something and will accept a moment of loading. Spinning the globe is not that: it is exploratory, continuous, and the whole point is that it answers immediately.

Keying the blobs by playlist rather than by country also deduplicates. A playlist that survives the spread filter in three storefronts is stored once and cached once, which a country-keyed split cannot do.

### Alternatives rejected

- **Split per country.** The obvious seam, and the wrong one. It puts a network round trip inside the globe spin, which is the one interaction the architecture exists to keep instant. It also stores a shared playlist once per country that carries it.
- **Split everything, including songs.** Pays the latency cost on the default view that every visitor sees, to save a payload that is already acceptable. The songs chart is what the globe paints; it has to be there.
- **Keep the single blob and cap the playlist count to fit.** The cap that fits is small enough that the axis stops being a chart selector and goes back to being a handful of extras, which is the thing [ADR-0015](0015-apple-storefront-playlists-as-chart-axis.md) decided against.

## Consequences

**Positive**

- The globe keeps its defining property. Country switching still needs no round trip, and the track lists that would have made first load unusable never enter it.
- The chart selector renders instantly from metadata, so browsing what is available costs nothing; only committing to a chart costs a fetch.
- Playlists shared across storefronts are stored and cached once.
- The seam generalizes. A later axis inherits the rule (is it needed instantly, or does a user action precede it?) without reopening this decision. [#254](https://github.com/taewanu/sounds-abroad/issues/254)'s hidden gem is the next case.

**Negative**

- The eagerly-loaded payload grows. Measured against the live blob, 945 playlists of metadata take first load from **122 KB to 184 KB over the wire**, and parse cost from 2.0ms to 3.6ms. The seam moves the track lists out, which is what makes the axis possible at all, but it does not leave first load untouched. The metadata volume scales with the per-country cap, so that cap is a first-load decision as well as a crawl-budget one.

  On disk the same change reads 1.22 MB to 2.09 MB, a 44% jump, which is the number to quote nowhere: the blob is served compressed and that is not what anyone downloads. The compressed increase is larger in proportion than the raw one, because playlist names, URLs, and artwork hashes are all distinct while the existing track data is highly repetitive. Compression ratios do not carry across payloads of different shape.

- Opening a playlist chart can fail on its own, which the app has not had to handle before: a chart offered in the selector may not load. The metadata promising a chart and the blob delivering it are now two publishes that can disagree.
- The crawl publishes many blobs instead of one, so "the charts were published" stops being a single atomic fact. A partial publish leaves the selector advertising charts whose blobs are missing.
- Blob storage grows from one object to roughly a thousand, with their own lifecycle: a playlist that drops off every storefront leaves an orphan.

**Neutral**

- The existing `charts-prev.json` snapshot and the rank-movement diff built on it ([ADR-0007](0007-out-of-band-human-curated-commentary.md)) concern the songs axis, which is unchanged here.
- Per-track payload stays as it is. This decision is about what travels together and when, not about making tracks smaller.

## Amendment (2026-07-21): writes went uncounted

The Consequences priced the split on read-side terms (first-load KB, parse ms) and named the atomicity and orphan costs, but never counted that one blob per playlist is one write per crawl. Object stores meter writes far more tightly than reads, and the free tier's write cap is what the axis exhausted, taking production down ([#268](https://github.com/taewanu/sounds-abroad/issues/268)).

The split stands; the writes are what changed. [#269](https://github.com/taewanu/sounds-abroad/issues/269) withholds the per-playlist blobs until [#260](https://github.com/taewanu/sounds-abroad/issues/260) gives them a reader, and points at change-only publishing (measured churn: ~3 of 615 a run) as the durable shape, since rewriting every blob every run is the most expensive one available.

## Amendment (2026-10-29): stored bytes and the publishes

The Negative calls the raw size "the number to quote nowhere". It is the number ISR bills: once the eager payload was embedded in every chart page, each page stored it raw, and each crawl rewrote every page ([ADR-0021](0021-chart-file-fetched-apart-from-pages.md)). The size worth quoting is the one the meter in question counts.

The 2026-07-21 amendment's present tense has gone stale. [#260](https://github.com/taewanu/sounds-abroad/issues/260) gave the playlist files a reader (`/api/playlist/[id]`), and every run uploads every playlist file it fetched plus one songs-tail file per freshly crawled country (#304). Publishing is not change-only, and those writes against the store's write quota are not priced here.

## Amendment (2026-11-29): playlist metadata is id and name only

The chart selector reads a playlist's id and name, and nothing reads the rest, so `charts.json` now carries only those two. Artwork, the Apple URL, the genre histogram, the track count and the spread are gone from the published shape, with the owner's sign-off on 2026-11-29.

The eager file had reached the Next.js data cache's 2 MiB entry cap. On 2026-11-29 02:58 UTC the live file was 1,553,479 bytes, a 2,072,332-character entry (98.82% of the cap). The five fields were 544,796 of those bytes (35%). Rebuilt from that file in the new shape, and with uncommented rows leaving `commentary` off, it is 979,487 bytes: a 1,307,008-character entry, 62.32% of the cap, and 222 KB gzipped instead of 330 KB. The change adds no request, read or write.

The per-country track files do not take the fields either, because no screen reads them: a playlist chart shows no cover or genre, and its track count is the file's own length.

The rule this ADR draws still holds, and this sharpens it: eager carries what an instant screen reads, not what a later one might. Parsing strips the dropped fields, so a file written before the change still parses. The crawl's data-cache headroom check (`DATA_CACHE_TARGET_SIZE`) is the meter that shows when eager growth has eaten the room again.
