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
  return quote;
 }).filter(q=>q.title&&(q.yesBid!==undefined||q.yesAsk!==undefined));
}

export type PolymarketFetchResult=
 |{ok:true;quotes:ContractQuote[]}
 |{ok:false;quotes:ContractQuote[];error:string};

export async function fetchPolymarketMarkets(
 url=process.env.POLYMARKET_GAMMA_URL||'https://gamma-api.polymarket.com/markets?closed=false&limit=500&order=volumeNum&ascending=false'
):Promise<PolymarketFetchResult>{
 const controller=new AbortController();
 const timer=setTimeout(()=>controller.abort(),8000);
 try{
  const res=await fetch(url,{headers:{Accept:'application/json'},signal:controller.signal});
  if(!res.ok)return {ok:false,quotes:[],error:`HTTP ${res.status}`};
  const rows=await res.json() as GammaMarket[];
  return {ok:true,quotes:normalizePolymarketMarkets(rows)};
 }catch(error){
  return {ok:false,quotes:[],error:error instanceof Error?error.message:'Polymarket request failed'};
 }finally{
  clearTimeout(timer);
 }
}
