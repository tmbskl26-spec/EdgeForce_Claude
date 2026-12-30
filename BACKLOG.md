# Backlog: cross-venue prediction-market edge types

Ranked roughly by (expected value) × (how mechanical/low-risk it is to detect
correctly). "Built" means a `src/lib/strategies/*.ts` module with tests
exists; everything else is a plan, not a promise of profitability — every
one of these still needs real order-book depth and real fees to size a
position, which this scanner surfaces but never acts on itself.

## 1. Cross-venue same-contract arbitrage — **BUILT**
Same bet priced inconsistently on Kalshi vs. Polymarket: buy YES on the venue
quoting it cheap, buy the equivalent NO on the other venue, lock in a
spread regardless of outcome. The entire difficulty is contract-equivalence
(see `contractSignature.ts`) and fee/depth-aware sizing, not the arbitrage
math itself, which is one line. Lowest risk, most mechanical, built first.
`src/lib/strategies/crossVenueArbitrage.ts`.

## 2. Single-venue overround/underround scalping — **BUILT**
Within one venue's own order book, YES-ask + NO-ask summing to meaningfully
less than 1 (after fees) is a standalone arbitrage with no cross-venue
matching risk at all — pure order-book math. Lower edge size than #1 usually,
but zero contract-equivalence risk.
`src/lib/strategies/singleVenueOverround.ts`.

## 3. Logical/combinatorial consistency violations — **BUILT**
Related markets within or across venues that are logically constrained
relative to each other (e.g. "wins the primary" must have probability >=
"wins the general" when nomination is required; a field of candidates'
win-probabilities must sum to ~1) sometimes get priced inconsistently
because they're traded as separate markets. Deliberately does NOT try to
auto-detect which contracts are related — that's an entity-resolution
problem title text can't answer reliably, and getting it wrong manufactures
fake opportunities (a missed candidate makes a real field look
underpriced). Instead it takes the relationship as an explicit,
caller-supplied assertion (which two contracts, which bound, why it holds)
and only checks whether quoted prices actually respect it; every result's
`reason` says plainly that the asserted relationship itself still needs
independent confirmation.
`src/lib/strategies/logicalConsistency.ts` — implication bound
(`evaluateImplicationBound`) plus exhaustive mutually-exclusive group
under/overround (`evaluateExhaustiveGroupUnderround`/`Overround`).

## 4. Calendar/resolution-date term-structure arbitrage — **BUILT**
The same question at different horizons (e.g. "BTC above $100k by Dec 31"
vs. "by Jan 31") has a monotonic probability relationship — the later date
can never be priced lower than the earlier one, since the later contract's
resolving event is a superset of the earlier one's. Built on the same
numeric-signature extraction as #1, comparing expiry instead of requiring it
to match; RANGE contracts are excluded since they aren't monotonic in time.
Works within one venue or across two — unlike #1, it doesn't need
`equivalentContractPair`'s cross-venue equivalence check, since it's
explicitly comparing two *different* (but logically related) contracts.
`src/lib/strategies/calendarTermStructure.ts`.

## 5. Stale-quote / latency reaction edges
Thin-liquidity markets whose quote lags a fast-moving *public* information
event (a data release, a news wire) for longer than it takes to read and
react. Legitimate (not insider trading) but needs a real-time news/data feed
and a latency budget model, which is a materially bigger lift than 1–4 and
depends on infrastructure this clean-slate repo doesn't have yet. Lowest
priority until the above are solid.

## 6. Maker-rebate / passive liquidity provision
Kalshi and Polymarket both have maker-incentive programs at times; providing
passive two-sided liquidity around fair value can be profitable independent
of any cross-venue signal. This is a different risk profile (inventory risk,
adverse selection) from everything else here and deserves its own careful
treatment later — flagged, not scoped yet.

## 7. Settlement/resolution-source divergence
Two venues occasionally resolve the "same" question from different official
data sources that can diverge at the margin (e.g. different weather station,
different vote-certification timing). This is the highest-risk category —
it shades into disputes about what "equivalent" even means — and will only
be built with explicit, conservative guardrails once 1–4 are mature.

## 8. Player-prop volatility paper trading — **BUILT (v1)**
Directional, not structural-arb: a player-prop contract's price swinging
hard during a live game (reported live by the user, 2026-12-22 — a Kalshi
assist market bouncing 46%↔96% several times) is a different kind of edge
than #1–#4, and needed its own live-game-to-market matching first
(`src/lib/providers/liveGameMatcher.ts` — Kalshi needs no matching step,
its own ticker already embeds date+teams; Polymarket needs the right
US-Eastern date and four confirmed team-code aliases). `propVolatility.ts`
tracks price history per prop contract and flags a >=20pt swing;
`paperTrading.ts` opens a flat-stake ($100), fully simulated YES bet per
flagged swing and marks it to market until it settles or vanishes from the
feed. No real money, no venue credentials, nothing executable — see
README's "Paper trading" section. v1 scope is deliberately narrow (flat
stake, player props only); real execution is a separate, much bigger
decision not yet made.
`src/lib/providers/liveGameMatcher.ts`, `src/lib/propVolatility.ts`,
`src/lib/paperTrading.ts`, `src/paperTradeCli.ts`.

**Real bug found and fixed (2026-12-26): this feature had never actually
tracked a real player prop.** User reported seeing an empty "Paper trading"
panel on the dashboard. Investigated live against a real scan report:
`data/prop-price-history.json` had 31 tracked entries — every single one a
misclassified Polymarket finance/crypto/politics question, zero real
player props. `isPlayerPropTitle`'s threshold check (`THRESHOLD_PATTERN =
/\d/`, any bare digit) combined with its generic "two capitalized words at
the start" name heuristic was matching ordinary questions like "Will
Bitcoin hit $150k by December 31, 2026?" and "Jerome Powell out from Fed
Board by December 31?" ("hit"/"hits?" and "Board"/"boards?" collided with
the stat-keyword list). **Fix:** tightened the threshold check to the
specific "Over N", "Under N" or "N+" phrasing real player-prop titles
actually use (`propVolatility.ts`) — confirmed against the real scan data
that this alone eliminates every false positive found, with no change
needed to the stat-keyword list or name heuristic.

**Correction (2026-12-27): the "Kalshi has zero standalone player props"
conclusion above was wrong — it was this project's own fetch-depth gap,
not a fact about Kalshi's inventory.** Two independent external AI
reviewers in the user's multi-AI research collaboration doc (Gemini and
ChatGPT/"Lt. Dan") reported live standalone (non-combo) Kalshi
player-prop series with real two-sided quotes, found simply by querying
`series_ticker=` directly instead of relying on the broad `/markets`
feed. Checked for real (`.github/workflows/kalshi-player-prop-fields-check.yml`,
run 2026-12-27): confirmed live — e.g. `KXNBAPTS-26DEC27MINGSW-MINADOSUNMU13-30`,
title `"Ayo Dosunmu: 30+ points"`, `yes_bid_dollars: "0.0600"`,
`yes_ask_dollars: "0.0900"`. This is the **exact same blind spot already
diagnosed and fixed for the 15-minute crypto-strike series** (see #9):
the broad paginated feed's own 2026-12-26 analysis never reached these
either, and the code behind the original "zero standalone props" finding
never queried these series_tickers directly — it only checked whatever
the broad feed happened to include, same as the crypto case. Fixed the
same way: `fetchKalshiMarketsBySeries()` is now also called for
`PLAYER_PROP_SERIES_TICKERS` (`KXNBAPTS`, `KXNBAREB`, `KXNBAAST`,
`KXNBA3PT`, `KXNFLPASSYDS` — see `propVolatility.ts`), wired into
`runner.ts`'s live scan alongside the crypto-strike series. The real
title format (`"<Player Name>: N+ <stat>"`) already passes
`isPlayerPropTitle()` unchanged — no classifier change was needed, only
fetching these series at all. `KXMVECROSSCATEGORY` combo markets remain
separately out of scope (and out of bounds per the user's own standing
non-negotiable: no parlays/SGPs/combos).

**Confirmed live end-to-end (2026-12-27) after two follow-up fixes:**
the first live run after wiring these in got every one of the 5 series
HTTP 429'd (see `fetchKalshiMarketsBySeries`'s header in `kalshi.ts` for
the full story — it took two separate fixes, cutting the per-series
request count and then spacing requests out in time, to actually stop
it), then a clean run returned real quotes: feed `"Kalshi player-prop
series"` ok, 2,147 quotes. Along the way also found and fixed two
smaller real bugs these live quotes exposed that hadn't shown up before:
(1) `categoryClassifier.ts` filed every one of these under `OTHER`, not
`SPORTS` — "points"/"yards" alone are too generic to add as bare
category keywords (would misfile "Dow gains 200 points"), so this is
scoped to the exact "N+ `<stat>`" phrasing real titles use; (2)
`contractTitle()` in `kalshi.ts` was joining `title` and `yes_sub_title`
into a doubled string ("Ayo Dosunmu: 30+ points — Ayo Dosunmu: 30+")
since `yes_sub_title` is a shorter prefix of `title`, not an exact
duplicate — now drops a part that's a strict prefix of another kept
part. Not yet separately confirmed that these new quotes are actually
accumulating correctly in `prop-price-history.json` across runs (should
happen automatically via the existing `paperTradeCli.ts` pipeline, but
hasn't been explicitly checked run-over-run).

## 9. Crypto strike-mispricing (Kalshi's 15-minute markets) — **BUILT (v1)**
A different category entirely from 1–8: Kalshi's `KXBTC15M`/`KXETH15M`/
`KXXRP15M`/`KXSOL15M` markets (user pointed these out from `pro.kalshi.com`'s
own screener, 2026-12-25, showing real volume — $482M/24h on BTC alone) each
open with a reference price (`floor_strike`/`cap_strike`) and resolve Yes if
the price 15 minutes later is at least that reference. Confirmed live via
raw Kalshi API fields
(`.github/workflows/kalshi-crypto-strike-fields-check.yml`) that settlement
is CF Benchmarks' BRTI (a 60-second trailing average before close), **not**
a plain exchange spot price — so `cryptoSpot.ts`'s CoinGecko feed is
necessarily a proxy, not the real settlement source, and every signal is
explicitly flagged as lower-confidence for exactly that reason (see
`cryptoStrikeMispricing.ts`'s header and README's "Crypto strike-mispricing"
section). Scope is deliberately BTC/ETH/XRP/SOL only — the four assets the
user explicitly named — not the DOGE/ZEC/HYPE/BNB/NEAR/WTI series Kalshi
also lists, and not the `KXMVECROSSCATEGORY` multi-leg combo markets also
visible on that same screener (messier, lower priority, not attempted).
Runs as an ordinary strategy via `scanAllStrategies` (not through paper
trading, which stays scoped to player props).

**Real bug found and fixed (2026-12-26):** the first live dispatched scan
after this shipped (`scan.yml` run `51891751063`) came back clean (131/131
tests, CoinGecko feed ok) but its actual published `scan-report.json` had
**zero** quotes with any `strikePrice` set and zero tickers containing
`15M`, out of 3267 Kalshi quotes that run — despite `pro.kalshi.com`
showing these markets live with real volume at essentially that same
moment, and despite `kalshi-crypto-strike-fields-check.yml` having already
confirmed they're real and fetchable. Investigated live (user approved:
"Yes, push and investigate") via a new diagnostic workflow,
`kalshi-status-filter-check.yml`: confirmed `status=open` as a query
param correctly matches Kalshi's real `status:"active"` markets (not a
parameter-semantics bug), but a single 1000-row page of them,
default-ordered and unpaginated further, contained **zero** 15M-series
tickers — i.e. the existing `fetchKalshiMarkets()`'s broad feed
(`maxPages=10`, ~10,000 rows) wasn't reliably reaching them, a pagination-
depth/ordering gap. **Fix:** added `fetchKalshiMarketsBySeries()` to
`kalshi.ts`, querying the 4 crypto series directly via `series_ticker=`
(sequential, same single-host rate-limit caution as the rest of the
Kalshi fetches), wired into `runner.ts`'s `runLiveScan` as a third
sequential Kalshi fetch, deduped against existing quotes, reported as its
own `feeds[]` entry ("Kalshi crypto-strike series"). Deliberately scoped
to just these 4 series rather than raising the generic feed's page cap
project-wide — that's a bigger, separate question with its own
rate-limit/scan-time tradeoffs, flagged here for later: **other market
types could plausibly have the same pagination-depth gap and be silently
missing from scans today, undetected, because nothing else depends on a
specific field (like `strikePrice`) the way this strategy does to make
the gap visible.** Worth a dedicated look at some point.

The user's same answer also asked for "all major sports" and "main stocks
for perps": sports is not new work — it's what strategies #1–#4 and #8
already cover across both venues' real feeds (player props, live games,
cross-venue arb). Stock "perps" were not attempted: nothing in the
screener the user shared showed one, and this repo's practice is to verify
a real ticker/field shape before writing a parser (exactly what
`kalshi-crypto-strike-fields-check.yml` did for the crypto markets) rather
than build against a guessed shape — if Kalshi has stock-linked perpetual
markets, the next step is the same real-data-first check, not a guess.
`src/lib/providers/cryptoSpot.ts`, `src/lib/strategies/cryptoStrikeMispricing.ts`.

---

**Current status:** #1, #2, #3 and #4 built with tests. #8 (player-prop
volatility paper trading) and #9 (crypto strike-mispricing) built as v1 on
top of them. That's every mechanical, caller-verifiable arbitrage/
consistency strategy plus two directional-edge detectors. Remaining items
(#5 latency edges, #6 maker
rebates, #7 settlement divergence) are each a materially bigger lift —
real-time data infrastructure, a different risk profile, or explicit
dispute-handling guardrails — rather than a natural extension of what's
built, so the next piece of work there is scoping one of those properly,
not a quick follow-on.

For #8, one of the two previously-named next steps is now done: ESPN's live
scoreboard is wired into `paperTradeCli.ts` (`fetchLiveGames` +
`buildKalshiLiveGameFilter`, from `liveGameMatcher.ts`), so a Kalshi
player-prop swing only opens a paper bet when its event_ticker's game is
confirmed live (ESPN `state==='in'`) right now — an ordinary pre-game line
move (lineup news, injury report) on the same contract no longer opens one.
Deliberately Kalshi-only: Polymarket's player-prop `eventId` (numeric id or
a query-derived value, depending on which feed produced it — see
`polymarket.ts`'s and `polymarketEventMarkets.ts`'s header comments) isn't
reliably convertible back to the `{league}-{away}-{home}-{date}` slug this
needs, so Polymarket entries are deliberately left unrestricted rather than
risk silently dropping a real signal; wiring that up properly means first
getting a Polymarket event's *slug* (not just its numeric id) stamped onto
its nested markets' quotes, which is its own separate, scoped piece of
work, not a given here. Anything this can't confidently classify (missing
eventId, unparseable ticker, ESPN unreachable for every league that run) is
passed through unrestricted — the same as before this existed — rather than
guessed.

The other next step — validating the remaining Polymarket slug edge cases
(`cgy-dal`, `mtl-cbj`, `vgk-ana`, `nba-tor-was`) resolve once those games'
Polymarket events actually exist — was checked directly against the real
gamma-api via `.github/workflows/polymarket-edge-slug-check.yml` (dispatched
for real, 2026-12-24, run 51704261652, not guessed). Results, two days after
those games were played:
- `nhl-mon-cbj-2026-12-22` — **HIT** (61KB real event payload). Confirms the
  `MTL -> mon` alias is correct, not just "looks right from the listing
  page" as BACKLOG previously had it.
- `nba-tor-was-2026-12-22` — **HIT** (2.1MB real event payload). Confirms
  the `WSH -> was` alias is correct the same way.
- `nhl-cgy-dal-2026-12-22` — **MISS** (empty `[]`, no alias involved at
  all — plain team codes). Does not mean the matcher is wrong: Polymarket
  simply may never have created a single-game event for this matchup, which
  `toPolymarketSlug`'s own callers are already told to expect (see
  `buildPolymarketSlugLookups`'s header: "not every correctly-built slug is
  guaranteed to resolve... treat an empty response as not available yet").
- `nhl-veg-ana-2026-12-22` — **MISS**. Same caveat as above applies, so this
  does *not* confirm the `VGK -> veg` alias is wrong — it's genuinely
  unverified either way until a VGK/ANA game is checked while its event is
  more likely to exist (e.g. same-day, not two days after). Worth
  re-running this same check next time Vegas or Anaheim play, rather than
  treating this MISS as a defect.

## 10. Combo/exotic (KXMVECROSSCATEGORY) NO-side mispricing — Kalshi only — **BUILT (v1)**

Scope change, 2026-12-29/30: the user explicitly lifted this project's
standing "no combos" rule for one specific, narrowly-scoped feature —
confirmed directly after being asked, since that rule had been repeated and
unreversed for the whole life of this project. Two things stayed fixed
regardless of that change, because they're separate rules, not the same
one: **RFQ is still categorically excluded** (Kalshi's request-for-quote
mechanism needs real signed API credentials and real trade execution, with
zero public visibility into quotes — confirmed directly from
`docs.kalshi.com`'s `get-rfq-quote` endpoint spec, which lists
`KALSHI-ACCESS-KEY`/`SIGNATURE`/`TIMESTAMP` as required headers and no
public/anonymous read path at all), and **detect-and-alert only / paper-only
/ no credentials** still applies to everything this strategy does. What
*is* in scope: Kalshi's combo/parlay markets (`KXMVECROSSCATEGORY`) also
trade on the ordinary public order book, zero-key, same as every other
feed here — that's what this strategy reads.

**User's exact requirement:** bet NO only, never YES, on combos/parlays/
exotics with a minimum of 3 legs, only flagged when the expected probability
favors NO after fees — not a blanket bias toward NO.

**Structure, confirmed live (2026-12-30, `kalshi-combo-legs-check.yml`,
run 52693035788):** each `KXMVECROSSCATEGORY` market's raw
`mve_selected_legs` array names the exact single-market ticker and side
("yes"/"no") that has to hit for that leg to count, and `allowed_leg_misses`
says how much slack is allowed (0 = every leg must hit, a strict all-legs
parlay). The combo market itself only ever quotes ONE combined
yes/no price for the whole basket — there's no per-leg pricing inside the
combo object — but `no_bid_dollars`/`no_ask_dollars` ARE present on these
markets (not previously captured; `kalshi.ts`'s `KalshiMarket` type and
`normalizeKalshiMarkets` now parse them, alongside `comboLegs` and
`allowedLegMisses`, onto `ContractQuote`).

**v1 design (`strategies/comboExoticNoMispricing.ts`):**
1. Only combos with `allowedLegMisses===0` and >=3 legs are considered —
   anything else is skipped as an unmodeled payoff structure, not guessed.
2. Each leg's own ticker is looked up among the OTHER Kalshi quotes already
   fetched the same scan run (`runner.ts` now builds a `kalshiQuotesByTicker`
   map for this) — NOT a fresh per-leg network call. A combo with any leg
   missing from that map is skipped entirely (incomplete leg coverage),
   rather than estimated from a partial read.
3. Each leg's hit probability is modeled as that leg's own current mid
   price (an estimate, not a venue-quoted probability); the combo's modeled
   YES probability is the PRODUCT of all legs' probabilities — an
   **independence assumption that is very often wrong in practice**
   (correlated games, same-slate weather/script correlation). The one
   correlation check this can run mechanically — two legs sharing the same
   underlying `event_ticker` — downgrades the result to
   `status: 'requires_manual_verification'` instead of `'candidate'`;
   correlation between *different* events is not detected at all. Treat
   this as a real, unquantified source of error, not a formality.
4. Only ever emits a NO-side opportunity, and only when the combo's quoted
   NO ask (plus the same flat `takerFeeRate` approximation every other
   strategy here uses — not yet checked against Kalshi's real documented
   per-series combo fee schedule, which the user's multi-AI collaboration
   doc has separately flagged as something to verify exactly, not assume)
   is cheaper than the modeled NO probability.

**Not yet done / explicitly out of scope for v1:**
- Exact combo-series fee schedule (quadratic rounding, per-series
  exceptions) hasn't been looked up and compared against the flat
  `takerFeeRate` approximation this reuses from every other strategy here —
  worth doing before trusting an edge number near the margin.
- No live confirmation yet that this has actually fired on a real scheduled
  scan (the diagnostic workflow confirmed the raw shape exists; a live
  `scan.yml` run with real volume behind a 3+-leg combo hasn't been
  inspected yet).
- Leg-coverage will often be incomplete in practice (many legs' series
  aren't series this project otherwise fetches — e.g. `KXEPLSPREAD`,
  `KXITFMATCH`, `KXLALIGAGAME` seen in the live sample aren't scanned
  standalone) — most combos are expected to be skipped for this reason
  alone until/unless leg-ticker coverage is deliberately widened.
- This is new and unvalidated against any real settled outcome — same
  caveat this project applies to every strategy's first live run, but
  doubly true here given the independence assumption above.
