// Catalogs real event ids from both venues, grouped by category, for the
// three categories the user cares about most: SPORTS (major games),
// CRYPTO, and "stocks" (the FINANCE category — S&P/Nasdaq/Dow/individual
// equities/commodities; see categoryClassifier.ts's FINANCE rule). This is
// deliberately a *discovery* report, not a trading signal: it exists so a
// human (or a later strategy) can see real, current event identifiers per
// category instead of only aggregate counts, and so the Polymarket
// player-prop coverage gap flagged in providers/polymarket.ts can actually
// be chased down (go fetch a specific event's nested markets once you have
// its real id).

import type {DiscoveredEvent,MarketCategory} from './types';
import {fetchKalshiEvents} from './providers/kalshiEvents.ts';
import {fetchPolymarketEvents} from './providers/polymarketEvents.ts';

export const MAJOR_DISCOVERY_CATEGORIES:MarketCategory[]=['SPORTS','CRYPTO','FINANCE'];

export type EventDiscoveryFeedStatus={venue:string;ok:boolean;count:number;error?:string};

export type EventDiscoveryReport={
 generatedAt:string;
 feeds:EventDiscoveryFeedStatus[];
 /** Only events in MAJOR_DISCOVERY_CATEGORIES, grouped by category. */
 eventsByCategory:Record<string,DiscoveredEvent[]>;
 /** Every category's count, including ones not in MAJOR_DISCOVERY_CATEGORIES,
  * for the same reason runner.ts's categoryBreakdown exists: a cheap way to
  * confirm real coverage without printing every row. */
 categoryCounts:Record<string,number>;
};

export function groupMajorEvents(
 events:DiscoveredEvent[],
 categories:MarketCategory[]=MAJOR_DISCOVERY_CATEGORIES
):{eventsByCategory:Record<string,DiscoveredEvent[]>;categoryCounts:Record<string,number>}{
 const wanted=new Set(categories);
 const eventsByCategory:Record<string,DiscoveredEvent[]>={};
 const categoryCounts:Record<string,number>={};
 for(const event of events){
  categoryCounts[event.category]=(categoryCounts[event.category]??0)+1;
  if(!wanted.has(event.category))continue;
  (eventsByCategory[event.category]??=[]).push(event);
 }
 return {eventsByCategory,categoryCounts};
}

export async function discoverMajorEvents():Promise<EventDiscoveryReport>{
 const [kalshi,polymarket]=await Promise.all([fetchKalshiEvents(),fetchPolymarketEvents()]);
 const events=[...kalshi.events,...polymarket.events];
 const feeds:EventDiscoveryFeedStatus[]=[
  kalshi.ok
   ?{venue:'Kalshi',ok:true,count:kalshi.events.length}
   :{venue:'Kalshi',ok:false,count:0,error:kalshi.error},
  polymarket.ok
   ?{venue:'Polymarket',ok:true,count:polymarket.events.length}
   :{venue:'Polymarket',ok:false,count:0,error:polymarket.error}
 ];
 const {eventsByCategory,categoryCounts}=groupMajorEvents(events);
 return {generatedAt:new Date().toISOString(),feeds,eventsByCategory,categoryCounts};
}
