// Strategy #4 (see BACKLOG.md): calendar/resolution-date term-structure
// arbitrage.
//
// The same ABOVE/BELOW threshold question at two different horizons has a
// monotonic probability relationship: "will BTC ever trade above $100,000 by
// Jan 31" can never be *less* likely than "...by Dec 31", because every path
// that reaches the threshold by the earlier date also counts for the later
// one — the later contract's event is a superset of the earlier contract's
// event. So the later-expiry YES probability must be >= the earlier-expiry
// YES probability (ABOVE), or >= for BELOW by the same superset argument.
// A violation — the earlier-expiry contract priced *higher* than the
// later-expiry one, beyond quoted spread and a small tolerance — means at
// least one of the two is mispriced relative to the other, independent of
// which venue either sits on (this works within one venue or across two).
//
// RANGE contracts are deliberately excluded: "ends between $95k and $100k"
// is not monotonic in time (more time can move probability mass either
// in or out of the range), so no directional claim is safe there.
//
// This only flags same-asset/same-direction/same-threshold pairs whose
// expiries differ — it does not need equivalentContractPair's cross-venue
// equivalence check, because it is explicitly comparing two *different*
// (but related) contracts, not asserting they're the same bet.
//
// CRITICAL caveat, found via a live run against real Polymarket data
// (2026-12-19): the superset argument above only holds for "by <date>"
// (cumulative/barrier) semantics — "will BTC ever trade above $100,000 by
// Jan 31" — where every path counted by the earlier contract is also
// counted by the later one. It does NOT hold for "on <date>" (point-in-time
// snapshot) semantics — "will BTC be above $46,000 on December 19" vs
// "...on December 20" — because those are two *independent* snapshots of
// price at two different instants, with no subset/superset relationship:
// probability can legitimately fall from one day to the next (e.g. if the
// market expects a decline), and that is not an arbitrage. A real live run
// flagged exactly this pair as a false-positive "violation" before this
// check was added. So this strategy now requires both titles to use
// cumulative/"by"-style phrasing and explicitly rejects "on <date>"
// snapshot phrasing, even though that discards some real titles (safer to
// miss a case than to fabricate one).

import type {ContractQuote,Opportunity} from '../types';
import {extractNumericSignature} from '../contractSignature.ts';

function impliedProbability(quote:ContractQuote):number|undefined{
 if(quote.yesAsk!==undefined&&quote.yesBid!==undefined)return (quote.yesAsk+quote.yesBid)/2;
 if(quote.yesBid!==undefined)return quote.yesBid;
 if(quote.yesAsk!==undefined)return quote.yesAsk;
 return undefined;
}

const MONTH_NAMES='jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?';
const BARRIER_PHRASE=/\bby\b/i;
const SNAPSHOT_PHRASE=new RegExp(`\\bon\\b\\s+(?:${MONTH_NAMES})\\b`,'i');

// Conservative on purpose: requires an explicit "by" (cumulative/barrier)
// cue and rejects an explicit "on <month>" (point-in-time snapshot) cue.
// A title with neither cue (ambiguous phrasing) is also rejected, since the
// monotonicity argument is only safe to assert when the title affirmatively
// says "by".
function isCumulativeBarrierPhrasing(title:string):boolean{
 return BARRIER_PHRASE.test(title)&&!SNAPSHOT_PHRASE.test(title);
}

export function evaluateCalendarPair(a:ContractQuote,b:ContractQuote,toleranceProbability=.02):Opportunity|null{
 if(!a.expiresAt||!b.expiresAt)return null;
 if(a.category!==b.category)return null;

 if(!isCumulativeBarrierPhrasing(a.title)||!isCumulativeBarrierPhrasing(b.title))return null;

 const sigA=extractNumericSignature(a.title,a.category);
 const sigB=extractNumericSignature(b.title,b.category);
 if(!sigA||!sigB)return null;
 if(sigA.direction==='RANGE'||sigB.direction==='RANGE')return null;
 if(sigA.asset!==sigB.asset||sigA.direction!==sigB.direction||sigA.unit!==sigB.unit)return null;
 if(Math.abs(sigA.threshold-sigB.threshold)>Math.max(1,Math.abs(sigB.threshold))*.01)return null;

 const expiryA=new Date(a.expiresAt).getTime();
 const expiryB=new Date(b.expiresAt).getTime();
 if(!Number.isFinite(expiryA)||!Number.isFinite(expiryB)||expiryA===expiryB)return null;

 const [earlier,later]=expiryA<expiryB?[a,b]:[b,a];
 const earlierProbability=impliedProbability(earlier);
 const laterProbability=impliedProbability(later);
 if(earlierProbability===undefined||laterProbability===undefined)return null;

 const violationMargin=earlierProbability-laterProbability;
 if(violationMargin<=toleranceProbability)return null;

 return {
  strategy:'calendar-term-structure',
  status:'candidate',
  legs:[earlier,later],
  estimatedProfitPerDollar:violationMargin,
  reason:`${earlier.venue}'s earlier-expiry contract ("${earlier.title}", resolves ${earlier.expiresAt}) implies `
   +`probability ${earlierProbability.toFixed(4)}, but ${later.venue}'s later-expiry contract for the same `
   +`${sigA.asset} ${sigA.direction.toLowerCase()} ${sigA.threshold} ("${later.title}", resolves `
   +`${later.expiresAt}) implies only ${laterProbability.toFixed(4)} — the later contract's event is a `
   +`superset of the earlier one's, so it can never be less likely. Violation margin: ${violationMargin.toFixed(4)}.`,
  analyticsOnly:true,
  executionEnabled:false
 };
}

export function scanCalendarTermStructure(quotes:ContractQuote[],toleranceProbability=.02):Opportunity[]{
 const opportunities:Opportunity[]=[];
 for(let i=0;i<quotes.length;i++){
  for(let j=i+1;j<quotes.length;j++){
   const qi=quotes[i],qj=quotes[j];
   if(!qi||!qj)continue;
   const opportunity=evaluateCalendarPair(qi,qj,toleranceProbability);
   if(opportunity)opportunities.push(opportunity);
  }
 }
 return opportunities.sort((a,b)=>(b.estimatedProfitPerDollar??0)-(a.estimatedProfitPerDollar??0));
}
