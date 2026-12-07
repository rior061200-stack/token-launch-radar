[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/rior061200-stack/token-launch-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/rior061200-stack/token-launch-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Bounty: https://make.fun/bounty/token-radar-01

# Token Launch Radar

A radar for pre-token protocols, ranked by implied value. It reads a sealed
snapshot of the protocol universe (DefiLlama data, fetched once by the house),
scores every protocol that records no token, and renders a dashboard a reader
can sort, filter and inspect protocol by protocol.

## What it does

- **Board:** 198 pre-token protocols ranked by implied value — all 40 of the
  snapshot's watchlist plus 158 early finds below the watchlist floor.
  Bridges, wrapped and staked products of tokens that already trade are kept
  out: WBTC is Bitcoin on Ethereum, not a protocol waiting on a launch.
- **Value model (radar-2):** `implied = TVL × category_multiple × growth ×
  maturity × chain`. The category multiple is calibrated from the snapshot
  itself at run time: the median market-cap-to-TVL ratio of that category's
  live-token protocols (at least 3 comparables), falling back to the global
  median (0.236). Growth is the clamped 7-day TVL change with a young-momentum
  term and a decline penalty; maturity rewards a longer run with no token;
  chain breadth adds up to 10%. No protocol name is ever special-cased.
- **Farm plans:** every row carries 6 concrete steps with cost and time,
  derived from the protocol's category, chains, TVL and age.
- **Dashboard:** static page, no network. Sortable and filterable board,
  a detail view per protocol (snapshot figures, model breakdown, farm plan),
  a methodology section with the calibration table, and a separate view of
  live-token protocols at market value, never ranked.

## Run it

Node.js 22.18 or later, standard library only, nothing to install:

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json|directory>
```

The program reads the snapshot, writes the ranked board to
`out/board.json`, the dashboard's data to `out/data.js`, copies
`dashboard/` and `screenshots/` to `out/`, and writes `out/dossier.json`.
Two runs write byte-identical output.

## Layout

- `main.ts` — entrypoint: reads the snapshot, writes the board, data,
  dashboard, screenshots and dossier.
- `lib/model.ts` — the value model, farm plans and board validation.
- `dashboard/` — the static page (`index.html`, `app.css`, `app.js`).
- `screenshots/` — board, protocol detail and filtered views of the dashboard.
- `vendor/makefun-board.ts` — make.fun's dossier library (vendored from the kit).

## License

MIT — see `LICENSE`.
