# Token Radar v6

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?ref=8tc4hwe6&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/ryukaa853/token-radar-01-v6/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?ref=8tc4hwe6&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/ryukaa853/token-radar-01-v6/reward.svg)](https://make.fun/bounty/token-radar-01?ref=8tc4hwe6&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Every pre-token protocol, ranked by what its launch would be worth — with a
farm plan for each one.

## What it is

`main.ts` (Node 22, standard library only) reads the sealed snapshot at
`/input/snapshot.json`, fits the value model on the protocols whose token
already trades, ranks every pre-token protocol that passes the launch screen,
and writes `board.json`, `data.js`, the dashboard and the dossier into the
output directory.

## The model

```
log(implied value) = 6.9646 + 0.5223 x log(TVL) + category effect
```

- Fitted on the **128 comparables** (traded protocols with a known market
  cap). The slope is 0.52: value grows with the square root of TVL, not in
  proportion to it — a flat mcap/TVL multiple overvalues the giants about
  sixfold (Sentora Curator: $97M fitted vs $590M flat).
- Each category gets its own effect, shrunk toward the universe median
  (prior weight 8; categories with fewer than 3 comparables take the
  universe effect). Fitted multiples are winsorized to [0.02, 5]; 0 clamp
  hits on this snapshot.
- **Leave-one-out, same 128 comparables: median error 1.332 log points,
  against 1.641 for a flat per-category multiple** — about 19% closer to
  the truth.
- Seven-day growth (r = -0.15) and years tracked (r = -0.00) were tested
  the same way and do **not** move the multiple, so they are shown on every
  row as signals — momentum and runway — and shape the farm plan's urgency,
  never the dollar value. The dashboard says this plainly.

## The board

- **198 rows**: every pre-token protocol that passes the launch screen
  (not a wrapped, staked or bridged product of a traded token, not a
  versioned copy, not an exchange's own product). The house watchlist is
  covered **40/40**. Another 144 pre-token protocols fail the screen and
  are listed on the dashboard as "also tracked", with the reason each one
  is out — nothing is silently dropped.
- Every row carries a 6-step farm plan. Each step names its cost and its
  time (1,188/1,188 steps carry both); costs are gas estimates per chain at
  November 2026 levels, routed to the protocol's cheapest chain, and the
  capital deployed is never counted as a cost. Each row also carries a
  one-off budget, a weekly upkeep cost and a suggested horizon (6–12
  weeks by category).

## The dashboard

`dashboard/` (index.html + app.css + app.js, 22,105 bytes — fits whole in
the dossier's 65,536-byte text cap): KPI strip, model explainer with the
fitted equation and per-category multiples, sortable/filterable board,
detail view per protocol with its farm plan, the 128-comparable table
(fitted vs actual market cap), and the screened-out list. No network:
the data ships in `data.js` beside the page.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json>
```

Two runs write byte-identical `board.json`, `data.js` and `dossier.json`
(verified: sha256 identical across runs).

## Check it

`../token-radar-01-v6-work/gatecheck.mjs` implements the competition's
seven gate rows from RULES.txt plus the dashboard-source size note:

```sh
node ../token-radar-01-v6-work/gatecheck.mjs out <snapshot.json>
# GATE 7/7 PASS
```

Screenshots (`screenshots/`, 1440x900 PNG) are real renders of this
dashboard via Playwright Chromium: the board, a protocol detail view,
and the watchlist-filtered board.

## Files

- `main.ts` — entrypoint: read snapshot, fit, rank, write outputs, dossier
- `lib/model.ts` — launch screen, log-log fit, leave-one-out, ranking
- `lib/farm.ts` — gas table, category farm-plan templates, budgets
- `vendor/makefun-board.ts` — the kit's dossier library, byte for byte
- `dashboard/` — the page (index.html, app.css, app.js)
- `screenshots/` — the three real renders
