import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import ts from 'typescript';

const transpile=src=>ts.transpileModule(src,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText;
const toDataUrl=js=>'data:text/javascript;base64,'+Buffer.from(js).toString('base64');
const read=p=>readFileSync(new URL(p,import.meta.url),'utf8');

const signatureUrl=toDataUrl(transpile(
 read('../src/lib/contractSignature.ts').replace("import type {ContractQuote,MarketCategory} from './types';\n","")
));
const crossVenueUrl=toDataUrl(transpile(
 read('../src/lib/strategies/crossVenueArbitrage.ts')
  .replace("import type {ContractQuote,FeeModel,Opportunity} from '../types';\n","")
  .replace("from '../contractSignature.ts'","from '"+signatureUrl+"'")
));
const overroundUrl=toDataUrl(transpile(
 read('../src/lib/strategies/singleVenueOverround.ts').replace("import type {ContractQuote,FeeModel,Opportunity} from '../types';\n","")
));
const calendarUrl=toDataUrl(transpile(
 read('../src/lib/strategies/calendarTermStructure.ts')
  .replace("import type {ContractQuote,Opportunity} from '../types';\n","")
  .replace("from '../contractSignature.ts'","from '"+signatureUrl+"'")
));
const cryptoStrikeUrl=toDataUrl(transpile(
 read('../src/lib/strategies/cryptoStrikeMispricing.ts')
  .replace("import type {ContractQuote,Opportunity} from '../types';\n","")
));
const comboExoticUrl=toDataUrl(transpile(
 read('../src/lib/strategies/comboExoticNoMispricing.ts')
  .replace("import type {ContractQuote,FeeModel,Opportunity} from '../types';\n","")
));

let runnerSource=read('../src/lib/runner.ts');
runnerSource=runnerSource
 .replace("import type {ContractQuote,DiscoveredEvent,FeeModel,Opportunity} from './types';\n","")
 .replace(/^import \{fetchKalshiMarkets\}.*\n/m,"")
 .replace(/^import \{fetchKalshiMarketsBySeries\}.*\n/m,"")
 .replace(/^import \{fetchPolymarketMarkets\}.*\n/m,"")
 .replace(/^import \{fetchKalshiEvents\}.*\n/m,"")
 .replace(/^import \{fetchPolymarketEvents\}.*\n/m,"")
 .replace(/^import \{fetchEventMarketsBatch\}.*\n/m,"")
 .replace(/^import \{fetchCryptoSpotPrices\}.*\n/m,"")
 .replace(/^import \{PLAYER_PROP_SERIES_TICKERS\}.*\n/m,"")
 .replace(/^import \{buildEventCategoryIndex,applyEventCategoryJoin\}.*\n/m,"")
 .replace("from './strategies/crossVenueArbitrage.ts'","from '"+crossVenueUrl+"'")
 .replace("from './strategies/singleVenueOverround.ts'","from '"+overroundUrl+"'")
 .replace("from './strategies/calendarTermStructure.ts'","from '"+calendarUrl+"'")
 .replace("from './strategies/cryptoStrikeMispricing.ts'","from '"+cryptoStrikeUrl+"'")
 .replace("from './strategies/comboExoticNoMispricing.ts'","from '"+comboExoticUrl+"'");

const {scanAllStrategies,categoryBreakdownOf,DEFAULT_FEES}=await import(toDataUrl(transpile(runnerSource)));

const quote=(venue,category,title,overrides={})=>({
 id:venue+':'+title,venue,category,title,expiresAt:'2026-12-31',analyticsOnly:true,executionEnabled:false,...overrides
});

test('scanAllStrategies runs every automatic strategy and returns all five keys',()=>{
 const cheap=quote('Kalshi','CRYPTO','Will Bitcoin be above $100,000 on Dec 31?',{yesAsk:.30,yesBid:.28});
 const expensive=quote('Polymarket','CRYPTO','Bitcoin above 100k by Dec 31?',{yesAsk:.80,yesBid:.75});
 const result=scanAllStrategies([cheap,expensive],DEFAULT_FEES);
 assert.ok(Array.isArray(result.crossVenueArbitrage));
 assert.ok(Array.isArray(result.singleVenueOverround));
 assert.ok(Array.isArray(result.calendarTermStructure));
 assert.ok(Array.isArray(result.cryptoStrikeMispricing));
 assert.ok(Array.isArray(result.comboExoticNoMispricing));
 assert.equal(result.crossVenueArbitrage.length,1);
});

test('scanAllStrategies finds nothing when quotes are empty or non-overlapping',()=>{
 const result=scanAllStrategies([],DEFAULT_FEES);
 assert.deepEqual(result.crossVenueArbitrage,[]);
 assert.deepEqual(result.singleVenueOverround,[]);
 assert.deepEqual(result.calendarTermStructure,[]);
 assert.deepEqual(result.cryptoStrikeMispricing,[]);
 assert.deepEqual(result.comboExoticNoMispricing,[]);
});

test('scanAllStrategies wires cryptoSpotPrices/now through to cryptoStrikeMispricing',()=>{
 const now='2026-12-25T20:29:00Z'; // 60s before close
 const btc=quote('Kalshi','CRYPTO','BTC price up in next 15 mins?',{
  id:'kalshi:KXBTC15M-26DEC251530-30',
  strikePrice:49327.9,strikeType:'greater_or_equal',
  expiresAt:'2026-12-25T20:30:00Z',yesAsk:0.34,yesBid:0.33
 });
 const result=scanAllStrategies([btc],DEFAULT_FEES,{BTC:50200},now);
 assert.equal(result.cryptoStrikeMispricing.length,1);
 assert.equal(result.cryptoStrikeMispricing[0].strategy,'crypto-strike-mispricing');
});

test('categoryBreakdownOf counts quotes per category across venues',()=>{
 const breakdown=categoryBreakdownOf([
  quote('Kalshi','CRYPTO','a'),
  quote('Polymarket','CRYPTO','b'),
  quote('Kalshi','SPORTS','c'),
  quote('Kalshi','OTHER','d')
 ]);
 assert.deepEqual(breakdown,{CRYPTO:2,SPORTS:1,OTHER:1});
});

test('categoryBreakdownOf returns an empty object for no quotes',()=>{
 assert.deepEqual(categoryBreakdownOf([]),{});
});
