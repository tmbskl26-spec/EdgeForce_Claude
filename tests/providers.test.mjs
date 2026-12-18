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

const {normalizeKalshiMarkets}=await loadProvider('../src/lib/providers/kalshi.ts');
const {normalizePolymarketMarkets}=await loadProvider('../src/lib/providers/polymarket.ts');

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

test('normalizeKalshiMarkets drops non-positive or non-numeric prices',()=>{
 const quotes=normalizeKalshiMarkets({markets:[
  {ticker:'A',title:'Zero-priced market',yes_bid_dollars:'0',yes_ask_dollars:'0'},
  {ticker:'B',title:'Garbage price',yes_bid_dollars:'not-a-number'}
 ]});
 assert.equal(quotes.length,0);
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

test('normalizePolymarketMarkets rejects out-of-range probabilities as bad data',()=>{
 const quotes=normalizePolymarketMarkets([
  {id:'1',question:'Bad data market',bestBid:'1.5',bestAsk:'-0.2'}
 ]);
 assert.equal(quotes.length,0);
});
