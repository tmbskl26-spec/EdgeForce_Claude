// Strategy #1 (see BACKLOG.md): classic cross-venue arbitrage on a pair of
// contracts that the equivalence check in contractSignature.ts considers the
// same bet. If buying YES on the cheaper venue and the equivalent NO on the
// other venue together cost less than $1 (after fees), that combination pays
// out exactly $1 regardless of outcome — a locked-in profit.
//
// This module only ever reports a *candidate*: equivalentContractPair already
// requires a matching numeric signature or high text similarity plus
// compatible expiry, but wording, resolution source and settlement rules
// still need a human look before any money moves (see README.md).
//
// Depth/size-aware position sizing is deliberately out of scope here — this
// answers "does a mispricing exist", not "how much can I safely put on it".
// liquidity/volume are carried through on the quote so a caller can filter.

import type {ContractQuote,FeeModel,Opportunity} from '../types';
import {equivalentContractPair} from '../contractSignature.ts';

function impliedNoAsk(quote:ContractQuote):number|undefined{
 if(quote.noAsk!==undefined)return quote.noAsk;
 // Approximation: buying NO at the market costs roughly 1 - (YES bid), i.e.
 // what you'd give up by not holding YES. This is a simplification of real
 // order-book mechanics (it ignores the NO side's own spread) and is noted
 // as such in every opportunity's `reason` text.
 if(quote.yesBid!==undefined)return 1-quote.yesBid;
 return undefined;
}

export function evaluateCrossVenuePair(a:ContractQuote,b:ContractQuote,fees:FeeModel):Opportunity|null{
 const match=equivalentContractPair(a,b);
 if(!match.equivalent)return null;

 const pairings=[{yesLeg:a,noLeg:b},{yesLeg:b,noLeg:a}];
 let best:Opportunity|null=null;

 for(const {yesLeg,noLeg} of pairings){
  if(yesLeg.yesAsk===undefined)continue;
  const noAsk=impliedNoAsk(noLeg);
  if(noAsk===undefined)continue;

  const grossCost=yesLeg.yesAsk+noAsk;
  const fee=grossCost*fees.takerFeeRate;
  const netCost=grossCost+fee;
  const profitPerDollar=1-netCost;
  if(profitPerDollar<=0)continue;

  const approximated=noLeg.noAsk===undefined;
  const opportunity:Opportunity={
   strategy:'cross-venue-arbitrage',
   status:'candidate',
   legs:[yesLeg,noLeg],
   estimatedProfitPerDollar:profitPerDollar,
   reason:`Buy YES on ${yesLeg.venue} at ${yesLeg.yesAsk.toFixed(4)} + `
    +`NO on ${noLeg.venue} at ${noAsk.toFixed(4)}${approximated?' (approximated from yes bid)':''} `
    +`costs ${netCost.toFixed(4)} after a ${fees.takerFeeRate*100}% taker fee; guaranteed payout is 1.0. `
    +`Equivalence: ${match.reason}`,
   analyticsOnly:true,
   executionEnabled:false
  };
  if(!best||opportunity.estimatedProfitPerDollar!>best.estimatedProfitPerDollar!)best=opportunity;
 }
 return best;
}

export function scanCrossVenueArbitrage(quotes:ContractQuote[],fees:FeeModel):Opportunity[]{
 const opportunities:Opportunity[]=[];
 for(let i=0;i<quotes.length;i++){
  for(let j=i+1;j<quotes.length;j++){
   const qi=quotes[i],qj=quotes[j];
   if(!qi||!qj||qi.venue===qj.venue)continue;
   const opportunity=evaluateCrossVenuePair(qi,qj,fees);
   if(opportunity)opportunities.push(opportunity);
  }
 }
 return opportunities.sort((x,y)=>(y.estimatedProfitPerDollar??0)-(x.estimatedProfitPerDollar??0));
}
