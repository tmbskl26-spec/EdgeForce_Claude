import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import ts from 'typescript';

const transpile=src=>ts.transpileModule(src,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText;
const toDataUrl=js=>'data:text/javascript;base64,'+Buffer.from(js).toString('base64');
const read=p=>readFileSync(new URL(p,import.meta.url),'utf8');

const categoryUrl=toDataUrl(transpile(
 read('../src/lib/categoryClassifier.ts').replace("import type {MarketCategory} from './types';\n","")
));

function loadProvider(path){
 const source=read(path)
  .replace("import type {ContractQuote,MarketCategory} from '../types';\n","")
  .replace("from '../categoryClassifier.ts'","from '"+categoryUrl+"'");
 return import(toDataUrl(transpile(source)));
}

const {normalizeKalshiMarkets,paginateKalshiMarkets}=await loadProvider('../src/lib/providers/kalshi.ts');
const {normalizePolymarketMarkets,paginatePolymarketMarkets}=await loadProvider('../src/lib/providers/polymarket.ts');

test('normalizeKalshiMarkets builds a joined title, classifies category, and keeps only quoted markets',()=>{
 const quotes=normalizeKalshiMarkets({markets:[
  {ticker:'BTC-100K',title:'Bitcoin above $100,000?',subtitle:'$100,000 or above',yes_sub_title:'Yes',
   yes_bid_dollars:'0.42',yes_ask_dollars:'0.45',volume_fp:'1200',close_time:'2026-12-31T23:59:00Z'},
  {ticker:'NO-QUOTE',title:'Unquoted market'}
 ]});
 assert.equal(quotes.length,1);
 const q=quotes[0];
 assert.equal(q.venue,'Kalshi');
 assert.equal(q.category,'CRYPTO');
 assert.equal(q.title,'Bitcoin above $100,000? — $100,000 or above — Yes');
 assert.equal(q.yesBid,.42);
 assert.equal(q.yesAsk,.45);
 assert.equal(q.volume,1200);
 assert.equal(q.expiresAt,'2026-12-31T23:59:00Z');
 assert.equal(q.noAsk,undefined); // no real two-sided NO quote from this endpoint
 assert.equal(q.analyticsOnly,true);
 assert.equal(q.executionEnabled,false);
});

test('normalizeKalshiMarkets passes through event_ticker (falling back to series_ticker) as eventId for the event-category join',()=>{
 const quotes=normalizeKalshiMarkets({markets:[
  {ticker:'A',event_ticker:'EVT-1',series_ticker:'SER-1',title:'With event ticker',yes_bid_dollars:'0.5'},
  {ticker:'B',series_ticker:'SER-2',title:'Series ticker only',yes_bid_dollars:'0.5'},
  {ticker:'C',title:'Neither',yes_bid_dollars:'0.5'}
 ]});
 assert.equal(quotes[0].eventId,'EVT-1');
 assert.equal(quotes[1].eventId,'SER-2');
 assert.equal(quotes[2].eventId,undefined);
});

test('normalizeKalshiMarkets reads floor_strike/cap_strike and strike_type for a strike-type market',()=>{
 const quotes=normalizeKalshiMarkets({markets:[
  {ticker:'KXBTC15M-26DEC251530-30',title:'BTC price up in next 15 mins?',
   yes_bid_dollars:'0.33',yes_ask_dollars:'0.34',floor_strike:49327.9,strike_type:'greater_or_equal'},
  {ticker:'KXSOMETHING-1',title:'A cap-strike market',
   yes_bid_dollars:'0.5',cap_strike:100,strike_type:'less_or_equal'},
  {ticker:'KXNOSTRIKE-1',title:'No strike fields at all',yes_bid_dollars:'0.5'}
 ]});
 assert.equal(quotes[0].strikePrice,49327.9);
 assert.equal(quotes[0].strikeType,'greater_or_equal');
 assert.equal(quotes[1].strikePrice,100);
 assert.equal(quotes[1].strikeType,'less_or_equal');
 assert.equal(quotes[2].strikePrice,undefined);
 assert.equal(quotes[2].strikeType,undefined);
});

test('normalizeKalshiMarkets drops non-positive or non-numeric prices',()=>{
 const quotes=normalizeKalshiMarkets({markets:[
  {ticker:'A',title:'Zero-priced market',yes_bid_dollars:'0',yes_ask_dollars:'0'},
  {ticker:'B',title:'Garbage price',yes_bid_dollars:'not-a-number'}
 ]});
 assert.equal(quotes.length,0);
});

// Real bug found live (2026-12-27), once Kalshi's standalone player-prop
// series were actually being fetched: every one of these titles came out
// doubled -- "Ayo Dosunmu: 30+ points — Ayo Dosunmu: 30+" -- because
// yes_sub_title ("Ayo Dosunmu: 30+") is a shorter prefix of title ("Ayo
// Dosunmu: 30+ points"), not an exact duplicate, so the old exact-match
// dedup didn't catch it.
test('normalizeKalshiMarkets drops a part that is a strict prefix of another kept part instead of joining both (live player-prop title shape, 2026-12-27)',()=>{
 const quotes=normalizeKalshiMarkets({markets:[
  {ticker:'A',title:'Ayo Dosunmu: 30+ points',yes_sub_title:'Ayo Dosunmu: 30+',yes_bid_dollars:'0.06',yes_ask_dollars:'0.09'}
 ]});
 assert.equal(quotes[0].title,'Ayo Dosunmu: 30+ points');
});

test('normalizeKalshiMarkets parses combo legs, allowed_leg_misses, and a real no_ask_dollars (live combo-market shape, 2026-12-30)',()=>{
 const quotes=normalizeKalshiMarkets({markets:[
  {
   ticker:'KXMVECROSSCATEGORY-X',title:'yes Auburn,yes Kentucky,yes Nebraska',
   yes_bid_dollars:'0.02',yes_ask_dollars:'0.04',
   no_bid_dollars:'0.95',no_ask_dollars:'0.97',
   allowed_leg_misses:0,
   mve_selected_legs:[
    {event_ticker:'KXNCAAFGAME-A',market_ticker:'KXNCAAFGAME-A-AUB',side:'yes'},
    {event_ticker:'KXNCAAFGAME-B',market_ticker:'KXNCAAFGAME-B-UK',side:'yes'},
    {event_ticker:'KXNCAAFGAME-C',market_ticker:'KXNCAAFGAME-C-NEB',side:'yes'}
   ]
  }
 ]});
 assert.equal(quotes.length,1);
 assert.equal(quotes[0].noAsk,0.97);
 assert.equal(quotes[0].allowedLegMisses,0);
 assert.deepEqual(quotes[0].comboLegs,[
  {eventTicker:'KXNCAAFGAME-A',marketTicker:'KXNCAAFGAME-A-AUB',side:'yes'},
  {eventTicker:'KXNCAAFGAME-B',marketTicker:'KXNCAAFGAME-B-UK',side:'yes'},
  {eventTicker:'KXNCAAFGAME-C',marketTicker:'KXNCAAFGAME-C-NEB',side:'yes'}
 ]);
});

test('normalizeKalshiMarkets leaves comboLegs/allowedLegMisses/noAsk unset for an ordinary (non-combo) market',()=>{
 const quotes=normalizeKalshiMarkets({markets:[
  {ticker:'KXNBAPTS-X',title:'Ayo Dosunmu: 30+ points',yes_bid_dollars:'0.06',yes_ask_dollars:'0.09'}
 ]});
 assert.equal(quotes[0].comboLegs,undefined);
 assert.equal(quotes[0].allowedLegMisses,undefined);
 assert.equal(quotes[0].noAsk,undefined);
});

test('normalizePolymarketMarkets reads bestBid/bestAsk, classifies category, and filters unquoted rows',()=>{
 const quotes=normalizePolymarketMarkets([
  {id:'1',question:'Will Bitcoin be above $100,000?',category:'Crypto',bestBid:'0.40',bestAsk:'0.44',
   volumeNum:5000,endDate:'2026-12-31T00:00:00Z'},
  {id:'2',question:'Unquoted market'}
 ]);
 assert.equal(quotes.length,1);
 const q=quotes[0];
 assert.equal(q.venue,'Polymarket');
 assert.equal(q.category,'CRYPTO');
 assert.equal(q.yesBid,.40);
 assert.equal(q.yesAsk,.44);
 assert.equal(q.volume,5000);
 assert.equal(q.expiresAt,'2026-12-31T00:00:00Z');
 assert.equal(q.noAsk,undefined);
});

test('normalizePolymarketMarkets reads eventId directly or from a nested events[0].id for the event-category join',()=>{
 const quotes=normalizePolymarketMarkets([
  {id:'1',question:'Direct eventId',bestBid:'0.5',eventId:'evt-direct'},
  {id:'2',question:'Nested events array',bestBid:'0.5',events:[{id:'evt-nested'}]},
  {id:'3',question:'Neither',bestBid:'0.5'}
 ]);
 assert.equal(quotes[0].eventId,'evt-direct');
 assert.equal(quotes[1].eventId,'evt-nested');
 assert.equal(quotes[2].eventId,undefined);
});

test('normalizePolymarketMarkets rejects out-of-range probabilities as bad data',()=>{
 const quotes=normalizePolymarketMarkets([
  {id:'1',question:'Bad data market',bestBid:'1.5',bestAsk:'-0.2'}
 ]);
 assert.equal(quotes.length,0);
});

test('paginateKalshiMarkets follows the cursor until the server stops returning one',()=>{
 const pages=[
  {markets:[{ticker:'A'},{ticker:'B'}],cursor:'next-1'},
  {markets:[{ticker:'C'}],cursor:'next-2'},
  {markets:[{ticker:'D'}]} // no cursor: last page
 ];
 let calls=0;
 const rows=paginateKalshiMarkets(async cursor=>{
  assert.equal(cursor,calls===0?undefined:`next-${calls}`);
  return pages[calls++];
 });
 return rows.then(result=>{
  assert.equal(calls,3);
  assert.deepEqual(result.map(r=>r.ticker),['A','B','C','D']);
 });
});

test('paginateKalshiMarkets stops at maxPages even if the server keeps sending a cursor',async()=>{
 let calls=0;
 const rows=await paginateKalshiMarkets(async()=>{
  calls++;
  return {markets:[{ticker:String(calls)}],cursor:'always-more'};
 },3);
 assert.equal(calls,3);
 assert.equal(rows.length,3);
});

test('paginateKalshiMarkets stops immediately on an empty page',async()=>{
 let calls=0;
 const rows=await paginateKalshiMarkets(async()=>{
  calls++;
  return {markets:[],cursor:'should-be-ignored'};
 });
 assert.equal(calls,1);
 assert.equal(rows.length,0);
});

test('paginatePolymarketMarkets pages by offset until a short page signals the end',async()=>{
 const pages=[
  Array.from({length:3},(_,i)=>({id:String(i)})),
  Array.from({length:3},(_,i)=>({id:String(3+i)})),
  Array.from({length:1},(_,i)=>({id:String(6+i)})) // shorter than pageSize: last page
 ];
 const calls=[];
 const rows=await paginatePolymarketMarkets(async(offset,limit)=>{
  calls.push([offset,limit]);
  return pages[calls.length-1];
 },3);
 assert.deepEqual(calls,[[0,3],[3,3],[6,3]]);
 assert.equal(rows.length,7);
});

test('paginatePolymarketMarkets stops at maxPages even if every page is full',async()=>{
 let calls=0;
 const rows=await paginatePolymarketMarkets(async(offset,limit)=>{
  calls++;
  return Array.from({length:limit},(_,i)=>({id:String(offset+i)}));
 },5,4);
 assert.equal(calls,4);
 assert.equal(rows.length,20);
});

const {normalizeCryptoSpotPrices}=await loadProvider('../src/lib/providers/cryptoSpot.ts');

test('normalizeCryptoSpotPrices maps CoinGecko ids back to asset symbols, dropping missing/invalid ones',()=>{
 const prices=normalizeCryptoSpotPrices(['BTC','ETH','XRP','SOL'],{
  bitcoin:{usd:67234.12},
  ethereum:{usd:0}, // zero is not a valid price
  // ripple missing entirely
  solana:{usd:150.5}
 });
 assert.deepEqual(prices,{BTC:67234.12,SOL:150.5});
});

test('normalizeCryptoSpotPrices returns an empty object for an empty payload',()=>{
 assert.deepEqual(normalizeCryptoSpotPrices(['BTC'],{}),{});
});
