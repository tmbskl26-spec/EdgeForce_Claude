// Strategy #2 (see BACKLOG.md): single-venue overround/underround scalping.
//
// Unlike crossVenueArbitrage.ts, this carries zero contract-equivalence
// risk — YES and NO are the two sides of literally the same market on one
// venue's own order book, so there is nothing to match. If buying both sides
// costs less than $1 after fees, that is a standalone, guaranteed-payout
// arbitrage regardless of what happens elsewhere.
//
// As with the cross-venue strategy, this only answers "does a mispricing
// exist" — depth-aware position sizing is out of scope here by design.

import type {ContractQuote,FeeModel,Opportunity} from '../types';

export function evaluateSingleVenueOverround(quote:ContractQuote,fees:FeeModel):Opportunity|null{
 if(quote.yesAsk===undefined||quote.noAsk===undefined)return null;

 const grossCost=quote.yesAsk+quote.noAsk;
 const fee=grossCost*fees.takerFeeRate;
 const netCost=grossCost+fee;
 const profitPerDollar=1-netCost;
 if(profitPerDollar<=0)return null;

 return {
  strategy:'single-venue-overround',
  status:'candidate',
  legs:[quote],
  estimatedProfitPerDollar:profitPerDollar,
  reason:`${quote.venue} quotes YES at ${quote.yesAsk.toFixed(4)} and NO at ${quote.noAsk.toFixed(4)}, `
   +`summing to ${grossCost.toFixed(4)}; after a ${fees.takerFeeRate*100}% taker fee the guaranteed $1 payout `
   +`costs ${netCost.toFixed(4)}, locking in ${profitPerDollar.toFixed(4)} per dollar with no cross-venue `
   +`matching risk.`,
  analyticsOnly:true,
  executionEnabled:false
 };
}

export function scanSingleVenueOverround(quotes:ContractQuote[],fees:FeeModel):Opportunity[]{
 const opportunities:Opportunity[]=[];
 for(const quote of quotes){
  const opportunity=evaluateSingleVenueOverround(quote,fees);
  if(opportunity)opportunities.push(opportunity);
 }
 return opportunities.sort((a,b)=>(b.estimatedProfitPerDollar??0)-(a.estimatedProfitPerDollar??0));
}
