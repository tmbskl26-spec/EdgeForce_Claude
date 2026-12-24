// Identifies player-prop contracts (as opposed to game-level moneyline,
// spread, or total markets) and tracks their price history across scan
// runs to detect the exact pattern the user reported watching live on
// Kalshi (2026-12-22): a single player-prop contract's YES price swinging
// hard and repeatedly during a live game (observed: "Robert Thomas 1+
// Assists" bouncing 46% <-> 96% several times). That is a real, reported
// observation of this project's user, not a guess at market behavior.
//
// This module only detects and records the pattern. It does not decide
// whether the swing is a mispricing worth betting (an assist awarded, then
// overturned, is a legitimate reason for a live quote to move that much —
// see paperTrading.ts's header for how this project treats that
// uncertainty) or guarantee the swing repeats. Detect-and-alert only.

import type {ContractQuote} from './types';

const PLAYER_PROP_STAT_KEYWORDS=
 /\b(rebounds?|boards?|assists?|steals?|blocks?|points?|threes?|three[- ]?pointers?|double-double|triple-double|touchdowns?|receptions?|(?:receiving|rushing|passing)\s+yards?|strikeouts?|saves?|goals?|shots?\s+on\s+goal|hits?|home\s+runs?)\b/i;

// A player-prop title names a threshold ("Over 1.5", "1+"), unlike a
// game-level market ("Who wins?", "Total points: Over 215.5" has no named
// player). Requiring both a stat keyword AND a number distinguishes
// "Aaron Nesmith Over 1.5 Rebounds?" (prop) from "Total goals: Over 5.5?"
// (game total, same stat keyword, no player, filtered out below instead).
const THRESHOLD_PATTERN=/\d/;
const NAMED_PLAYER_PATTERN=/^[A-Z][a-z]+(?:\.|\s)+[A-Z][a-zA-Z'-]+/; // "Aaron Nesmith ...", "Robert Thomas ..."

export function isPlayerPropTitle(title:string):boolean{
 return PLAYER_PROP_STAT_KEYWORDS.test(title)&&THRESHOLD_PATTERN.test(title)&&NAMED_PLAYER_PATTERN.test(title.trim());
}

export function filterPlayerPropQuotes(quotes:ContractQuote[]):ContractQuote[]{
 return quotes.filter(q=>isPlayerPropTitle(q.title));
}

export type PriceObservation={
 observedAt:string;
 yesAsk?:number;
 yesBid?:number;
};

export type PriceHistoryEntry={
 id:string;
 venue:string;
 title:string;
 observations:PriceObservation[];
};

const MAX_OBSERVATIONS_PER_ENTRY=50;
const MAX_TRACKED_ENTRIES=1000;

/** Appends this run's observation to each player-prop quote's history,
 * capping how many observations are kept per contract and how many
 * contracts are tracked at all (oldest-updated entries are dropped first)
 * so the persisted file can't grow without bound. */
export function updatePriceHistory(
 existing:PriceHistoryEntry[],
 quotes:ContractQuote[],
 observedAt:string
):PriceHistoryEntry[]{
 const byId=new Map(existing.map(e=>[e.id,e]));
 for(const quote of filterPlayerPropQuotes(quotes)){
  if(quote.yesAsk===undefined&&quote.yesBid===undefined)continue;
  const entry=byId.get(quote.id)??{id:quote.id,venue:quote.venue,title:quote.title,observations:[]};
  entry.title=quote.title; // keep the latest title text (a prop's wording can be re-fetched verbatim)
  entry.observations=[...entry.observations,{observedAt,yesAsk:quote.yesAsk,yesBid:quote.yesBid}]
   .slice(-MAX_OBSERVATIONS_PER_ENTRY);
  byId.set(quote.id,entry);
 }
 const all=[...byId.values()];
 if(all.length<=MAX_TRACKED_ENTRIES)return all;
 // Keep the most recently-observed entries when the tracked set grows too large.
 return all
  .sort((a,b)=>lastObservedAt(b).localeCompare(lastObservedAt(a)))
  .slice(0,MAX_TRACKED_ENTRIES);
}

function lastObservedAt(entry:PriceHistoryEntry):string{
 return entry.observations[entry.observations.length-1]?.observedAt??'';
}

export type VolatilitySignal={
 id:string;
 venue:string;
 title:string;
 /** The most extreme yesAsk seen in this entry's history before the latest observation. */
 priorPrice:number;
 /** The latest observed yesAsk. */
 currentPrice:number;
 swing:number;
 direction:'up'|'down';
 observedAt:string;
};

/** Flags a player-prop contract whose latest price differs from the most
 * extreme price seen earlier in its (bounded) history by at least
 * `minSwing` (default 0.20, i.e. 20 points) — exactly the kind of move the
 * user reported watching repeatedly on a live Kalshi assist market. Needs
 * at least 2 observations; the first time a contract is ever seen, there
 * is nothing to compare against yet. */
export function detectVolatilitySpikes(history:PriceHistoryEntry[],minSwing=0.20):VolatilitySignal[]{
 const signals:VolatilitySignal[]=[];
 for(const entry of history){
  const withPrices=entry.observations.filter(o=>o.yesAsk!==undefined);
  if(withPrices.length<2)continue;
  const latest=withPrices[withPrices.length-1];
  if(!latest)continue;
  const prior=withPrices.slice(0,-1);
  const priorMin=Math.min(...prior.map(o=>o.yesAsk as number));
  const priorMax=Math.max(...prior.map(o=>o.yesAsk as number));
  const current=latest.yesAsk as number;
  const upSwing=current-priorMin;
  const downSwing=priorMax-current;
  if(upSwing>=minSwing&&upSwing>=downSwing){
   signals.push({id:entry.id,venue:entry.venue,title:entry.title,priorPrice:priorMin,currentPrice:current,swing:upSwing,direction:'up',observedAt:latest.observedAt});
  }else if(downSwing>=minSwing){
   signals.push({id:entry.id,venue:entry.venue,title:entry.title,priorPrice:priorMax,currentPrice:current,swing:downSwing,direction:'down',observedAt:latest.observedAt});
  }
 }
 return signals.sort((a,b)=>b.swing-a.swing);
}
