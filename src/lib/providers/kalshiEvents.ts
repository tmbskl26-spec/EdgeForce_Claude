// Kalshi's event-level listing (`GET /trade-api/v2/events`), one level up
// from the market-level feed in kalshi.ts. Kalshi's hierarchy is
// series -> events -> markets: a single sports game or a single economic
// release is usually one *event* that can contain several *markets*
// (moneyline, spread, multiple prop thresholds, etc.). This module exists
// so the rest of the repo can discover real event identifiers per category
// (sports/crypto/stocks) rather than only ever seeing individual market
// rows — useful both as a sanity check on coverage and as a stepping stone
// to querying an event's own markets directly when a category needs that
// (player props in particular; see polymarketEvents.ts's header for the
// matching gap on the Polymarket side).
//
// Field names below are best-effort from Kalshi's public API shape, not
// guaranteed — same policy as kalshi.ts: this sandbox cannot reach
// api.elections.kalshi.com directly, so whatever this maps defensively here
// gets its real verification from a live GitHub Actions run, not from
// assumptions made here. Fields that don't exist on a given response are
// simply left undefined and the row still classifies from its title text.

import type {DiscoveredEvent} from '../types';
import {classifyMarketCategory} from '../categoryClassifier.ts';

export type KalshiEvent={
 event_ticker?:string;
 series_ticker?:string;
 title?:string;
 sub_title?:string;
 category?:string;
};

export type KalshiEventsResponse={
 events?:KalshiEvent[];
 cursor?:string;
};

function eventTitle(row:KalshiEvent,index:number):string{
 const parts=[row.title,row.sub_title].map(x=>String(x??'').trim()).filter(Boolean);
 return [...new Set(parts)].join(' — ')||`Kalshi event ${index+1}`;
}

export function normalizeKalshiEvents(payload:KalshiEventsResponse):DiscoveredEvent[]{
 const rows=Array.isArray(payload.events)?payload.events:[];
 return rows.map((row,index)=>{
  const title=eventTitle(row,index);
  return {
   venue:'Kalshi',
   eventId:row.event_ticker||row.series_ticker||`kalshi-event-${index}`,
   title,
   category:classifyMarketCategory(title,row.category)
  };
 }).filter(e=>e.title);
}

// Same cursor-pagination shape as paginateKalshiMarkets in kalshi.ts, split
// out identically so it's unit-testable without a network call.
export async function paginateKalshiEvents(
 fetchPage:(cursor?:string)=>Promise<KalshiEventsResponse>,
 maxPages=10
):Promise<KalshiEvent[]>{
 const rows:KalshiEvent[]=[];
 let cursor:string|undefined;
 for(let page=0;page<maxPages;page++){
  const response=await fetchPage(cursor);
  const pageRows=Array.isArray(response.events)?response.events:[];
  rows.push(...pageRows);
  if(!response.cursor||pageRows.length===0)break;
  cursor=response.cursor;
 }
 return rows;
}

export type KalshiEventsFetchResult=
 |{ok:true;events:DiscoveredEvent[]}
 |{ok:false;events:DiscoveredEvent[];error:string};

export async function fetchKalshiEvents(baseUrl=process.env.KALSHI_API_BASE_URL||'https://api.elections.kalshi.com/trade-api/v2'):Promise<KalshiEventsFetchResult>{
 try{
  // A live run on 2026-12-19 hit exactly 2000 rows (200/page * the old
  // maxPages=10 default) on both venues at once — a strong sign that was
  // the safety-bound cutting the pagination off, not real end-of-data, so
  // the default is raised well above what's been observed live so far.
  const rows=await paginateKalshiEvents(async cursor=>{
   const controller=new AbortController();
   const timer=setTimeout(()=>controller.abort(),8000);
   try{
    const url=new URL(baseUrl.replace(/\/$/,'')+'/events');
    url.searchParams.set('status','open');
    url.searchParams.set('limit','200');
    if(cursor)url.searchParams.set('cursor',cursor);
    const res=await fetch(url,{headers:{Accept:'application/json'},signal:controller.signal});
    if(!res.ok){
     // A live run (2026-12-19) got HTTP 429 here when this ran concurrently
     // with fetchKalshiMarkets (runner.ts now sequences the two per-venue
     // to cut peak request rate, but a transient rate limit or outage can
     // still happen). The first page failing is a real failure — surface
     // it. A LATER page failing should not discard everything already
     // fetched: treat it as "stop here", same as a naturally empty page,
     // so the caller gets a partial-but-real result instead of nothing.
     if(!cursor)throw new Error(`HTTP ${res.status}`);
     return {events:[]};
    }
    return await res.json() as KalshiEventsResponse;
   }finally{
    clearTimeout(timer);
   }
  },30);
  return {ok:true,events:normalizeKalshiEvents({events:rows})};
 }catch(error){
  return {ok:false,events:[],error:error instanceof Error?error.message:'Kalshi events request failed'};
 }
}
