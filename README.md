<div align="center">

# Sounds Abroad

Spin a globe, land on a country, hear what's trending there.

[soundsabroad.app](https://soundsabroad.app)

<img src="docs/media/hero.png" alt="Sounds Abroad: South Korea selected, showing its trending tracks" width="300" />
<img src="docs/media/playing.png" alt="Sounds Abroad: a Korean track playing, with the now-playing bar" width="300" />

</div>

---

## What it does

Travel through other countries' music. Spin the globe, pick a country, and you get its current top tracks, pulled from Apple's charts. Each country also has one "gem": a local favorite, sometimes with a short note on why it caught on. Preview a track in place, or open it in Spotify or Apple Music.

First-time visitors get a short gesture tour instead of written instructions.

## How it was built

A solo project, built mostly with Claude Code. A few specifics:

- Charts refresh about four times a day: a Cloudflare Worker starts a GitHub Actions crawl, which reads Apple's public charts and publishes the files the site reads. Sentry alerts when the charts go stale.
- The globe is real 3D (react-three-fiber), not a map image; each country is a selectable geographic feature.
- Decisions are written down as they happen, in `docs/adr/`, rather than reconstructed after.

## Tech

Next.js 16 (App Router) · React 19 · react-three-fiber / three · topojson-client · zustand · Tailwind CSS v4 · Vercel · Sentry.

---

## For developers

Install [pnpm](https://pnpm.io/installation); it switches to the version in `packageManager` and runs every script on the Node that `devEngines.runtime` pins, so no separate Node install is needed. Copy [`.env.example`](.env.example) to `.env.local` for the configuration it lists.

```bash
pnpm install
pnpm dev        # dev server on http://localhost:3000
pnpm build      # production build
pnpm lint
pnpm format
pnpm typecheck
pnpm test
pnpm health     # the commit production is serving
pnpm crawl:capacity <local-charts.json> 166  # estimate the Next.js cache entry from a local snapshot
```

`crawl:capacity` counts country entries, including empty or failed entries. The current
body size is measured after parsing and compacting the local JSON, not from an HTTP
response. Both cache entry sizes are estimates; the projection scales the snapshot's
average and does not predict the size or availability of new charts.

Regenerate the drawer's Natural Earth map with `pnpm exec tsx scripts/generate-country-picker-map.ts`.

The pre-commit hook (Vite+ `vp staged`) formats and lints the staged files, then typechecks the whole project. Lint and format rules live in `vite.config.ts`.

### Where to look

- Design system: tokens in [`src/app/globals.css`](src/app/globals.css), self-hosted fonts in [`src/app/fonts/`](src/app/fonts/), brand assets in [`public/`](public/)
- Architecture Decision Records: [`docs/adr/`](docs/adr)
- Release history: annotated git tags (`git tag --list`)
- Issues: GitHub Issues (`gh issue list`)
- Agent notes: [`AGENTS.md`](AGENTS.md) (served as `CLAUDE.md` via symlink)
- Agent configuration: [`docs/agents/`](docs/agents) (issue tracker, triage labels, domain notes)
