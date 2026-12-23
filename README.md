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
- `src/lib/categoryClassifier.ts` — keyword classifier used to route a
  contract into the numeric-equivalence path or the text-similarity fallback.
- `src/lib/providers/` — public-feed fetchers for Kalshi and Polymarket.
  Both fully paginate (Kalshi's `cursor`, Polymarket's `offset` — gamma-api
  silently caps a requested `limit` well below what's asked for, so a
  single request undercounts real coverage) and both have normalization
  logic exported separately so it's testable without a network call.
  **Known limitations:**
  - both feeds only give a YES-side quote; neither provides a genuine
    two-sided NO order book, so `noAsk` is left undefined rather than
    approximated. `singleVenueOverround` will not fire on this data until a
    real order-book (CLOB-level) feed is added.
  - Polymarket player-prop markets may live under `/events` or a
    sports-specific grouping this doesn't query yet — a thin player-prop
    count from `/markets` isn't evidence those markets don't exist there.
- `src/lib/categoryClassifier.ts` and `contractSignature.ts` now include
  structured matching for basketball player props (points/rebounds/
  assists/steals/blocks — "LeBron James Over 7.5 Rebounds"), same
  {player+stat, direction, line} extraction approach as the crypto/
  economics/politics numeric matching, for the same reason: "Over 7.5
  Rebounds" and "Over 8.5 Rebounds" share every word but the line.
- `src/lib/runner.ts` — wires both feeds into every strategy that can run
  fully automatically (everything except #3, which needs a caller-supplied
  assertion — see `logicalConsistency.ts`).
- `src/cli.ts` — `npm run scan` runs it: fetches both feeds, runs every
  automatic strategy, prints the report as JSON.
- `src/lib/strategies/` — one file per detection method (see `BACKLOG.md` for
  the full ranked list and status of each).
- `tests/` — one test file per `src/lib` module.

## Running it

```
npm install
npm run scan            # fetch both feeds live and print opportunities
npm run scan -- --fee=0.02   # override the flat taker-fee assumption
npm run verify           # typecheck + full test suite, no network needed
```

Everything `npm run scan` prints is `status: 'candidate'` — detect-and-alert
only. See each strategy module's header comment for exactly what it does
and doesn't verify before you act on anything it surfaces.

## Player-prop markets (`polymarketEventMarkets.ts`)

Confirmed live (2026-12-21, `.github/workflows/polymarket-us-check.yml`, dispatched
against the real API — not guessed): Polymarket's per-player-stat prop
markets (e.g. "Aaron Nesmith Over 1.5 Rebounds?") do not appear in the flat
`/markets` feed under any pagination, and don't appear as their own rows in
the flat `/events` feed either. For a real game
(`nba-ind-lac-2026-12-20`), `GET /markets?slug=nba-ind-lac-2026-12-20`
returned `[]`, while `GET /events?slug=nba-ind-lac-2026-12-20` returned one
event carrying a nested `"markets"` array with dozens of real, individually
tradeable prop contracts. The same run also ruled out a "Polymarket US has
its own API" theory raised by the user pasting a real `polymarket.us`
game page — `gamma-api.polymarket.us`, `data-api.polymarket.us` and
`clob.polymarket.us` all fail to resolve, so `polymarket.us` is a frontend
on the exact same `gamma-api.polymarket.com` backend this repo already
queries.

So `runLiveScan` now does one more thing after fetching both venues'
markets and events: for every Polymarket event discovered in the SPORTS
category, it fetches that event's own `/events?slug=X` response and pulls
out its nested markets (`fetchEventMarketsBatch`, 8 at a time — a bounded
worker pool, not one request per event in a burst, for the same
rate-limit reason `kalshiEvents.ts`'s later-page handling exists). Quotes
already present in the flat feed are not duplicated (deduped by id).
Individual event fetch failures are tolerated — one bad slug or a
rate-limited request drops that one event's props, not the whole scan —
and the count of attempted/failed events and quotes added is reported in
`ScanReport.polymarketEventMarkets`, printed by the CLI.

Kalshi wasn't affected by this gap: its `/markets` feed is already
paginated with no filter, so any Kalshi player-prop markets (if Kalshi
lists any) were already included — the missing-props problem was
Polymarket-specific.

## Live dashboard (`web/`, Netlify)

`web/` is a plain static site, separate from the Claude Artifact dashboard
and from the scanner's own Node/TypeScript code — it exists because an
Artifact's Content-Security-Policy only allows `fetch()` to the artifact's
own origin (confirmed via a real-viewer check that showed an explicit CSP
violation calling an outside host), so the Artifact dashboard can only ever
show a snapshot, refreshed when it's republished. A plain site hosted
outside an Artifact has no such restriction, so this one is genuinely
live: it calls both venues again on every page load and on every refresh.

What it can and can't call directly, verified for real (not guessed) via
`.github/workflows/cors-check.yml` dispatched against the actual APIs:

- **Polymarket** (`gamma-api.polymarket.com`) sent
  `access-control-allow-origin: *` on both a plain `GET` and an `OPTIONS`
  preflight carrying a browser `Origin` header — any web page can call it
  directly. `web/app.js` does, with no backend involved.
- **Kalshi** (`api.elections.kalshi.com`) returned `HTTP 403` with no CORS
  headers at all to the same two requests — it actively refuses a browser
  calling it from another origin, needs-no-API-key or not. A
  server-to-server call is unaffected (this repo's own scanner already
  makes one, hourly, via GitHub Actions), so Kalshi is read through
  `netlify/functions/kalshi.mjs` instead, a small serverless function that
  runs on Netlify's own servers and that `web/app.js` calls same-site.

Layout:
- `web/index.html`, `web/styles.css`, `web/app.js`, `web/classifier.js` —
  the page itself. Visually matches the Claude Artifact dashboard on
  purpose (same dark-terminal design), but every number on it is live.
- `netlify/functions/kalshi.mjs` + `netlify/functions/lib/classifier.mjs` —
  the Kalshi proxy function and its classifier.
- `netlify.toml` — tells Netlify `web/` is the publish directory and
  `netlify/functions` is the functions directory.

**Deliberate scope limit, stated plainly:** this page shows live feed
health, live category coverage, and live discovered events. It does not
reimplement cross-venue arbitrage / single-venue overround / calendar-term
strategy detection in browser JS — that logic stays in
`src/lib/strategies/*.ts`, running on the existing GitHub Actions schedule,
so there is exactly one place anything calls itself an "opportunity"
rather than two copies that could quietly drift apart. The page says this
to whoever's looking at it and links back to the repo's own scan report.

**Why there are two hand-ported classifier copies** (`netlify/functions/lib/classifier.mjs`,
`web/classifier.js`) instead of importing `src/lib/categoryClassifier.ts`:
a Netlify Function bundles independently (esbuild, no shared build step
into this repo's TypeScript), and a browser can't `import` a `.ts` file at
all. Both copies carry a comment saying to update them by hand if the
original changes — small and explicit beats a fragile cross-bundle import.

**What's verified here vs. what needs a real Netlify deploy to verify:**
syntax-checked (`node --check`) and the Kalshi function's pagination and
field-mapping logic exercised against a mocked `fetch`, matching the
already-unit-tested TypeScript originals line for line. What this sandbox
*can't* verify — because its outbound proxy blocks both APIs, same as
everywhere else in this project — is the function actually running on
Netlify's infrastructure and a real browser actually calling both venues
live. That needs deploying `web/` + `netlify/functions/` to an actual
Netlify site (pointing it at this repo, or `netlify deploy`), which needs
your Netlify account — not something this sandbox has credentials for.

## Status

4 of 7 backlog strategies built and tested, wired to live public feeds.
See `BACKLOG.md` for what's built, what's next, and why.

Pagination fixed for both feeds (Kalshi cursor-paginated, Polymarket
offset-paginated with a silently-capped page size) — a live run now sees
~5,600 Kalshi quotes and ~2,000 Polymarket quotes instead of 25/100.

Player-prop (in-game stat) equivalence matching added for SPORTS markets
(points/rebounds/assists/steals/blocks/threes), reusing the same
asset/direction/threshold/unit signature as crypto/economics/finance/
political markets. Not yet confirmed firing on a live opportunity — only
unit-tested so far. Known gap: Polymarket's `/markets` endpoint may
under-cover player-prop markets that live under `/events` or a
sports-specific grouping; not yet investigated.

Added event-level discovery (`src/lib/providers/kalshiEvents.ts`,
`src/lib/providers/polymarketEvents.ts`, `src/lib/eventDiscovery.ts`,
`npm run discover` / `src/cli-events.ts`, `.github/workflows/discover.yml`):
queries both venues' *event*-level listings (one game, one asset-price
milestone, one economic release — not individual markets) and catalogs real
event ids/titles grouped by SPORTS, CRYPTO, and FINANCE ("stocks"). This is
a discovery/catalog tool, not a new strategy — it exists so real event ids
are visible (not just aggregate counts) and as the direct way to chase down
Polymarket's `/events` player-prop coverage gap (go fetch a specific
event's nested markets once you have its real id). Field names for both
venues' event endpoints are best-effort, same honesty caveat as the
market-level feeds: unverified from this sandbox, verified for real only by
the `discover.yml` workflow run.

Added the market↔event category join (`src/lib/eventCategoryJoin.ts`),
wired into `runLiveScan`: the main scan now also fetches both venues'
event-level feeds in parallel with the market-level ones, and any quote
whose own title classified as OTHER gets reclassified using its parent
event's category — exactly the event-level classification the discovery
feed already proved correct (SPORTS=834 there vs SPORTS=247 on the
market-level feed alone, from the same live run). A quote that already has
a specific category is never overridden. `ScanReport.eventJoin` reports
both event feeds' status and how many quotes were actually reclassified,
so this is honest about whether it did anything, not just that it ran.
Both market providers (`kalshi.ts`, `polymarket.ts`) now thread an optional
`eventId` through (`event_ticker`/`series_ticker` for Kalshi, `eventId` or
nested `events[0].id` for Polymarket) so quotes can be joined to events.

The first live run with the event-category join wired in (2026-12-19)
showed both event feeds failing: `Kalshi events=HTTP 429` (rate limited —
caused by fetching Kalshi's markets and events feeds concurrently, doubling
peak request rate to one host) and `Polymarket events=HTTP 422` on a later
pagination page (plausible once deep offset pagination outruns the venue's
constantly-changing total event count). Both event providers' fetch
functions discarded ALL already-fetched pages on any single page's HTTP
failure — a real bug independent of the rate limit. Fixed by: (1)
sequencing each venue's own two feeds instead of fetching all four with one
Promise.all (the two venues still run in parallel with each other), and
(2) treating a non-first-page HTTP failure as "stop pagination here" rather
than throwing away everything collected so far — only a first-page failure
is treated as a real feed outage.

`categoryClassifier.ts` was under-matching real sports/politics/etc.
markets whose title has no domain keyword at all (a plain moneyline market
like "Lakers vs. Celtics — Who wins?" has no league or stat word in it) —
a live run on 2026-12-19 showed `OTHER=6378` vastly outnumbering
`SPORTS=251`. Fixed by also checking the venue's own per-market
category/tag field (Kalshi's/Polymarket's `category`, already passed in
but only matched against title keywords before) against a second,
deliberately more generic word list, used only as a fallback when the
title itself gives no keyword match — kept separate from the title-keyword
list on purpose, since a bare word like "tech" or "sports" is safe against
a short venue label but would misfire against free text (e.g. "Georgia
Tech" as a college-sports subject).

A live run on 2026-12-19 surfaced a real `calendar-term-structure` false
positive: two Polymarket Bitcoin contracts phrased "above $46,000 on
December 19" vs "...on December 20" are independent point-in-time
snapshots, not a cumulative barrier — a probability drop between them is
not necessarily mispricing. Fixed by requiring explicit "by <date>"
(barrier) phrasing on both legs and rejecting "on <month>" (snapshot)
phrasing; see the header comment in
`src/lib/strategies/calendarTermStructure.ts` for the full reasoning.
