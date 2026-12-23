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
const polymarketUrl=toDataUrl(transpile(
 read('../src/lib/providers/polymarket.ts')
  .replace("import type {ContractQuote,MarketCategory} from '../types';\n","")
  .replace("from '../categoryClassifier.ts'","from '"+categoryUrl+"'")
));

let source=read('../src/lib/providers/polymarketEventMarkets.ts');
source=source
 .replace("import type {ContractQuote} from '../types';\n","")
 .replace("from './polymarket.ts'","from '"+polymarketUrl+"'");

const {normalizeEventMarkets,fetchEventMarketsBatch}=await import(toDataUrl(transpile(source)));

test('normalizeEventMarkets pulls the nested markets array out of one /events?slug= response and stamps eventId on every quote',()=>{
 const payload=[{
  id:'1515480',
  slug:'nba-ind-lac-2026-12-20',
  markets:[
   {id:'7626552',question:'Pacers vs. Clippers',bestBid:'0.64',bestAsk:'0.66'},
   {id:'7700001',question:'Aaron Nesmith Over 1.5 Rebounds?',bestBid:'0.3',bestAsk:'0.33'}
  ]
 }];
 const quotes=normalizeEventMarkets('1515480',payload);
 assert.equal(quotes.length,2);
 assert.ok(quotes.every(q=>q.eventId==='1515480'));
 assert.equal(quotes[1].category,'SPORTS'); // "rebounds" keyword
 assert.equal(quotes[1].id,'polymarket:7700001');
});

test('normalizeEventMarkets returns nothing for an empty or missing markets array, without throwing',()=>{
 assert.deepEqual(normalizeEventMarkets('x',[]),[]);
 assert.deepEqual(normalizeEventMarkets('x',[{id:'x',slug:'x'}]),[]);
});

test('fetchEventMarketsBatch fetches every event id, tolerates individual failures, and reports what happened',async()=>{
 const calls=[];
 const fakeFetch=async url=>{
  const u=new URL(url);
  const slug=u.searchParams.get('slug');
  calls.push(slug);
  if(slug==='bad-event')return {ok:false,status:500,json:async()=>[]};
  return {ok:true,status:200,json:async()=>[{id:slug,slug,markets:[
   {id:slug+'-m1',question:'Some player Over 2.5 Assists?',bestBid:'0.4',bestAsk:'0.42'}
  ]}]};
 };
 const originalFetch=globalThis.fetch;
 globalThis.fetch=fakeFetch;
 try{
  const result=await fetchEventMarketsBatch(['ev1','bad-event','ev2'],{concurrency:2});
  assert.equal(result.attempted,3);
  assert.deepEqual(result.failedEventIds,['bad-event']);
  assert.equal(result.quotes.length,2); // ev1 and ev2 each contributed one quote; bad-event contributed none
  assert.equal(calls.length,3);
 }finally{
  globalThis.fetch=originalFetch;
 }
});

test('fetchEventMarketsBatch never exceeds the given concurrency',async()=>{
 let inFlight=0,maxInFlight=0;
 const fakeFetch=async url=>{
  inFlight++;
  maxInFlight=Math.max(maxInFlight,inFlight);
  await new Promise(r=>setTimeout(r,5));
  inFlight--;
  const slug=new URL(url).searchParams.get('slug');
  return {ok:true,status:200,json:async()=>[{id:slug,slug,markets:[]}]};
 };
 const originalFetch=globalThis.fetch;
 globalThis.fetch=fakeFetch;
 try{
  const ids=Array.from({length:20},(_,i)=>'ev'+i);
  await fetchEventMarketsBatch(ids,{concurrency:3});
  assert.ok(maxInFlight<=3,`expected at most 3 concurrent requests, saw ${maxInFlight}`);
 }finally{
  globalThis.fetch=originalFetch;
 }
});
