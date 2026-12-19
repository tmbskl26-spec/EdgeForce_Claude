// Wires the two public feeds into the three strategies that can run fully
// automatically. Strategy #3 (logicalConsistency.ts) is deliberately NOT
// included here: it needs a caller-supplied assertion about which contracts
// are related and why, which this runner has no way to generate on its own
// — see that module's header comment for why that's a hard requirement,
// not an oversight.

import type {ContractQuote,FeeModel,Opportunity} from './types';
import {fetchKalshiMarkets} from './providers/kalshi.ts';
import {fetchPolymarketMarkets} from './providers/polymarket.ts';
import {scanCrossVenueArbitrage} from './strategies/crossVenueArbitrage.ts';
import {scanSingleVenueOverround} from './strategies/singleVenueOverround.ts';
import {scanCalendarTermStructure} from './strategies/calendarTermStructure.ts';

export const DEFAULT_FEES:FeeModel={takerFeeRate:.01};

export type FeedStatus={venue:string;ok:boolean;count:number;error?:string};

export type ScanOpportunities={
 crossVenueArbitrage:Opportunity[];
 singleVenueOverround:Opportunity[];
 calendarTermStructure:Opportunity[];
};

export type ScanReport={
 generatedAt:string;
 feeds:FeedStatus[];
 /** Quote count per category, combined across venues — the cheap way to confirm
  * real coverage (e.g. "is SPORTS actually full of player props") without
  * printing every individual quote. */
 categoryBreakdown:Record<string,number>;
 opportunities:ScanOpportunities;
};

export function scanAllStrategies(quotes:ContractQuote[],fees:FeeModel=DEFAULT_FEES):ScanOpportunities{
 return {
  crossVenueArbitrage:scanCrossVenueArbitrage(quotes,fees),
  singleVenueOverround:scanSingleVenueOverround(quotes,fees),
  calendarTermStructure:scanCalendarTermStructure(quotes)
 };
}

export function categoryBreakdownOf(quotes:ContractQuote[]):Record<string,number>{
 const breakdown:Record<string,number>={};
 for(const quote of quotes)breakdown[quote.category]=(breakdown[quote.category]??0)+1;
 return breakdown;
}

export async function runLiveScan(fees:FeeModel=DEFAULT_FEES):Promise<ScanReport>{
 const [kalshi,polymarket]=await Promise.all([fetchKalshiMarkets(),fetchPolymarketMarkets()]);
 const quotes=[...kalshi.quotes,...polymarket.quotes];
 const feeds:FeedStatus[]=[
  kalshi.ok
   ?{venue:'Kalshi',ok:true,count:kalshi.quotes.length}
   :{venue:'Kalshi',ok:false,count:0,error:kalshi.error},
  polymarket.ok
   ?{venue:'Polymarket',ok:true,count:polymarket.quotes.length}
   :{venue:'Polymarket',ok:false,count:0,error:polymarket.error}
 ];
 return {
  generatedAt:new Date().toISOString(),
  feeds,
  categoryBreakdown:categoryBreakdownOf(quotes),
  opportunities:scanAllStrategies(quotes,fees)
 };
}
