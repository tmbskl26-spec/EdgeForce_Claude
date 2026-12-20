// Joins market-level quotes to their parent event's category.
//
// The live scan workflow (2026-12-19) showed the gap this closes directly:
// the events feed classified SPORTS=834 real events, proving the
// venue-category-label fallback in categoryClassifier.ts works — but the
// market-level scan still showed SPORTS=247/OTHER=4948, almost unchanged.
// Kalshi's and Polymarket's `/markets` endpoints apparently don't carry a
// usable per-market category field the way their `/events` endpoints do
// (category/series data lives at the event level in both venues' actual
// hierarchies), so classifyMarketCategory had nothing better than title
// text to go on for most market rows.
//
// This module takes the event-level classifications eventDiscovery.ts
// already computes (via the real venue category/tag data) and uses them to
// fill in exactly the gap: a market quote whose own title/category
// classified as OTHER, but whose eventId matches a known, non-OTHER event,
// gets reclassified to that event's category. A quote that already
// classified as something specific is left alone — this only fills a gap,
// it never overrides a confident title-based match (the same "specific
// signal first, generic fallback second" principle as
// categoryClassifier.ts's own title-rules-then-venue-label-rules order).

import type {ContractQuote,DiscoveredEvent,MarketCategory,Venue} from './types';

function eventKey(venue:Venue,eventId:string):string{
 return venue+':'+eventId;
}

export function buildEventCategoryIndex(events:DiscoveredEvent[]):Map<string,MarketCategory>{
 const index=new Map<string,MarketCategory>();
 for(const event of events){
  if(event.category==='OTHER')continue; // no information to contribute
  if(!event.eventId)continue;
  index.set(eventKey(event.venue,event.eventId),event.category);
 }
 return index;
}

export type EventJoinResult={
 quotes:ContractQuote[];
 /** How many quotes were reclassified away from OTHER via the join — the
  * honest way to show this did something, not just that it ran. */
 reclassifiedCount:number;
};

export function applyEventCategoryJoin(
 quotes:ContractQuote[],
 eventCategoryIndex:Map<string,MarketCategory>
):EventJoinResult{
 let reclassifiedCount=0;
 const joined=quotes.map(quote=>{
  if(quote.category!=='OTHER')return quote;
  if(!quote.eventId)return quote;
  const eventCategory=eventCategoryIndex.get(eventKey(quote.venue,quote.eventId));
  if(!eventCategory||eventCategory==='OTHER')return quote;
  reclassifiedCount++;
  return {...quote,category:eventCategory};
 });
 return {quotes:joined,reclassifiedCount};
}
