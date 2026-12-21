<div align="center">

# Sounds Abroad

Spin the globe and hear what's charting in 167 countries and territories.

[Explore Sounds Abroad](https://soundsabroad.app)

<img src="docs/media/hero.png" alt="South Korea on the globe above its Top Songs chart and Local Gem" width="300" />
<img src="docs/media/picker.png" alt="Country picker with Asia highlighted on the map and the list filtered by region" width="300" />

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

Install [pnpm](https://pnpm.io/installation) and run commands through it so the project uses the runtime declared in [package.json](package.json). Copy [`.env.example`](.env.example) to `.env.local`. For live charts, configure `CHARTS_BLOB_URL` and the read key `CHARTS_READ_KEY` for the protected store. Running the site does not require publishing a crawl.

```bash
pnpm install
pnpm dev
```

Open [localhost:3000](http://localhost:3000). Before opening a PR, run `pnpm verify` for lint, formatting checks, type checking, tests and a production build. The [pre-commit hook](.vite-hooks/pre-commit) formats and lints staged files and runs the type checker. Review the diff and its callers with [REVIEW.md](REVIEW.md).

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
