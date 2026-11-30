# Architecture Decision Records

Steering records describe how the code works today; read the ones in your area before changing it. Historical records describe code that is gone and stay only as context.

Add a row when you add an ADR. Move a record to Historical only once no running code depends on it: a superseded record stays in Steering until its replacement has fully shipped.

## Steering

| ADR                                                        | Area       | Decides                                                                                                                                                                                               |
| ---------------------------------------------------------- | ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [0002](0002-public-repo-for-actions-budget.md)             | Toolchain  | A public repo, for the free Actions minutes the crawl needs. Amended by 0029                                                                                                                          |
| [0003](0003-zustand-for-client-state.md)                   | Client     | Zustand for client state                                                                                                                                                                              |
| [0005](0005-semver-milestone-versions.md)                  | Process    | Milestones name semver versions, not phases                                                                                                                                                           |
| [0007](0007-out-of-band-human-curated-commentary.md)       | Commentary | Out-of-band commentary. Its trust model is replaced by 0008 and 0009; generation and the sidecar still hold. Amended by 0026                                                                          |
| [0008](0008-risk-tiered-commentary-gate.md)                | Commentary | A risk-tiered gate with code as the primary guard                                                                                                                                                     |
| [0009](0009-fully-automated-commentary-gate.md)            | Commentary | No human in the publish path. Amended by 0026: what a card may claim, and grounding of the tag                                                                                                        |
| [0010](0010-defer-quoted-span-lyric-judge.md)              | Commentary | Defer an LLM judge for the no-lyric lint; `quoted-span` still hard-drops                                                                                                                              |
| [0011](0011-globe-as-output-gesture-model.md)              | Globe      | Globe-as-output gestures. Superseded by 0020, but stays here while 0020 is unfinished because it still describes running code                                                                         |
| [0012](0012-spotify-track-deeplink-resolution.md)          | Crawl      | Resolve Spotify track deeplinks at crawl time                                                                                                                                                         |
| [0013](0013-bake-track-spread-at-crawl-time.md)            | Crawl      | Bake per-track spread at crawl time. Amended by 0028: the crawl now picks the gem too                                                                                                                 |
| [0014](0014-gem-selection-triggers-commentary.md)          | Commentary | A country's gem triggers commentary regardless of rank movement. Amended by 0026: no confidence filter remains to exempt it from                                                                      |
| [0015](0015-apple-storefront-playlists-as-chart-axis.md)   | Crawl      | Apple storefront playlists as a second chart axis. Amended 2026-11-29: no baked playlist spread or genre                                                                                              |
| [0016](0016-eager-songs-lazy-playlist-tracks.md)           | Delivery   | Songs and playlist metadata stay eager; playlist tracks and the deeper songs tail load on demand. Its id-only keying is superseded by 0027. Amended 2026-11-29: playlist metadata is id and name only |
| [0017](0017-charts-as-peers-within-a-country.md)           | Client     | Charts are peers within a country, and only within one. Amended 2026-11-29: no genre histogram                                                                                                        |
| [0018](0018-static-home-with-client-side-landing-roll.md)  | Delivery   | A static home route with a client-side landing roll                                                                                                                                                   |
| [0019](0019-path-segment-country-urls.md)                  | Delivery   | Path-segment country URLs (`/c/<code>`)                                                                                                                                                               |
| [0020](0020-drag-to-select-globe-interaction.md)           | Globe      | Drag-to-select. Accepted but only partly shipped, so check `main` before assuming any part of it                                                                                                      |
| [0021](0021-chart-file-fetched-apart-from-pages.md)        | Delivery   | The browser fetches the chart file from one route; pages carry no chart data                                                                                                                          |
| [0022](0022-bare-audio-element-without-web-audio-graph.md) | Client     | Play the bare audio element, with no Web Audio graph                                                                                                                                                  |
| [0023](0023-package-json-pins-node-and-pnpm.md)            | Toolchain  | `package.json` pins Node and pnpm, with no version manager                                                                                                                                            |
| [0024](0024-vite-plus-lints-formats-and-runs-hooks.md)     | Toolchain  | Vite+ lints, formats and runs the git hooks; Next.js still builds                                                                                                                                     |
| [0025](0025-base-ui-under-own-base-components.md)          | Client     | Base UI under the repo's own base components, which own focus, press and transitions                                                                                                                  |
| [0026](0026-why-now-or-nothing-commentary.md)              | Commentary | A card says why a song is moving now, or there is none. All but scheduled drafting is built                                                                                                           |
| [0027](0027-playlist-files-keyed-by-country.md)            | Delivery   | Each country stores and serves its own version of a playlist's track list                                                                                                                             |
| [0028](0028-bake-local-gem-at-crawl-time.md)               | Crawl      | The crawl picks the Local Gem over the whole songs chart, and copies it into the payload when it lies past the eager rows                                                                             |
| [0029](0029-external-dispatch-for-the-crawl.md)            | Crawl      | A Cloudflare Worker starts the crawl at its four slots; Sentry alerts when none has succeeded in 15 hours                                                                                             |

## Historical

| ADR                                                         | Was                                  | Replaced by |
| ----------------------------------------------------------- | ------------------------------------ | ----------- |
| [0001](0001-toolchain-mise-pnpm-node-24.md)                 | mise pinning Node and pnpm           | 0023        |
| [0004](0004-dynamic-home-route-for-server-painted-chart.md) | A dynamically rendered home route    | 0018        |
| [0006](0006-web-audio-graph-for-volume.md)                  | A Web Audio graph for volume control | 0022        |
