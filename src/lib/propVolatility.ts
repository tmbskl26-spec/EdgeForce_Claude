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

// Kalshi's broad /markets feed doesn't reliably surface these (same blind
// spot already diagnosed and fixed for the 15-minute crypto-strike series
// -- see fetchKalshiMarketsBySeries's header in kalshi.ts), so BACKLOG.md
// #8 originally concluded Kalshi had zero standalone player props at all.
// That conclusion was wrong: it was this project's own fetch-depth gap,
// not a fact about Kalshi's inventory. Confirmed live (2026-12-27, via
// .github/workflows/kalshi-player-prop-fields-check.yml, after two
// independent external reviewers in the user's multi-AI research doc
// reported the same thing) -- querying these series_tickers directly
// returns real, live, two-sided standalone player-prop quotes, e.g.
// `{"ticker":"KXNBAPTS-26DEC27MINGSW-MINADOSUNMU13-30","title":"Ayo
// Dosunmu: 30+ points","yes_bid_dollars":"0.0600","yes_ask_dollars":"0.0900"}`.
// Titles in this exact "<Player Name>: N+ <stat>" shape already pass
// isPlayerPropTitle() below unchanged -- no classifier change was needed,
// only fetching these series at all (see runner.ts).
export const PLAYER_PROP_SERIES_TICKERS=[
 'KXNBAPTS','KXNBAREB','KXNBAAST','KXNBA3PT','KXNFLPASSYDS'
];

const PLAYER_PROP_STAT_KEYWORDS=
 /\b(rebounds?|boards?|assists?|steals?|blocks?|points?|threes?|three[- ]?pointers?|double-double|triple-double|touchdowns?|receptions?|(?:receiving|rushing|passing)\s+yards?|strikeouts?|saves?|goals?|shots?\s+on\s+goal|hits?|home\s+runs?)\b/i;

// A player-prop title names a threshold ("Over 1.5", "1+"), unlike a
// game-level market ("Who wins?", "Total points: Over 215.5" has no named
// player). Requiring both a stat keyword AND a number distinguishes
// "Aaron Nesmith Over 1.5 Rebounds?" (prop) from "Total goals: Over 5.5?"
// (game total, same stat keyword, no player, filtered out below instead).
//
// BUG FOUND LIVE (2026-12-26): a bare `\d` here, combined with
// NAMED_PLAYER_PATTERN's generic "two capitalized words at the start"
// check, turned out to match ordinary finance/crypto/politics Polymarket
// questions that happen to start with two capitalized words and contain
// any digit anywhere — "Will Bitcoin hit $150k by December 31, 2026?",
// "Will Anthropic's valuation hit (HIGH) $3.0T by December 31?", "Jerome
// Powell out from Fed Board by December 31?" ("Board" collided with the
// "boards?" rebound keyword). Checked against a real scan report: every
// single one of the ~31 entries this project's price-history file had
// ever tracked was one of these false positives — zero were real player
// props. Fixed by requiring the specific "Over N", "Under N" or "N+"
// phrasing real player-prop titles actually use, instead of any bare
// digit — this alone eliminated every false positive found live, with no
// change needed to the stat-keyword list or the name heuristic.
const THRESHOLD_PATTERN=/\bover\s+\d+(?:\.\d+)?\b|\bunder\s+\d+(?:\.\d+)?\b|\b\d+(?:\.\d+)?\+/i;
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
 /** The venue's event-level identifier (quote.eventId), when the feed
  * exposed one — for Kalshi this is the event_ticker, which embeds the
  * game's date and teams and is what lets liveGameMatcher.ts tell whether
  * this contract's game is live right now (see detectVolatilitySpikes'
  * `liveGameFilter` parameter). Tracked here (not just read off the latest
  * quote) so it survives being persisted to data/prop-price-history.json
  * between runs. */
 eventId?:string;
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
  if(quote.eventId)entry.eventId=quote.eventId;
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
 * is nothing to compare against yet.
 *
 * `liveGameFilter`, when given, is called once per entry and the entry is
 * skipped (no signal, however big the swing) when it returns `false`. This
 * exists to tell apart the pattern this was actually built for — a price
 * swinging hard *during* a live game, which is what makes it interesting —
 * from an ordinary pre-game line move (a lineup announcement, injury news),
 * which is a different, far more mundane phenomenon that would otherwise
 * open the same kind of paper bet. Left optional (default: no restriction)
 * so a caller that can't yet confidently classify a given entry — see
 * paperTradeCli.ts's filter, which only restricts Kalshi entries whose
 * event_ticker parses, and leaves everything else (Polymarket, ESPN
 * unreachable, an unparseable ticker) running exactly as before — doesn't
 * have to risk silently dropping a real signal rather than wrongly keeping
 * a mundane one. */
export function detectVolatilitySpikes(
 history:PriceHistoryEntry[],
 minSwing=0.20,
 liveGameFilter?:(entry:PriceHistoryEntry)=>boolean
):VolatilitySignal[]{
 const signals:VolatilitySignal[]=[];
 for(const entry of history){
  if(liveGameFilter&&!liveGameFilter(entry))continue;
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
