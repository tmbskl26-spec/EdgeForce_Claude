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

import type {ContractQuote,MarketCategory} from '../types';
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
 const parts=[row.title,row.subtitle,row.yes_sub_title].map(x=>String(x??'').trim()).filter(Boolean);
 return [...new Set(parts)].join(' — ')||`Kalshi ${index+1}`;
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
