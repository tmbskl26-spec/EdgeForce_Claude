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

let strategySource=read('../src/lib/strategies/calendarTermStructure.ts');
strategySource=strategySource
 .replace("import type {ContractQuote,Opportunity} from '../types';\n","")
 .replace("from '../contractSignature.ts'","from '"+signatureUrl+"'");

const {evaluateCalendarPair,scanCalendarTermStructure}=await import(toDataUrl(transpile(strategySource)));

const quote=(venue,title,expiresAt,overrides={})=>({
 id:venue+':'+title,venue,category:'CRYPTO',title,expiresAt,analyticsOnly:true,executionEnabled:false,...overrides
});

test('flags a violation when the earlier-expiry contract is priced higher than the later one',()=>{
 const earlier=quote('Kalshi','Will Bitcoin be above $100,000 by Dec 31, 2026?','2026-12-31',{yesBid:.60,yesAsk:.62});
 const later=quote('Polymarket','Will Bitcoin be above $100,000 by Jan 31, 2027?','2027-01-31',{yesBid:.45,yesAsk:.47});
 const opportunity=evaluateCalendarPair(earlier,later);
 assert.ok(opportunity);
 assert.equal(opportunity.strategy,'calendar-term-structure');
 assert.equal(opportunity.legs[0].expiresAt,'2026-12-31');
 assert.equal(opportunity.legs[1].expiresAt,'2027-01-31');
 assert.ok(opportunity.estimatedProfitPerDollar>0);
});

test('does not flag normal, monotonic term structure (later >= earlier)',()=>{
 const earlier=quote('Kalshi','Will Bitcoin be above $100,000 by Dec 31, 2026?','2026-12-31',{yesBid:.40,yesAsk:.42});
 const later=quote('Polymarket','Will Bitcoin be above $100,000 by Jan 31, 2027?','2027-01-31',{yesBid:.55,yesAsk:.57});
 assert.equal(evaluateCalendarPair(earlier,later),null);
});

test('ignores a small violation within tolerance',()=>{
 const earlier=quote('Kalshi','Will Bitcoin be above $100,000 by Dec 31, 2026?','2026-12-31',{yesBid:.50,yesAsk:.51});
 const later=quote('Polymarket','Will Bitcoin be above $100,000 by Jan 31, 2027?','2027-01-31',{yesBid:.495,yesAsk:.50});
 assert.equal(evaluateCalendarPair(earlier,later),null);
});

test('does not compare mismatched asset, direction, threshold, or RANGE contracts',()=>{
 const base=quote('Kalshi','Will Bitcoin be above $100,000 by Dec 31, 2026?','2026-12-31',{yesBid:.60,yesAsk:.62});
 const differentThreshold=quote('Polymarket','Will Bitcoin be above $150,000 by Jan 31, 2027?','2027-01-31',{yesBid:.10,yesAsk:.12});
 assert.equal(evaluateCalendarPair(base,differentThreshold),null);

 const differentAsset=quote('Polymarket','Will Ethereum be above $100,000 by Jan 31, 2027?','2027-01-31',{yesBid:.10,yesAsk:.12});
 assert.equal(evaluateCalendarPair(base,differentAsset),null);

 const oppositeDirection=quote('Polymarket','Will Bitcoin be below $100,000 by Jan 31, 2027?','2027-01-31',{yesBid:.90,yesAsk:.92});
 assert.equal(evaluateCalendarPair(base,oppositeDirection),null);

 const range=quote('Polymarket','Will Bitcoin close between $95,000 and $100,000 by Jan 31, 2027?','2027-01-31',{yesBid:.10,yesAsk:.12});
 assert.equal(evaluateCalendarPair(base,range),null);
});

test('rejects "on <date>" snapshot phrasing even when the naive probability check would flag a violation (real false positive found via a live Polymarket run, 2026-12-19)',()=>{
 const earlier=quote('Polymarket','Will the price of Bitcoin be above $46,000 on December 19?','2026-12-19T17:00:00Z',{yesBid:.925,yesAsk:.945});
 const later=quote('Polymarket','Will the price of Bitcoin be above $46,000 on December 20?','2026-12-20T17:00:00Z',{yesBid:.815,yesAsk:.835});
 assert.equal(evaluateCalendarPair(earlier,later),null);
});

test('rejects phrasing with neither an explicit "by" nor an explicit "on <month>" cue (ambiguous — stay conservative)',()=>{
 const earlier=quote('Kalshi','Bitcoin above $100,000 — Dec 31, 2026','2026-12-31',{yesBid:.60,yesAsk:.62});
 const later=quote('Polymarket','Bitcoin above $100,000 — Jan 31, 2027','2027-01-31',{yesBid:.45,yesAsk:.47});
 assert.equal(evaluateCalendarPair(earlier,later),null);
});

test('still flags a violation when only one side is reworded but both keep "by" phrasing',()=>{
 const earlier=quote('Kalshi','Will BTC be above $100,000 by December 31, 2026?','2026-12-31',{yesBid:.60,yesAsk:.62});
 const later=quote('Polymarket','Will BTC trade above $100,000 by January 31, 2027?','2027-01-31',{yesBid:.45,yesAsk:.47});
 const opportunity=evaluateCalendarPair(earlier,later);
 assert.ok(opportunity);
});

test('scanCalendarTermStructure finds and sorts violations across a mixed quote set',()=>{
 const quotes=[
  quote('Kalshi','Will Bitcoin be above $100,000 by Dec 31, 2026?','2026-12-31',{yesBid:.70,yesAsk:.72}),
  quote('Polymarket','Will Bitcoin be above $100,000 by Jan 31, 2027?','2027-01-31',{yesBid:.40,yesAsk:.42}),
  quote('Kalshi','Will Ethereum be above $5,000 by Dec 31, 2026?','2026-12-31',{yesBid:.30,yesAsk:.32}),
  quote('Polymarket','Will Ethereum be above $5,000 by Jan 31, 2027?','2027-01-31',{yesBid:.45,yesAsk:.47})
 ];
 const results=scanCalendarTermStructure(quotes);
 assert.equal(results.length,1);
 assert.equal(results[0].legs[0].title,quotes[0].title);
});
