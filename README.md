# Edgeforce Claude

A clean-slate cross-venue prediction-market scanner for Kalshi and Polymarket
(and other venues as they're added). Goal: surface every structurally
profitable, automatable edge type, not just classic same-contract arbitrage.

## Design principles

- **Detect-and-alert only.** Nothing here places an order. Every quote type and
  detection result is tagged `analyticsOnly: true, executionEnabled: false`,
  and that is load-bearing, not decorative — a strategy module is not "done"
  until it carries those flags through to its output.
- **Never overclaim equivalence.** Two contracts on different venues are only
  ever a "candidate" pair until wording, expiry, resolution source, fees and
  settlement rules are independently verified. See
  `src/lib/contractSignature.ts` for why text similarity alone is not enough
  for numeric-threshold markets (crypto prices, economic indicators, vote
  shares) and how structured extraction catches the false positives that
  word-overlap matching misses.
- **Every strategy is honest about its assumptions.** Fee models, depth
  models and tolerance thresholds are explicit, named constants — never
  buried magic numbers — so a wrong assumption is easy to find and fix.
- **Tested before trusted.** Every module ships with `node:test` unit tests
  covering both the happy path and the specific false-positive/false-negative
  cases it exists to prevent.

## Layout

- `src/lib/types.ts` — shared venue/quote/opportunity types.
- `src/lib/contractSignature.ts` — structured numeric-threshold extraction
  (asset, direction, threshold, unit) plus a text-similarity fallback, used to
  decide whether two quotes from different venues are the same contract.
- `src/lib/strategies/` — one file per detection method (see `BACKLOG.md` for
  the full ranked list and status of each).
- `tests/` — one test file per `src/lib` module.

## Status

Early scaffold. See `BACKLOG.md` for what's built, what's next, and why.
