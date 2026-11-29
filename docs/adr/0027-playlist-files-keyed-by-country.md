# ADR-0027: Each country stores its own version of a playlist

**Status:** Accepted (2026-11-28). Supersedes [ADR-0016](0016-eager-songs-lazy-playlist-tracks.md)'s keying of playlist files by id alone, and with it the consequence that a shared playlist is stored and cached once. ADR-0016's seam (songs and playlist metadata eager, track lists on demand) is unchanged. Amended 2026-11-29: the crawl no longer derives a genre.

## Context

ADR-0016 keyed each playlist's track list by playlist id, on the assumption that one id names one list. It does not: Apple serves one editorial playlist id with a different version in each storefront.

Measured on the live chart file by the owner on 2026-11-28: 164 playlist ids appear in more than one country, and 43 of them report a different `trackCount` in different countries. `pl.e25dfca3a05347f9bbaeb2691793ebb6` is "Worship Today" with 85 tracks in two storefronts and 75 in a third, and "Louvor e adoração" with 100 tracks in a fourth. A recount on the payload of 2026-11-28 14:18 UTC found 975 playlist entries, 614 distinct ids, 164 shared and 41 differing.

The crawl already fetched and uploaded every playlist once per country carrying it, so each run's last carrier overwrote the shared file, and every other carrier served that storefront's list under its own name and track count ([#431](https://github.com/taewanu/sounds-abroad/issues/431) shows a file holding one storefront's 75 tracks and links while three others advertised 84).

## Decision

**A playlist's track list is stored per country and playlist id, and each country serves its own.**

- The crawl writes `playlists/<country>/<id>.json` for each playlist a country's run fetched. That is one write per country entry, up to 975 a run on the payload of 2026-11-28, the same count as before.
- The browser reads it through `/api/playlist/<id>/<country>`: the playlist, as one country serves it. The id comes first so that `/api/playlist/<id>` can stay beside it, because Next.js refuses two differently named dynamic segments at one level. A page loaded before this change still asks for `/api/playlist/<id>`, which keeps serving the id-only file; it can go once no such page is open.
- The file's shape is unchanged. The path names the country, so the published chart shape needs no new field.
- Files keyed by id alone are never deleted. When a country's file is missing, the reader serves the id-only file instead. That covers a deploy that lands before the next crawl, and a playlist carried forward whose page has failed every run since this change. A hit costs one store read; a miss costs two, and the missing read is not cached.
- Per-track lookups stay per country. A probe on 2026-11-28 looked up the tracks of 4 shared playlists in 4 storefronts each: preview URLs matched wherever both storefronts resolved a track, but which tracks resolved did not (one storefront resolved 19 of 85 ids that another resolved in full), and the genre did not (one storefront answered "Inspirational" where three answered "Christian" for 67 tracks). Reusing one country's lookup for another would change both the playable set and the genre histogram.

### Alternatives rejected

- **First carrier in country order owns the file.** One fetch and one write per id, about 350 fewer a run. It moves the mismatch rather than removing it: of 486 entries on shared ids on 2026-11-10, 430 matched the stored file's track count and 429 would have.
- **Last carrier owns the file.** The pre-existing behavior, made deliberate. Same saving, same mismatch.
- **Store each distinct version once.** Saves the writes where storefronts agree, but the payload would have to name which version each country reads, which is a change to the published chart shape. The saving does not pay for it: #431 priced the whole crawl at about 105k writes a month against the store's 1M free.

## Consequences

**Positive**

- Each country serves the list its own storefront publishes, so a chart's track count, names and links agree with what opening it shows.
- Each country's write lands in its own file, so a run no longer has a last writer whose list stands in for the others.

**Negative**

- A shared playlist is stored once per carrier: about 975 objects for 614 ids on 2026-11-28.
- The id-only files stay in the store as orphans that no run rewrites. They are read only through the fallback, which goes once every playlist the chart file advertises has a country file.
- A playlist carried forward without a country file serves the id-only file, frozen at the last crawl before this change, for as long as its page keeps failing. Before, another storefront's run rewrote that file each crawl.

**Neutral**

- [#431](https://github.com/taewanu/sounds-abroad/issues/431)'s goal of fetching each playlist once per run is dropped: the repeats are not identical, so they are not waste. The run's length and write count are unchanged.
- A failed playlist upload still aborts the run before `charts.json` is published.

## Amendment (2026-11-29): the playable set alone decides per-country lookups

The crawl no longer derives a playlist's genre ([ADR-0015](0015-apple-storefront-playlists-as-chart-axis.md)'s amendment), so the genre half of the reason for per-country lookups is gone. The other half carries the decision: storefronts differ in which tracks resolve, so one country's lookup would change another's playable set.
