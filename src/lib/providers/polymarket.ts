// Polymarket public gamma-api feed. `GET /markets` needs no API key to read
// (see Polymarket's own API docs — the markets endpoint has no security
// requirement). This module only reads; it never places an order.
//
// Known limitation: same as kalshi.ts — bestBid/bestAsk here are for the
// YES outcome token only. There is no independent NO-side ask from this
// endpoint, so `noAsk` is deliberately left undefined rather than
// approximated and presented as a real quote.

import type {ContractQuote,MarketCategory} from '../types';
import {classifyMarketCategory} from '../categoryClassifier.ts';

export type GammaMarket={
 id?:string;
 question?:string;
 title?:string;
 category?:string;
 volume?:string|number;
 volumeNum?:number;
 liquidity?:string|number;
 bestBid?:string|number;
 bestAsk?:string|number;
 endDate?:string;
 end_date_iso?:string;
 /** gamma-api market rows reference their parent event in one of these
  * shapes depending on which query produced them — field name unverified
  * from this sandbox (same honesty caveat as the rest of this module), so
  * both are read defensively and either is accepted. */
 eventId?:string;
 events?:Array<{id?:string}>;
};

function numberValue(value:unknown):number|undefined{
 const n=Number(value);
 return Number.isFinite(n)?n:undefined;
}

export function normalizePolymarketMarkets(rows:GammaMarket[]):ContractQuote[]{
 return (Array.isArray(rows)?rows:[]).map((row,index)=>{
  const title=String(row.question||row.title||`Polymarket ${index+1}`);
  const yesBid=numberValue(row.bestBid);
  const yesAsk=numberValue(row.bestAsk);
  const volume=numberValue(row.volumeNum??row.volume);
  const liquidity=numberValue(row.liquidity);
  const expiresAt=row.endDate||row.end_date_iso||undefined;
  const category:MarketCategory=classifyMarketCategory(title,row.category);
  const quote:ContractQuote={
   id:'polymarket:'+(row.id||index),
   venue:'Polymarket',
   category,
   title,
   analyticsOnly:true,
   executionEnabled:false
  };
  if(yesBid!==undefined&&yesBid>0&&yesBid<1)quote.yesBid=yesBid;
  if(yesAsk!==undefined&&yesAsk>0&&yesAsk<1)quote.yesAsk=yesAsk;
  if(volume!==undefined&&volume>0)quote.volume=volume;
  if(liquidity!==undefined&&liquidity>0)quote.liquidity=liquidity;
  if(expiresAt)quote.expiresAt=expiresAt;
  const eventId=row.eventId||row.events?.[0]?.id;
  if(eventId)quote.eventId=eventId;
  return quote;
 }).filter(q=>q.title&&(q.yesBid!==undefined||q.yesAsk!==undefined));
}

export type PolymarketFetchResult=
 |{ok:true;quotes:ContractQuote[]}
 |{ok:false;quotes:ContractQuote[];error:string};

// gamma-api silently caps `limit` well below what you ask for (observed: a
// request for 500 came back with only 100 rows) and has no cursor — you
// page it with `offset`, and the only reliable "no more pages" signal is a
// page shorter than the requested page size. Split out as a pure function
// (page-fetching injected) so pagination itself is unit-testable without a
// network call; `maxPages` is a safety bound, not a real expectation.
//
// Known gap: this only reads the general /markets endpoint. Polymarket's
// sports player-prop markets may be organized under /events or a
// sports-specific grouping this doesn't query yet — if /markets alone comes
// back thin on player props relative to what's visible on polymarket.com,
// that's the next thing to check, not evidence props don't exist there.
export async function paginatePolymarketMarkets(
 fetchPage:(offset:number,limit:number)=>Promise<GammaMarket[]>,
 pageSize=100,
 maxPages=20
):Promise<GammaMarket[]>{
 const rows:GammaMarket[]=[];
 for(let page=0;page<maxPages;page++){
  const pageRows=await fetchPage(page*pageSize,pageSize);
  rows.push(...pageRows);
  if(pageRows.length<pageSize)break;
 }
 return rows;
}

export async function fetchPolymarketMarkets(
 baseUrl=process.env.POLYMARKET_GAMMA_URL||'https://gamma-api.polymarket.com/markets',
 pageSize=100
):Promise<PolymarketFetchResult>{
 try{
  const rows=await paginatePolymarketMarkets(async(offset,limit)=>{
   const controller=new AbortController();
   const timer=setTimeout(()=>controller.abort(),8000);
   try{
    const url=new URL(baseUrl);
    url.searchParams.set('closed','false');
    url.searchParams.set('order','volumeNum');
    url.searchParams.set('ascending','false');
    url.searchParams.set('limit',String(limit));
    url.searchParams.set('offset',String(offset));
    const res=await fetch(url,{headers:{Accept:'application/json'},signal:controller.signal});
    if(!res.ok)throw new Error(`HTTP ${res.status}`);
    return await res.json() as GammaMarket[];
   }finally{
    clearTimeout(timer);
   }
  },pageSize);
  return {ok:true,quotes:normalizePolymarketMarkets(rows)};
 }catch(error){
  return {ok:false,quotes:[],error:error instanceof Error?error.message:'Polymarket request failed'};
 }
}
