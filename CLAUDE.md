# CLAUDE.md

Baku Breeze is an explorable 3D Baku in the browser (three.js + Vite + TypeScript). The goal, first build area, roadmap, rules, and notes on how each part is built are in docs/CONTEXT.md. Read it before starting any task. README.md stays a short, personal page: put technical detail in docs/CONTEXT.md, not there.

## How to work

- One milestone, or one clearly scoped task, per branch and pull request. Base new work on `main`.
- `production` is the live site at https://baku.tmalikov.com: every push to it deploys. Only move it to `main` when the owner says to deploy. The owner merges after looking at the result in a browser, so wait for the previous milestone's PR to be merged before starting the next one unless told otherwise.
- In each PR, include what changed, a screenshot of the result if you can capture one, how to review it (`npm install && npm run dev`, then what to look at), and what you'd do next.
- Tick the milestone's checkbox in docs/CONTEXT.md in the same PR.
- Make small technical decisions yourself and note them in the PR. Ask first about anything that changes how the city looks (style direction, palette, which landmarks come first) or adds a heavy dependency.

## Commands

- `npm install`
- `npm run dev`: local dev server
- `npm run build`: production build. It must pass, along with the TypeScript check, before every PR.
- `npm run data:fetch`: fetch OSM data and elevation tiles into `data/raw/` (skipped if present; `-- --force` refreshes), then process them
- `npm run data:process`: reprocess `data/raw/` into `public/data/` (city JSON with facade styles and Old City infill houses, landmark JSON, props JSON with trees, lamps, benches and fountains, and terrain heightfield)

## Conventions

- TypeScript in strict mode. Keep modules small: `src/world/` (terrain, buildings, roads, water), `src/player/` (controls and vehicles), `src/render/` (lighting, sky, post-processing), `src/data/` (loaders).
- Import three.js addons from `three/addons/...`.
- World space is in meters with Y up and the origin at the Maiden Tower (40.3661, 49.8372). +X is east and -Z is north. A local tangent-plane projection is accurate enough at this scale.
- Raw downloads go in `data/raw/`, which is gitignored. Processed output goes in `public/data/` and is committed, so keep it compact.
- Aim for smooth frame rates on a recent laptop at default settings: merge static geometry, instance repeated props, and avoid allocating every frame.

## Hard rules

- Never use Google Maps, Google Earth, or Street View content in any form.
- Every outside asset goes in CREDITS.md with its source URL and license before it's committed. If the license is unclear, don't use it. The one exception: the owner chose (2026-12-18) to use the DriveAtBaku map for the district along the Baku City Circuit, round Government House and the Old City (see its CREDITS.md entry), taking responsibility for it.
- Keep the "© OpenStreetMap contributors" attribution in the app. The owner chose (2026-12-17) to show it behind the ⓘ button in the bottom-right corner, as small text on click; never remove it from the app.
- If a network request is blocked in a cloud session, stop and ask the owner to add the domain to the environment's allowed domains. Don't work around it.
