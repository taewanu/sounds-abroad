<div align="center">

# Sounds Abroad

Spin the globe and hear what's charting in 167 countries and territories.

[Explore Sounds Abroad](https://soundsabroad.app)

<img src="docs/media/hero.png" alt="Thailand at rest on the globe above its Top Songs chart and Local Gem" width="300" />
<img src="docs/media/drag.png" alt="Thailand magnified during a slow drag, with Laos and Cambodia still in view" width="300" />

_Drag the globe until Thailand comes into focus. Release to open [Thailand’s chart](https://soundsabroad.app/c/th), then play the Local Gem._

</div>

## Find a song

- **Pick a place.** Drag slowly and release on the country named at the centre. Flick to discover somewhere else, click a country with a mouse, or open the country picker to search by name or filter by region.
- **Compare charts.** Top Songs shows up to 100 tracks. Switch from **Most played** to **Only here** to find songs that appear on just one country's songs chart. Local Apple Music playlists have their own tabs where available.
- **Listen.** Start with the **Local Gem** or play any available preview. Some songs include a sourced note on why they're charting. Open a song in Apple Music or follow its Spotify link, which falls back to search when an exact match is unavailable.

## How charts reach the globe

A [Cloudflare Worker](workers/crawl-trigger/README.md) starts the [crawl workflow](.github/workflows/cron-crawl.yml) four times a day. [The crawl plan](scripts/crawl/market-plan.ts) refreshes 66 storefronts on every run and rotates the other 101 through four daily groups. It checks playlist feeds across all storefronts and refreshes the selected playlist pages on the same rotation.

The crawler publishes chart files to Cloudflare R2. The Next.js app on Vercel loads the first 25 songs per country together so a spin can show a chart immediately. It fetches deeper ranks and individual playlists on demand. Audio previews come from Apple.

GitHub Actions logs whether Sentry accepted the publication check-in. The monitor expects a check-in within 15 hours. [Owner notifications are tracked separately](https://github.com/taewanu/sounds-abroad/issues/263).

## For developers

Sounds Abroad is a solo project built with Next.js, React and TypeScript. React Three Fiber renders the Three.js globe, Zustand holds shared state and Tailwind CSS styles the interface.

Install [pnpm](https://pnpm.io/installation) and run `pnpm install` from the repository root. Use pnpm for all scripts so they run on the runtime declared in [package.json](package.json).

### Choose a chart source

The app, `pnpm build` and `pnpm verify` need a reachable `CHARTS_BLOB_URL`. The production build prerenders [the charts route](src/app/api/charts/route.ts). It does not start a crawl or load test fixtures automatically.

**Local sample.** Run this command from the repository root in a separate terminal. It serves the [sample chart file](src/lib/__fixtures__/charts.json) on this machine only. The sample covers three countries and omits deeper ranks, playlists and the initial catalog. Expect `Initial charts unavailable. Using published charts only.` when the app falls back to the sample.

```bash
pnpm exec node -e '
const data = require("node:fs").readFileSync("src/lib/__fixtures__/charts.json")
require("node:http").createServer((req, res) => {
  if (req.url === "/charts.json") res.end(data)
  else res.writeHead(404).end()
}).listen(3677, "127.0.0.1")
'
```

Keep the server running and use the following commands in another terminal. Leave `CHARTS_READ_KEY` unset for the local sample.

```bash
export CHARTS_BLOB_URL=http://127.0.0.1:3677/charts.json
pnpm dev
```

**Protected store.** Copy [`.env.example`](.env.example) to `.env.local` and set `CHARTS_BLOB_URL` to the published chart file URL and `CHARTS_READ_KEY` to its read key. Start a fresh terminal without the local URL override and run `pnpm dev`.

### Check your changes

Open [localhost:3000](http://localhost:3000). Stop the dev server before running the production build in the same checkout. Before opening a PR, run `pnpm verify` for lint, formatting checks, type checking, tests and a production build. The [pre-commit hook](.vite-hooks/pre-commit) formats and lints staged files and runs the type checker. Review the diff and its callers with [REVIEW.md](REVIEW.md).

| Task                                              | Command                                                    |
| ------------------------------------------------- | ---------------------------------------------------------- |
| Run tests once                                    | `pnpm test --run`                                          |
| Check the commit serving production               | `pnpm health`                                              |
| Regenerate the country picker's Natural Earth map | `pnpm exec tsx scripts/generate-country-picker-map.ts`     |
| Estimate cache size with sample data              | `pnpm crawl:capacity src/lib/__fixtures__/charts.json 167` |

For a capacity check, replace the fixture path with a recent local charts snapshot and the last argument with the target number of country entries. The estimate counts empty entries and includes the gzip-compressed, base64-encoded payload and cache metadata. The fixture demonstrates the command and cannot predict production size.

## Project guide

- [Roadmap and priorities](https://github.com/taewanu/sounds-abroad/issues/88) · [Release decisions](docs/adr/0005-semver-milestone-versions.md) · [Architecture decisions](docs/adr/README.md)
- [Chart terminology](CONTEXT.md) · [Commentary playbook](docs/commentary-playbook.md)
- [Design tokens](src/app/globals.css) · [Fonts](src/app/fonts/) · [Public assets](public/)
- [Project instructions](AGENTS.md) · [Issue workflow](docs/agents/issue-tracker.md) · [Triage labels](docs/agents/triage-labels.md)
