[![make.fun](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/firalistya89-art/Token-radar/rank.svg)](https://make.fun/bounty/token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/firalistya89-art/Token-radar/reward.svg)](https://make.fun/bounty/token-radar-01)

# Token Radar

A token launch radar: every pre-token DeFi protocol, ranked by the implied value its token would carry if it launched at the market's own multiples — with a concrete farm plan for each one.

Built for the make.fun bounty **token-radar-01** ("Build the best token launch radar", $1,325 USDC). The program reads the sealed DefiLlama snapshot, scores the board, and writes a static dashboard a reader can use with no network.

## The board

- **198 rows** ranked by implied value: all **40 watchlist** protocols, plus 158 more pre-token protocols below the $50M floor.
- **758 protocols reconciled**: 198 ranked + 416 live-token (already have a token, shown at market value) + 144 pre-token set aside — every excluded protocol is listed with its reason in the Audit tab.
- Top of the board: Steakhouse Financial ($25.9M implied), Sentora Curator ($23.4M), Veda ($22.5M), Gauntlet ($18.9M), USDD ($16.9M).
- Farm verdicts: 6 FARM / 164 THIN / 28 SKIP — netted at the P10 of each row's value range, the low end, not the point estimate.

## The model (m1)

**Implied value = curve-implied market cap × launch odds.**

- **Curve** — fitted on the snapshot's own live-token protocols (118 comparables: market cap > 0, TVL > 0, exchanges and versioned pools excluded):
  `log(mcap) = 7.9295 + 0.4617 · log(TVL)`, R² 0.144, residual SD 2.01 log units.
  A log-log line beat a quadratic and category medians on leave-one-out and a random-half split, so the line is the curve.
- **Launch odds** — a 50/50 blend of a shrunk category×age cohort table and a logistic regression on log TVL, log age, 7-day growth and log chains (weights −0.074, +0.205, +0.635, −0.282, +0.068). Cohort: 532 dated protocols, token rate 49.2%; age-bucket rates 25% (0–180d), 36% (180–365d), 36% (365–730d), 56% (730–1100d), 82% (1100d+).
- **Why no extra terms** — a two-blind term test (add to the curve, and remove from the full model, on both leave-one-out and walk-forward, 0.01 margin) rejected growth, maturity, log chains and category as curve terms. They reach the ranking through the launch odds instead. Same conclusion, fitted from this snapshot's own numbers.
- **Uncertainty** — conformal 80% intervals (blind coverage 86.4%) and bootstrap p10–p90 rank and value ranges from 200 seeded refits, on every row.
- **Set aside, not ranked** — exchanges (they trade at different multiples), wrapped / staked / bridged products of tokens that already trade, and versioned pools. Ranking them would price the same token twice.

## Validation (all on the dashboard, Validation tab)

| Check | Result |
|---|---|
| Curve, leave-one-out median \|log error\| | 1.202 (34.8% within 2×) |
| Curve, random-half split | 1.037 |
| Curve, walk-forward, median of 5 folds | 0.994 |
| Odds blend, LOO Brier / log loss | 0.2122 / 0.6151 (table 0.2162 / 0.6251, logistic 0.2229 / 0.6440) |
| Odds blend, time split Brier / log loss | 0.2222 / 0.6365 (table 0.2856 / 0.7684) |
| Odds blend, 5-fold CV Brier / log loss | 0.2151 / 0.6206 |
| Conformal 80% intervals, blind coverage | 86.4% |

The dashboard's Validation tab also recomputes a sample of implied values in the browser and checks ranks, order, watchlist coverage, farm-step lengths and the 758-protocol reconciliation — PASS/FAIL, live.

## Farm plans

Each row carries six steps built from its own record: the action follows its category, capital follows its TVL tier ($250 ≥ $5B, $150 ≥ $1B, $100 ≥ $100M, $50 below), the hold follows its age (60d under 180d old, 45d under a year, 30d otherwise). Gas is per-chain (Ethereum $3.00, Bitcoin $1.50, Solana $0.01, Base $0.05, Arbitrum $0.10, Optimism $0.05, Polygon $0.02, Binance $0.10, Avalanche $0.20, Sui $0.01, Aptos $0.01, default $0.50) times 2 setup + weekly + 1 exit transactions. Gas figures are documented estimates, not quotes.

The Planner tab turns a budget and hours/week into a greedy plan by expected value per dollar of farm cost, skipping every SKIP.

## How to run

Node 22.18 or later (local Node here is 24.22.1; the grader runs 22.23.4). Standard library only; no install step.

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json>
```

- `--input` takes the snapshot file or the directory holding it (default `/input`, the sealed mount at grading time).
- `--output` (or `MAKEFUN_OUTPUT_DIR`, default `/output`) takes the output directory.
- Writes `board.json`, `data.js`, `dashboard/`, `screenshots/` and `dossier.json` (last, via the vendored `buildDossier`).
- Runtime ≈ 2 s. Two runs write byte-identical outputs (seeded PRNG everywhere; no clock, no network, no environment read).

## Data

The program was built and run against the sealed snapshot from the bounty kit: `input/snapshot.json` as of **2026-11-14** (DefiLlama `https://api.llama.fi/protocols`, fetched 2026-11-14T01:18:33.201Z), 758 protocols at TVL ≥ $5M, floor $50M, 40 watchlist slugs. The sealed file is **not** shipped in this repository — at grading time the grader mounts it at `/input/snapshot.json`. To run locally, pass the kit's snapshot with `--input`.

## Layout

```
main.ts                 entrypoint: reads the snapshot, writes /output
lib/model.ts            the whole model: curve, odds, conformal, bootstrap, farm plans, board
vendor/makefun-board.ts the kit's dossier library, byte for byte
dashboard/              static page: index.html, app.css, app.js (no network, no framework)
screenshots/            board.png, detail.png, filtered.png (1440×900)
out/                    generated output (not committed)
```

## Disclaimer

Implied value is this entry's own claim, fitted from the snapshot's own live-token protocols — it is not a price, a forecast or investment advice. A protocol the snapshot records as having no token may still have one. Nothing here is investment advice.
