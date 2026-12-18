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

## 3. Logical/combinatorial consistency violations
Related markets within or across venues that are logically constrained
relative to each other (e.g. "wins the primary" must have probability >=
"wins the general" when nomination is required; "rate cut in December" and
"rate cut in January" bound "rate cut by end of January") sometimes get
priced inconsistently because they're traded as separate markets. Requires a
small ontology of known logical relationships (implication, mutual
exclusion, union bounds) per category — harder to generalize than #1/#2 but
structurally very similar to the numeric-signature work already done for
threshold markets. Not yet built.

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

---

**Current status:** #1, #2 and #4 built with tests (26 passing). Next up:
#3 (logical/combinatorial consistency violations), since it reuses the same
numeric-signature infrastructure as #1/#4 but needs a small per-category
ontology of known logical relationships (implication, mutual exclusion,
union bounds) before it can be built safely — scoping that ontology is the
next piece of work, not a quick follow-on.
