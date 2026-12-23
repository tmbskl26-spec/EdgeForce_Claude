// Fetches the individual player-prop (and other per-game) markets nested
// inside one Polymarket event, by querying `GET /events?slug=<slug>`.
//
// Why this module exists, with real evidence: polymarketEvents.ts's own
// header already flagged "Polymarket's /markets endpoint may under-cover
// player-prop markets that live organized under /events" as an unconfirmed
// gap. A dedicated GitHub Actions diagnostic (.github/workflows/
// polymarket-us-check.yml, run 2026-12-21) confirmed it for real against
// the live API, for a specific game (nba-ind-lac-2026-12-20):
//   - GET /markets?slug=nba-ind-lac-2026-12-20  -> []  (nothing)
//   - GET /events?slug=nba-ind-lac-2026-12-20   -> one event, with a
//     nested "markets" array containing dozens of real per-player-stat
//     contracts (e.g. "Aaron Nesmith ... 1.5 rebounds ...", each a real
//     tradeable market with its own price) that never appear in the flat
//     /markets list at all, under any pagination.
// So player-prop coverage requires fetching each sports event's own nested
// markets individually — there is no flat endpoint that returns them.
//
// Also confirmed in that same run: there is no separate "Polymarket US"
// API host (gamma-api.polymarket.us, data-api.polymarket.us and
// clob.polymarket.us all fail to resolve) — polymarket.us is a frontend on
// this exact gamma-api.polymarket.com backend, so this module is the fix
// for both "poly us" and polymarket.com alike.

import type {ContractQuote} from '../types';
import {normalizePolymarketMarkets,type GammaMarket} from './polymarket.ts';

export type GammaEventWithMarkets={
 id?:string;
 slug?:string;
 markets?:GammaMarket[];
};

function numberValue(value:unknown):number|undefined{
 const n=Number(value);
 return Number.isFinite(n)?n:undefined;
}

/** One event's nested markets, normalized the same way as the flat feed,
 * with `eventId` stamped on every quote (nested market rows don't reliably
 * carry their own event back-reference, but we already know it — we just
 * fetched it by that event's id/slug). */
export function normalizeEventMarkets(eventId:string,payload:GammaEventWithMarkets[]):ContractQuote[]{
 const event=Array.isArray(payload)?payload[0]:undefined;
 const rows=event&&Array.isArray(event.markets)?event.markets:[];
 return normalizePolymarketMarkets(rows).map(q=>({...q,eventId}));
}

export type EventMarketsFetchResult=
 |{ok:true;eventId:string;quotes:ContractQuote[]}
 |{ok:false;eventId:string;quotes:ContractQuote[];error:string};

async function fetchOne(
 eventId:string,
 baseUrl:string,
 timeoutMs:number
):Promise<EventMarketsFetchResult>{
 const controller=new AbortController();
 const timer=setTimeout(()=>controller.abort(),timeoutMs);
 try{
  const url=new URL(baseUrl);
  // Polymarket's event id is numeric in practice but the slug is what the
  // public site/docs key off; either works as a `slug` query param value
  // in testing, so pass the id straight through rather than maintaining a
  // separate id->slug lookup.
  url.searchParams.set('slug',eventId);
  const res=await fetch(url,{headers:{Accept:'application/json'},signal:controller.signal});
  if(!res.ok)throw new Error(`HTTP ${res.status}`);
  const body=await res.json() as GammaEventWithMarkets[];
  return {ok:true,eventId,quotes:normalizeEventMarkets(eventId,body)};
 }catch(error){
  return {ok:false,eventId,quotes:[],error:error instanceof Error?error.message:'Polymarket event-markets request failed'};
 }finally{
  clearTimeout(timer);
 }
}

export type BatchEventMarketsResult={
 quotes:ContractQuote[];
 /** Events that failed individually — a partial/tolerable failure, same
  * policy as kalshiEvents.ts/polymarketEvents.ts's later-page handling:
  * one bad event (rate limit, a stale slug) shouldn't drop everything
  * already fetched from the others. */
 failedEventIds:string[];
 attempted:number;
};

/** Fetches every given event's nested markets, a bounded number at a time
 * (default 8) rather than all at once — hundreds of events fetched with
 * unlimited concurrency is exactly the kind of burst that got Kalshi's
 * events feed rate-limited (HTTP 429) in a live run before (see runner.ts's
 * header comment); a small worker pool keeps the request rate steady
 * instead of firing everything in one instant. */
export async function fetchEventMarketsBatch(
 eventIds:string[],
 options:{
  baseUrl?:string;
  concurrency?:number;
  timeoutMs?:number;
 }={}
):Promise<BatchEventMarketsResult>{
 const baseUrl=options.baseUrl??process.env.POLYMARKET_GAMMA_EVENTS_URL??'https://gamma-api.polymarket.com/events';
 const concurrency=Math.max(1,options.concurrency??8);
 const timeoutMs=options.timeoutMs??8000;
 const quotes:ContractQuote[]=[];
 const failedEventIds:string[]=[];
 let cursor=0;
 async function worker():Promise<void>{
  while(cursor<eventIds.length){
   const index=cursor++;
   const eventId=eventIds[index];
   if(eventId===undefined)continue;
   const result=await fetchOne(eventId,baseUrl,timeoutMs);
   if(result.ok)quotes.push(...result.quotes);
   else failedEventIds.push(eventId);
  }
 }
 await Promise.all(Array.from({length:Math.min(concurrency,eventIds.length)},()=>worker()));
 return {quotes,failedEventIds,attempted:eventIds.length};
}
