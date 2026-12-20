// Shared types for every venue and strategy module in this repo.
//
// analyticsOnly/executionEnabled are not decoration: every quote and every
// opportunity this scanner produces carries them, and they are always
// `true`/`false` respectively. Nothing in this repo places an order.

export type Venue=string;

export type MarketCategory=
 |'SPORTS'|'POLITICS'|'ECONOMICS'|'CRYPTO'|'WEATHER'|'TECH'
 |'ENTERTAINMENT'|'GEOPOLITICS'|'SCIENCE'|'LEGAL'|'FINANCE'|'OTHER';

export type ContractQuote={
 id:string;
 venue:Venue;
 category:MarketCategory;
 /** The venue's own event-level identifier this market belongs to, when the
  * market-level feed exposes one (e.g. Kalshi's event_ticker, Polymarket's
  * nested event id). Lets eventCategoryJoin.ts reclassify a quote using the
  * same event-level category data that eventDiscovery.ts proved reliable,
  * for markets whose own title has no usable keyword. Optional: strategies
  * that don't care about this can ignore it entirely. */
 eventId?:string;
 title:string;
 /** Probability (0..1) a resolved-YES holder could sell at right now. */
 yesBid?:number;
 /** Probability (0..1) it costs to buy YES right now. */
 yesAsk?:number;
 /** Probability (0..1) it costs to buy NO right now, if quoted directly. */
 noAsk?:number;
 volume?:number;
 liquidity?:number;
 expiresAt?:string;
 analyticsOnly:true;
 executionEnabled:false;
};

export type FeeModel={
 /** Flat taker fee rate applied to each leg's notional (e.g. 0.01 = 1%). */
 takerFeeRate:number;
};

export type OpportunityStatus='candidate'|'requires_manual_verification'|'rejected';

export type Opportunity={
 strategy:string;
 status:OpportunityStatus;
 legs:ContractQuote[];
 /** Expected profit per $1 of notional, after fees, before confirming equivalence/depth. */
 estimatedProfitPerDollar?:number;
 reason:string;
 analyticsOnly:true;
 executionEnabled:false;
};

/** An event-level (not market-level) listing from a venue: one game, one
 * economic release, one asset-price milestone — something that can group
 * several individual contracts/markets underneath it. Used by the event
 * discovery modules to catalog real event identifiers per category rather
 * than only ever seeing individual market rows. */
export type DiscoveredEvent={
 venue:Venue;
 eventId:string;
 title:string;
 category:MarketCategory;
};
