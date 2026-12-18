// Strategy #3 (see BACKLOG.md): logical/combinatorial consistency violations.
//
// Unlike every other strategy in this repo, this one cannot discover its own
// input safely. Knowing that one contract's event logically implies
// another's (e.g. "wins the general election" implies "won the party's
// primary"), or knowing that a set of contracts covers every possible
// outcome of one race and that outcomes are mutually exclusive, is an
// entity-resolution and domain-knowledge problem that title text alone
// cannot answer reliably. Getting it wrong here doesn't just mis-rank an
// opportunity — a missed candidate makes a real field look underpriced and
// manufactures an opportunity that isn't real. So this module takes the
// relationship as an explicit, caller-supplied assertion and only does the
// arithmetic: checking whether quoted prices actually respect the bound
// being claimed. Every result's `reason` says in plain words that the bound
// itself still needs independent confirmation — these are never promoted
// past `status: 'candidate'`.

import type {ContractQuote,FeeModel,Opportunity} from '../types';

function impliedProbability(quote:ContractQuote):number|undefined{
 if(quote.yesAsk!==undefined&&quote.yesBid!==undefined)return (quote.yesAsk+quote.yesBid)/2;
 if(quote.yesBid!==undefined)return quote.yesBid;
 if(quote.yesAsk!==undefined)return quote.yesAsk;
 return undefined;
}

// --- Implication bound ---------------------------------------------------
// subsetEvent's occurrence implies supersetEvent's occurs too, so
// P(subsetEvent) <= P(supersetEvent). Example: "wins the general election"
// implies "won the party's primary" (assuming nomination is required to
// appear on the general-election ballot) — so the general-election YES
// probability can never exceed the primary-win YES probability.

export function evaluateImplicationBound(
 subsetEvent:ContractQuote,
 supersetEvent:ContractQuote,
 relationshipAssertion:string,
 toleranceProbability=.02
):Opportunity|null{
 const subsetProbability=impliedProbability(subsetEvent);
 const supersetProbability=impliedProbability(supersetEvent);
 if(subsetProbability===undefined||supersetProbability===undefined)return null;

 const violationMargin=subsetProbability-supersetProbability;
 if(violationMargin<=toleranceProbability)return null;

 return {
  strategy:'logical-implication-bound',
  status:'candidate',
  legs:[subsetEvent,supersetEvent],
  estimatedProfitPerDollar:violationMargin,
  reason:`Asserted relationship: ${relationshipAssertion}. If true, "${subsetEvent.title}" `
   +`(${subsetEvent.venue}, implied probability ${subsetProbability.toFixed(4)}) can never be more likely `
   +`than "${supersetEvent.title}" (${supersetEvent.venue}, implied probability ${supersetProbability.toFixed(4)}), `
   +`but it is quoted ${violationMargin.toFixed(4)} higher. This bound has NOT been independently verified — `
   +`confirm the implication actually holds (eligibility rules, ballot access, timing) before acting on it.`,
  analyticsOnly:true,
  executionEnabled:false
 };
}

// --- Exhaustive mutually-exclusive group bound ----------------------------
// The caller asserts that `quotes` together cover every possible outcome of
// one event and that outcomes are mutually exclusive (exactly one resolves
// YES). Under that assertion:
//  - buying one YES contract in every outcome has a guaranteed payout of
//    exactly $1 (underround check — profitable when the YES side is
//    collectively underpriced);
//  - buying one NO contract in every outcome has a guaranteed payout of
//    exactly (quotes.length - 1) (overround check — profitable when the
//    group's YES side is collectively overpriced, i.e. bids sum past 1).
// Both are reported per $1 of guaranteed payout, same convention as the
// other strategies in this repo.

export type ExhaustiveGroupAssertion={
 groupLabel:string;
 /** Free-text note on how completeness/exclusivity was confirmed, carried into the reason. */
 verificationNote:string;
};

export function evaluateExhaustiveGroupUnderround(
 quotes:ContractQuote[],
 assertion:ExhaustiveGroupAssertion,
 fees:FeeModel
):Opportunity|null{
 if(quotes.length<2)return null;
 if(quotes.some(q=>q.yesAsk===undefined))return null;

 const totalCost=quotes.reduce((sum,q)=>sum+(q.yesAsk as number),0);
 const fee=totalCost*fees.takerFeeRate;
 const netCost=totalCost+fee;
 const profitPerDollar=1-netCost;
 if(profitPerDollar<=0)return null;

 return {
  strategy:'exhaustive-group-underround',
  status:'candidate',
  legs:quotes,
  estimatedProfitPerDollar:profitPerDollar,
  reason:`Asserted outcome set "${assertion.groupLabel}" (${quotes.length} outcomes, ${assertion.verificationNote}). `
   +`Buying YES on every outcome costs ${totalCost.toFixed(4)} (${netCost.toFixed(4)} after a `
   +`${fees.takerFeeRate*100}% taker fee) for a guaranteed $1 payout if the set is truly exhaustive and `
   +`mutually exclusive — NOT independently verified here. A missing outcome in the set would make this a `
   +`false positive: confirm completeness before acting.`,
  analyticsOnly:true,
  executionEnabled:false
 };
}

export function evaluateExhaustiveGroupOverround(
 quotes:ContractQuote[],
 assertion:ExhaustiveGroupAssertion,
 fees:FeeModel
):Opportunity|null{
 if(quotes.length<2)return null;
 if(quotes.some(q=>q.noAsk===undefined))return null;

 const guaranteedPayout=quotes.length-1;
 const totalCost=quotes.reduce((sum,q)=>sum+(q.noAsk as number),0);
 const scaledCost=totalCost/guaranteedPayout;
 const fee=scaledCost*fees.takerFeeRate;
 const netCost=scaledCost+fee;
 const profitPerDollar=1-netCost;
 if(profitPerDollar<=0)return null;

 return {
  strategy:'exhaustive-group-overround',
  status:'candidate',
  legs:quotes,
  estimatedProfitPerDollar:profitPerDollar,
  reason:`Asserted outcome set "${assertion.groupLabel}" (${quotes.length} outcomes, ${assertion.verificationNote}). `
   +`Buying NO on every outcome costs ${totalCost.toFixed(4)} for a guaranteed payout of ${guaranteedPayout} `
   +`(${netCost.toFixed(4)} per $1 of that payout after a ${fees.takerFeeRate*100}% taker fee) if the set is `
   +`truly exhaustive and mutually exclusive — NOT independently verified here. A missing outcome in the set `
   +`would make this a false positive: confirm completeness before acting.`,
  analyticsOnly:true,
  executionEnabled:false
 };
}
