<div align="center">

# Sounds Abroad

Spin the globe and hear what's charting in 167 countries and territories.

[Explore Sounds Abroad](https://soundsabroad.app)

<img src="docs/media/hero.png" alt="Thailand at rest on the globe above its Top Songs chart and Local Gem" width="300" />
<img src="docs/media/drag.png" alt="Thailand magnified during a slow drag, with Laos and Cambodia still in view" width="300" />

_Drag slowly to bring Thailand into focus. On a phone, the centre zooms in further to help you aim. Release to open [Thailand’s chart](https://soundsabroad.app/c/th), then play the Local Gem._

</div>

## Find a song

- **Pick a place.** Drag the globe to magnify the country at the centre. You can pause or drag back without losing the zoom. Release slowly to open its chart. Flick to discover somewhere else, click a country with a mouse, or open the country picker to search by name or filter by region.
- **Compare charts.** Top Songs shows up to 100 tracks. Switch from **Most played** to **Only here** to find songs that appear on just one country's songs chart. Local Apple Music playlists have their own tabs where available.
- **Listen.** Start with the **Local Gem** or play any available preview. Some songs include a sourced note on why they're charting. Open a song in Apple Music or follow its Spotify link, which falls back to search when an exact match is unavailable.

## How charts reach the globe

A [Cloudflare Worker](workers/crawl-trigger/README.md) starts the [crawl workflow](.github/workflows/cron-crawl.yml) four times a day. [The crawl plan](scripts/crawl/market-plan.ts) refreshes 66 storefronts on every run and rotates the other 101 through four daily groups. It checks playlist feeds across all storefronts and refreshes the selected playlist pages on the same rotation.

The crawler publishes chart files to Cloudflare R2. The Next.js app on Vercel loads the first 25 songs per country together so a spin can show a chart immediately. It fetches deeper ranks and individual playlists on demand. Audio previews come from Apple.

GitHub Actions logs whether Sentry accepted the publication check-in. The monitor expects a check-in within 15 hours. [Owner notifications are tracked separately](https://github.com/taewanu/sounds-abroad/issues/263).

## For developers

Sounds Abroad is a solo project built with Next.js, React and TypeScript. React Three Fiber renders the Three.js globe, Zustand holds shared state and Tailwind CSS styles the interface.

Install [pnpm](https://pnpm.io/installation) and run `pnpm install` from the repository root. You can run `pnpm test --run` without chart credentials.

### Run locally

Copy [`.env.example`](.env.example) to `.env.local` and set `CHARTS_BLOB_URL` to the chart file URL. For the protected store, also set `CHARTS_READ_KEY`. For sample data, serve [charts.json](src/lib/__fixtures__/charts.json) on localhost, use its URL and leave the key unset.

Run `pnpm dev` and open [localhost:3000](http://localhost:3000).

### Before opening a PR

Run `pnpm verify` for lint, formatting, type checks, tests and a production build. Keep the chart URL reachable because `pnpm build` prerenders [the charts route](src/app/api/charts/route.ts). Review the diff and its callers with [REVIEW.md](REVIEW.md).

### Other commands

| Task                                              | Command                                                    |
| ------------------------------------------------- | ---------------------------------------------------------- |
| Check the commit serving production               | `pnpm health`                                              |
| Regenerate the country picker's Natural Earth map | `pnpm exec tsx scripts/generate-country-picker-map.ts`     |
| Estimate cache size with sample data              | `pnpm crawl:capacity src/lib/__fixtures__/charts.json 167` |

To estimate production cache size, use a recent chart snapshot and the target number of countries. The estimate includes empty entries, compression, base64 encoding and cache metadata.

## Project guide

- [Roadmap and priorities](https://github.com/taewanu/sounds-abroad/issues/88) · [Release decisions](docs/adr/0005-semver-milestone-versions.md) · [Architecture decisions](docs/adr/README.md)
- [Chart terminology](CONTEXT.md) · [Commentary playbook](docs/commentary-playbook.md)
- [Design tokens](src/app/globals.css) · [Fonts](src/app/fonts/) · [Public assets](public/)
- [Project instructions](AGENTS.md) · [Issue workflow](docs/agents/issue-tracker.md) · [Triage labels](docs/agents/triage-labels.md)
