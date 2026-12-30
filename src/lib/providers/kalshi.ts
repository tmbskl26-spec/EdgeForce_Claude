// Kalshi public markets feed. `GET /trade-api/v2/markets` needs no API key
// to read (see Kalshi's own API docs — the get-markets endpoint has no
// security requirement). This module only reads; it never places an order.
//
// Known limitation: Kalshi's basic markets endpoint only gives a YES-side
// quote (yes_bid_dollars/yes_ask_dollars). There is no independent NO-side
// ask here, so `noAsk` is deliberately left undefined rather than
// approximated as `1 - yesBid` and presented as if it were a real quote —
// see singleVenueOverround.ts, which needs a genuine two-sided order book
// (a CLOB-level feed) to be useful, and will simply not fire without one.

import type {ComboLeg,ContractQuote,MarketCategory} from '../types';
import {classifyMarketCategory} from '../categoryClassifier.ts';

export type KalshiMarket={
 ticker?:string;
 event_ticker?:string;
 series_ticker?:string;
 title?:string;
 subtitle?:string;
 yes_sub_title?:string;
 yes_bid_dollars?:string|number;
 yes_ask_dollars?:string|number;
 /** Confirmed live, 2026-12-30 (kalshi-combo-legs-check.yml), present on
  * KXMVECROSSCATEGORY combo markets alongside the yes_*_dollars fields —
  * not confirmed yet on ordinary single-leg markets, so this is captured
  * opportunistically (see normalizeKalshiMarkets) rather than assumed
  * universal. This is the real two-sided quote comboExoticNoMispricing.ts
  * needs to price buying NO on a combo; the older yes-side-only limitation
  * noted below still applies wherever these fields are absent. */
 no_bid_dollars?:string|number;
 no_ask_dollars?:string|number;
 last_price_dollars?:string|number;
 volume_fp?:string|number;
 open_interest_fp?:string|number;
 close_time?:string;
 expected_expiration_time?:string;
 category?:string;
 /** Present on a strike-type market (confirmed live, 2026-12-25, for the
  * 15-minute crypto markets — see kalshi-crypto-strike-fields-check.yml —
  * though it isn't specific to crypto). Exactly one of these two is
  * usually set, matching strike_type. */
 floor_strike?:number;
 cap_strike?:number;
 strike_type?:string;
 /** Combo/parlay (KXMVECROSSCATEGORY) structure — confirmed live,
  * 2026-12-30, kalshi-combo-legs-check.yml. Each entry names the exact
  * single-market ticker and side that has to hit; allowed_leg_misses=0
  * means every leg must hit (a strict all-legs parlay) — a value above 0
  * (some slack allowed) is a materially different payoff structure that
  * this project doesn't model (see comboExoticNoMispricing.ts). */
 mve_selected_legs?:{event_ticker?:string;market_ticker?:string;side?:string}[];
 allowed_leg_misses?:number;
};

export type KalshiMarketsResponse={
 markets?:KalshiMarket[];
 cursor?:string;
};

function numberValue(value:unknown):number|undefined{
 const n=Number(value);
 return Number.isFinite(n)?n:undefined;
}

function contractTitle(row:KalshiMarket,index:number):string{
 const raw=[row.title,row.subtitle,row.yes_sub_title].map(x=>String(x??'').trim()).filter(Boolean);
 const parts=[...new Set(raw)];
 // Kalshi's yes_sub_title is often a shorter prefix of title/subtitle for
 // the same market -- confirmed live (2026-12-27), once the player-prop
 // series were actually being fetched: title "Ayo Dosunmu: 30+ points",
 // yes_sub_title "Ayo Dosunmu: 30+" — different strings, so the plain
 // dedup above didn't catch it, and every one of these titles came out
 // doubled ("Ayo Dosunmu: 30+ points — Ayo Dosunmu: 30+"). Drop any part
 // that is a strict prefix of another kept part, keeping the longer, more
 // descriptive one instead of joining both.
 const kept=parts.filter((part,i)=>!parts.some((other,j)=>i!==j&&other.length>part.length&&other.startsWith(part)));
 return kept.join(' — ')||`Kalshi ${index+1}`;
}

export function normalizeKalshiMarkets(payload:KalshiMarketsResponse):ContractQuote[]{
 const rows=Array.isArray(payload.markets)?payload.markets:[];
 return rows.map((row,index)=>{
  const title=contractTitle(row,index);
  const yesBid=numberValue(row.yes_bid_dollars);
  const yesAsk=numberValue(row.yes_ask_dollars);
  const volume=numberValue(row.volume_fp);
  const liquidity=numberValue(row.open_interest_fp);
  const expiresAt=row.close_time||row.expected_expiration_time||undefined;
  const category:MarketCategory=classifyMarketCategory(title,row.category);
  const quote:ContractQuote={
   id:'kalshi:'+(row.ticker||index),
   venue:'Kalshi',
   category,
   title,
   analyticsOnly:true,
   executionEnabled:false
  };
  if(yesBid!==undefined&&yesBid>0)quote.yesBid=yesBid;
  if(yesAsk!==undefined&&yesAsk>0)quote.yesAsk=yesAsk;
  if(volume!==undefined&&volume>0)quote.volume=volume;
  if(liquidity!==undefined&&liquidity>0)quote.liquidity=liquidity;
  if(expiresAt)quote.expiresAt=expiresAt;
  if(row.event_ticker||row.series_ticker)quote.eventId=row.event_ticker||row.series_ticker;
  const strikePrice=numberValue(row.floor_strike??row.cap_strike);
  if(strikePrice!==undefined)quote.strikePrice=strikePrice;
  if(row.strike_type==='greater_or_equal'||row.strike_type==='less_or_equal')quote.strikeType=row.strike_type;
  // Opportunistic: only confirmed present on combo markets so far (see
  // KalshiMarket's header comment above) -- captured whenever given rather
  // than assumed universal, same >0 pattern as yesBid/yesAsk.
  const noAsk=numberValue(row.no_ask_dollars);
  if(noAsk!==undefined&&noAsk>0)quote.noAsk=noAsk;
  if(Array.isArray(row.mve_selected_legs)&&row.mve_selected_legs.length>0){
   const legs:ComboLeg[]=row.mve_selected_legs
    .filter(leg=>leg.event_ticker&&leg.market_ticker&&(leg.side==='yes'||leg.side==='no'))
    .map(leg=>({eventTicker:String(leg.event_ticker),marketTicker:String(leg.market_ticker),side:leg.side as'yes'|'no'}));
   if(legs.length>0)quote.comboLegs=legs;
  }
  if(typeof row.allowed_leg_misses==='number')quote.allowedLegMisses=row.allowed_leg_misses;
  return quote;
 }).filter(q=>q.title&&(q.yesBid!==undefined||q.yesAsk!==undefined));
}

export type KalshiFetchResult=
 |{ok:true;quotes:ContractQuote[]}
 |{ok:false;quotes:ContractQuote[];error:string};

// Kalshi's markets endpoint pages with a `cursor` token rather than a total
// count, and a requested `limit` can be silently capped server-side — the
// only reliable way to get every open market is to keep following the
// cursor until the server stops returning one. Split out as a pure function
// (page-fetching injected) so pagination itself is unit-testable without a
// network call; `maxPages` is a safety bound against an unexpectedly long
// or looping cursor chain, not a real expectation of that many pages.
export async function paginateKalshiMarkets(
 fetchPage:(cursor?:string)=>Promise<KalshiMarketsResponse>,
 maxPages=10
):Promise<KalshiMarket[]>{
 const rows:KalshiMarket[]=[];
 let cursor:string|undefined;
 for(let page=0;page<maxPages;page++){
  const response=await fetchPage(cursor);
  const pageRows=Array.isArray(response.markets)?response.markets:[];
  rows.push(...pageRows);
  if(!response.cursor||pageRows.length===0)break;
  cursor=response.cursor;
 }
 return rows;
}

export async function fetchKalshiMarkets(baseUrl=process.env.KALSHI_API_BASE_URL||'https://api.elections.kalshi.com/trade-api/v2'):Promise<KalshiFetchResult>{
 try{
  const rows=await paginateKalshiMarkets(async cursor=>{
   const controller=new AbortController();
   const timer=setTimeout(()=>controller.abort(),8000);
   try{
    const url=new URL(baseUrl.replace(/\/$/,'')+'/markets');
    url.searchParams.set('status','open');
    url.searchParams.set('limit','1000');
    if(cursor)url.searchParams.set('cursor',cursor);
    const res=await fetch(url,{headers:{Accept:'application/json'},signal:controller.signal});
    if(!res.ok)throw new Error(`HTTP ${res.status}`);
    return await res.json() as KalshiMarketsResponse;
   }finally{
    clearTimeout(timer);
   }
  });
  return {ok:true,quotes:normalizeKalshiMarkets({markets:rows})};
 }catch(error){
  return {ok:false,quotes:[],error:error instanceof Error?error.message:'Kalshi request failed'};
 }
}

export type KalshiSeriesFetchResult={
 /** True only if every requested series fetched without error — a
  * partial failure (one bad series) still returns whatever the others
  * gave, same tolerance policy as polymarketEventMarkets.ts's batch
  * fetch, so a single series stumbling doesn't lose everything else. */
 ok:boolean;
 quotes:ContractQuote[];
 failedSeries:string[];
};

/** Fetches open markets for specific series tickers directly (`?series_
 * ticker=X`), rather than relying on fetchKalshiMarkets()'s broad
 * paginated /markets feed to happen to include them.
 *
 * Why this exists, with real evidence: the crypto strike-mispricing
 * strategy's first live run (2026-12-26) found zero KXBTC15M/KXETH15M/
 * etc. quotes among 3267 fetched Kalshi quotes, despite pro.kalshi.com's
 * own screener showing them live with real volume at that same moment. A
 * follow-up check (kalshi-status-filter-check.yml) confirmed why: Kalshi
 * reports ALL open markets with the raw field `status: "active"` (not
 * "open" — "open" is just the query parameter's name, not a literal
 * status value), and a single un-paginated 1000-row page of them,
 * default-ordered, contained zero 15M-series tickers at all — meaning
 * they exist somewhere past the point fetchKalshiMarkets()'s pagination
 * (maxPages=10, i.e. up to 10,000 rows) reaches, or at least weren't
 * reliably within it. Since this strategy only needs four specific
 * series, querying them directly sidesteps that entirely, rather than
 * raising the generic fetch's page cap (a bigger, separate question —
 * see BACKLOG.md's note on this — that risks a much longer scan and
 * possible rate-limiting across every other strategy, for a problem this
 * narrower fetch doesn't have). Each crypto-strike series only ever has a
 * couple of open markets at a time (they roll every 15 minutes), so 3
 * pages of 200 is an ample safety margin there, not a real expectation of
 * needing that many.
 *
 * That default (pageLimit=200, maxPages=3 => up to 3 requests/series) was
 * fine for 4 crypto-strike series, but broke when 5 NBA/NFL player-prop
 * series (each with hundreds of open contracts, not "a couple") were added
 * alongside them (2026-12-27): every one of the 5 player-prop series
 * failed with a real HTTP 429 on several separate live runs, including a
 * clean run with no other recent activity against this host, while the
 * crypto-strike series mostly still succeeded in the same run — i.e. this
 * wasn't leftover rate-limiting from manual re-dispatching, it was this
 * function itself now making too many sequential requests to one host
 * within a single run (up to (4+5)*3=27 series requests, on top of the
 * broad feed's own up to 10). Confirmed the fix live the same day: calling
 * with a much higher pageLimit (so a few-hundred-market series fits in one
 * page instead of three) cut the request count enough to stop 429ing. */
export async function fetchKalshiMarketsBySeries(
 seriesTickers:string[],
 baseUrl=process.env.KALSHI_API_BASE_URL||'https://api.elections.kalshi.com/trade-api/v2',
 pageLimit=200,
 maxPages=3
):Promise<KalshiSeriesFetchResult>{
 const quotes:ContractQuote[]=[];
 const failedSeries:string[]=[];
 // Sequential, not concurrent — same single-host rate-limit caution as
 // runner.ts's header comment (a live run got Kalshi's events feed
 // HTTP 429'd from concurrent requests against this same host before).
 //
 // Cutting the per-series request count to one page each (pageLimit=1000)
 // reduced but did not eliminate the player-prop 429s: a real run right
 // after that fix (2026-12-27) still got 4 of 5 series 429'd, only one
 // request apart from the (succeeding) crypto-strike series before it in
 // the same call. That points at a burst/per-second limit, not just a
 // total-request-count one — nine single-page requests fired back-to-back
 // with no gap between them can still trip it even though the total count
 // dropped a lot. A small fixed gap between series (not before the first
 // one, so this costs nothing when there's only one series) spreads the
 // same requests over real wall-clock time instead of firing them as fast
 // as each promise resolves.
 let isFirstSeries=true;
 for(const series of seriesTickers){
  if(!isFirstSeries)await new Promise(resolve=>setTimeout(resolve,300));
  isFirstSeries=false;
  try{
   const rows=await paginateKalshiMarkets(async cursor=>{
    const controller=new AbortController();
    const timer=setTimeout(()=>controller.abort(),8000);
    try{
     const url=new URL(baseUrl.replace(/\/$/,'')+'/markets');
     url.searchParams.set('status','open');
     url.searchParams.set('series_ticker',series);
     url.searchParams.set('limit',String(pageLimit));
     if(cursor)url.searchParams.set('cursor',cursor);
     const res=await fetch(url,{headers:{Accept:'application/json'},signal:controller.signal});
     if(!res.ok)throw new Error(`HTTP ${res.status}`);
     return await res.json() as KalshiMarketsResponse;
    }finally{
     clearTimeout(timer);
    }
   },maxPages);
   quotes.push(...normalizeKalshiMarkets({markets:rows}));
  }catch(error){
   // Keeping the real reason inline (not just the bare series name) --
   // this is the only place that reason is ever surfaced (the player-prop
   // series all failed together on a real run, 2026-12-27, and the prior
   // bare-name-only list gave no way to tell a real HTTP error from
   // self-inflicted rate-limiting without re-running and guessing).
   failedSeries.push(`${series}: ${error instanceof Error?error.message:'unknown error'}`);
  }
 }
 return {ok:failedSeries.length===0,quotes,failedSeries};
}
