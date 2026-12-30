// Strategy: Kalshi combo/exotic (KXMVECROSSCATEGORY) multi-leg markets —
// betting NO only, 3+ legs minimum, flagged only when a fair-value estimate
// built from the combo's own legs' real quotes shows NO priced cheap enough
// to clear fees.
//
// Scope and standing-rule notes (2026-12-30), from direct user instruction
// after the no-combos rule was raised and explicitly confirmed as lifted
// for this one feature:
//  - Kalshi only (these markets are a Kalshi-specific structure; this
//    doesn't touch Polymarket or any other strategy's venue scope).
//  - NO side only, never YES — this module has no code path that emits a
//    YES-side opportunity on a combo, by design, not just by convention.
//  - RFQ (the private quote-negotiation mechanism) is NOT used here and
//    can't be: it requires real signed API credentials and real trade
//    execution with zero public visibility, which is incompatible with
//    this project's paper-only/no-credentials rule regardless of the
//    combo-rule change. This only ever reads combo markets' *public* order
//    book (the same zero-key /markets feed as everything else), where
//    KXMVECROSSCATEGORY tickers already show up with ordinary yes/no
//    quotes once someone has traded them — confirmed live,
//    kalshi-combo-legs-check.yml.
//
// How the model works, and its real limits:
//  1. Each combo market's raw `mve_selected_legs` names the exact
//     underlying single-market ticker and side ("yes"/"no") that has to
//     hit (confirmed live, 2026-12-30). `allowed_leg_misses` says how much
//     slack is allowed; this module only models the strict case (0 — every
//     leg must hit). A combo with any other value is skipped as unmodeled,
//     not guessed at.
//  2. For each leg, this looks up that exact ticker among the OTHER
//     Kalshi quotes already fetched in the same scan run (not a fresh
//     per-leg network call — seeded from runner.ts). If any leg's ticker
//     isn't among those, the whole combo is skipped (status: missing leg
//     coverage) rather than estimated from a partial read.
//  3. Each leg's hit probability is approximated as that leg's own mid
//     price (yes side: mid of yesBid/yesAsk; no side: 1 minus that mid) —
//     a model estimate, not a venue-quoted probability. The combo's modeled
//     YES probability is the PRODUCT of all leg probabilities, i.e. an
//     independence assumption. Real legs are very often correlated (same
//     game, same team, overlapping storylines) — see the explicit
//     same-event-ticker check below, which is the one case this can detect
//     mechanically; it cannot detect correlation between DIFFERENT events
//     (e.g. two legs both favoring an underdog on a rainy slate). Treat the
//     independence assumption as a real, unquantified source of error, not
//     a formality — this is new and unvalidated, same caveat this project
//     has applied to every other strategy's first live run.
//  4. NO is only ever flagged, and only when the combo's own quoted NO ask
//     (plus taker fee) is cheaper than the modeled NO probability — i.e.
//     the same "does a priced edge exist after fees" test as every other
//     strategy here, never a blanket bias toward NO.

import type {ContractQuote,FeeModel,Opportunity} from '../types';

export const MIN_COMBO_LEGS=3;

function legHitProbability(leaf:ContractQuote,side:'yes'|'no'):number|undefined{
 const {yesBid,yesAsk}=leaf;
 if(yesBid===undefined&&yesAsk===undefined)return undefined;
 const mid=yesBid!==undefined&&yesAsk!==undefined?(yesBid+yesAsk)/2:(yesBid??yesAsk)!;
 return side==='yes'?mid:1-mid;
}

export function evaluateComboExoticNo(
 combo:ContractQuote,
 leafQuotesByTicker:Map<string,ContractQuote>,
 fees:FeeModel
):Opportunity|null{
 const legs=combo.comboLegs;
 if(!legs||legs.length<MIN_COMBO_LEGS)return null;
 if(combo.allowedLegMisses!==0)return null; // only the strict all-legs case is modeled

 const legQuotes:ContractQuote[]=[];
 let modelYesProb=1;
 for(const leg of legs){
  const leaf=leafQuotesByTicker.get(leg.marketTicker);
  if(!leaf)return null; // incomplete leg coverage -- skip, don't guess
  const p=legHitProbability(leaf,leg.side);
  if(p===undefined)return null;
  modelYesProb*=p;
  legQuotes.push(leaf);
 }
 const modelNoProb=1-modelYesProb;

 const noAsk=combo.noAsk;
 if(noAsk===undefined||noAsk<=0)return null; // no real NO-side quote to price against
 const netCost=noAsk*(1+fees.takerFeeRate);
 const edge=modelNoProb-netCost;
 if(edge<=0)return null;

 const eventTickers=legs.map(l=>l.eventTicker);
 const hasCorrelatedLegs=new Set(eventTickers).size<eventTickers.length;

 const reason=
  `Combo "${combo.title}" has ${legs.length} legs, all required to hit (allowed_leg_misses=0). `
  +`Modeling each leg's hit probability from its own current quote (independence assumed) gives a `
  +`combined YES probability of ${modelYesProb.toFixed(4)}, i.e. a modeled NO probability of `
  +`${modelNoProb.toFixed(4)}. The market's own NO ask is ${noAsk.toFixed(4)}; after a `
  +`${(fees.takerFeeRate*100).toFixed(2)}% taker fee that costs ${netCost.toFixed(4)}, `
  +`${edge.toFixed(4)} below the modeled NO probability. `
  +(hasCorrelatedLegs
    ?'Two or more legs share the same underlying event — the independence assumption is known to be '
     +'violated here, so this needs manual review before trusting the edge figure. '
    :'No two legs share the same underlying event (the one correlation check this model can run '
     +'mechanically), but correlation between different events is not checked and may still exist. ')
  +'This strategy is new and not yet validated against real settled outcomes — treat the edge size '
  +'as indicative, not a confirmed figure.';

 return {
  strategy:'combo-exotic-no-mispricing',
  status:hasCorrelatedLegs?'requires_manual_verification':'candidate',
  legs:[combo,...legQuotes],
  estimatedProfitPerDollar:edge,
  reason,
  analyticsOnly:true,
  executionEnabled:false
 };
}

export function scanComboExoticNoMispricing(
 comboQuotes:ContractQuote[],
 leafQuotesByTicker:Map<string,ContractQuote>,
 fees:FeeModel
):Opportunity[]{
 const opportunities:Opportunity[]=[];
 for(const combo of comboQuotes){
  const opportunity=evaluateComboExoticNo(combo,leafQuotesByTicker,fees);
  if(opportunity)opportunities.push(opportunity);
 }
 return opportunities.sort((a,b)=>(b.estimatedProfitPerDollar??0)-(a.estimatedProfitPerDollar??0));
}
