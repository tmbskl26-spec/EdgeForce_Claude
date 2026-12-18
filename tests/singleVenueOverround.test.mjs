import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import ts from 'typescript';

const transpile=src=>ts.transpileModule(src,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText;
const toDataUrl=js=>'data:text/javascript;base64,'+Buffer.from(js).toString('base64');
const read=p=>readFileSync(new URL(p,import.meta.url),'utf8');

const source=read('../src/lib/strategies/singleVenueOverround.ts')
 .replace("import type {ContractQuote,FeeModel,Opportunity} from '../types';\n","");
const {evaluateSingleVenueOverround,scanSingleVenueOverround}=await import(toDataUrl(transpile(source)));

const quote=(venue,overrides={})=>({
 id:venue+':m1',venue,category:'CRYPTO',title:'Will Bitcoin be above $100,000?',analyticsOnly:true,executionEnabled:false,...overrides
});
const fees=(takerFeeRate=.01)=>({takerFeeRate});

test('finds a guaranteed profit when YES+NO ask sum under $1 after fees',()=>{
 const q=quote('Kalshi',{yesAsk:.45,noAsk:.48});
 const opportunity=evaluateSingleVenueOverround(q,fees());
 assert.ok(opportunity);
 assert.equal(opportunity.strategy,'single-venue-overround');
 assert.equal(opportunity.status,'candidate');
 assert.equal(opportunity.legs.length,1);
 assert.equal(opportunity.analyticsOnly,true);
 assert.equal(opportunity.executionEnabled,false);
 // gross .93, fee .0093, net .9393, profit .0607
 assert.ok(Math.abs(opportunity.estimatedProfitPerDollar-.0607)<1e-9);
});

test('returns null when YES+NO ask sum is at or above $1 after fees',()=>{
 assert.equal(evaluateSingleVenueOverround(quote('Kalshi',{yesAsk:.51,noAsk:.50}),fees()),null);
 assert.equal(evaluateSingleVenueOverround(quote('Kalshi',{yesAsk:.5,noAsk:.5}),fees()),null); // exactly $1 before fee, fee pushes negative
});

test('returns null when either side is unquoted',()=>{
 assert.equal(evaluateSingleVenueOverround(quote('Kalshi',{yesAsk:.4}),fees()),null);
 assert.equal(evaluateSingleVenueOverround(quote('Kalshi',{noAsk:.4}),fees()),null);
});

test('scanSingleVenueOverround filters and sorts best-first',()=>{
 const results=scanSingleVenueOverround([
  quote('Kalshi',{yesAsk:.45,noAsk:.48}),
  quote('Polymarket',{yesAsk:.60,noAsk:.55}),
  quote('Hypothetical',{yesAsk:.30,noAsk:.20})
 ],fees());
 assert.equal(results.length,2);
 assert.equal(results[0].legs[0].venue,'Hypothetical');
 assert.ok(results[0].estimatedProfitPerDollar>results[1].estimatedProfitPerDollar);
});
