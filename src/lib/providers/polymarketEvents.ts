// Polymarket's event-level listing (`GET /events` on the gamma-api), one
// level up from the market-level feed in polymarket.ts. Polymarket groups
// related markets (a single game's moneyline plus all its player-prop
// thresholds, or a single asset's full ladder of price-threshold contracts)
// under one event. polymarket.ts's own header comment already flagged this
// as a known gap: querying `/markets` alone may under-cover player-prop
// markets that live organized under `/events`. This module is the direct
// follow-up to that gap — it discovers real event ids/titles per category
// so the rest of the repo (or a human) can then go fetch an event's nested
// markets directly when a category needs that (sports props especially).
//
// Field names below are best-effort from Polymarket's public gamma-api
// shape, not guaranteed — same policy as polymarket.ts: this sandbox
// cannot reach gamma-api.polymarket.com directly, so whatever this maps
// defensively here gets its real verification from a live GitHub Actions
// run, not from assumptions made here.

import type {DiscoveredEvent} from '../types';
import {classifyMarketCategory} from '../categoryClassifier.ts';

export type GammaEvent={
 id?:string;
 slug?:string;
 title?:string;
 category?:string;
 tags?:Array<{label?:string}|string>;
};

function tagLabel(tags:GammaEvent['tags']):string{
 if(!Array.isArray(tags))return '';
 return tags.map(t=>typeof t==='string'?t:t?.label??'').filter(Boolean).join(' ');
}

export function normalizePolymarketEvents(rows:GammaEvent[]):DiscoveredEvent[]{
 return (Array.isArray(rows)?rows:[]).map((row,index)=>{
  const title=String(row.title||row.slug||`Polymarket event ${index+1}`);
  const venueCategoryHint=[row.category,tagLabel(row.tags)].filter(Boolean).join(' ');
  return {
   venue:'Polymarket',
   eventId:row.id||row.slug||`polymarket-event-${index}`,
   title,
   category:classifyMarketCategory(title,venueCategoryHint||undefined)
  };
 }).filter(e=>e.title);
}

export type PolymarketEventsFetchResult=
 |{ok:true;events:DiscoveredEvent[]}
 |{ok:false;events:DiscoveredEvent[];error:string};

// Same offset-pagination shape as paginatePolymarketMarkets in
// polymarket.ts, split out identically so it's unit-testable without a
// network call.
export async function paginatePolymarketEvents(
 fetchPage:(offset:number,limit:number)=>Promise<GammaEvent[]>,
 pageSize=100,
 maxPages=20
):Promise<GammaEvent[]>{
 const rows:GammaEvent[]=[];
 for(let page=0;page<maxPages;page++){
  const pageRows=await fetchPage(page*pageSize,pageSize);
  rows.push(...pageRows);
  if(pageRows.length<pageSize)break;
 }
 return rows;
}

export async function fetchPolymarketEvents(
 baseUrl=process.env.POLYMARKET_GAMMA_EVENTS_URL||'https://gamma-api.polymarket.com/events',
 pageSize=100
):Promise<PolymarketEventsFetchResult>{
 try{
  // Same observation as kalshiEvents.ts: a live run on 2026-12-19 hit
  // exactly 2000 rows (100/page * the old maxPages=20 default) on both
  // venues at once, a strong sign of safety-bound truncation rather than
  // real end-of-data — raised well above what's been observed live so far.
  const rows=await paginatePolymarketEvents(async(offset,limit)=>{
   const controller=new AbortController();
   const timer=setTimeout(()=>controller.abort(),8000);
   try{
    const url=new URL(baseUrl);
    url.searchParams.set('closed','false');
    url.searchParams.set('limit',String(limit));
    url.searchParams.set('offset',String(offset));
    const res=await fetch(url,{headers:{Accept:'application/json'},signal:controller.signal});
    if(!res.ok){
     // A live run (2026-12-19) got HTTP 422 here on a later page —
     // plausible once deep offset pagination outruns the venue's current
     // (volatile, constantly changing) total event count. The first page
     // failing is a real failure — surface it. A later page failing
     // should not discard everything already fetched: treat it as "stop
     // here", same as a naturally short page, so the caller gets a
     // partial-but-real result instead of nothing.
     if(offset===0)throw new Error(`HTTP ${res.status}`);
     return [];
    }
    return await res.json() as GammaEvent[];
   }finally{
    clearTimeout(timer);
   }
  },pageSize,60);
  return {ok:true,events:normalizePolymarketEvents(rows)};
 }catch(error){
  return {ok:false,events:[],error:error instanceof Error?error.message:'Polymarket events request failed'};
 }
}
