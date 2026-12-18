import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import ts from 'typescript';

const transpile=src=>ts.transpileModule(src,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText;
const toDataUrl=js=>'data:text/javascript;base64,'+Buffer.from(js).toString('base64');
const read=p=>readFileSync(new URL(p,import.meta.url),'utf8');

const strip=(src,...imports)=>imports.reduce((s,i)=>s.replace(i,''),src);

const signatureUrl=toDataUrl(transpile(
 strip(read('../src/lib/contractSignature.ts'),"import type {ContractQuote,MarketCategory} from './types';\n")
));

let strategySource=read('../src/lib/strategies/crossVenueArbitrage.ts');
strategySource=strategySource
 .replace("import type {ContractQuote,FeeModel,Opportunity} from '../types';\n","")
 .replace("from '../contractSignature.ts'","from '"+signatureUrl+"'");

const {evaluateCrossVenuePair,scanCrossVenueArbitrage}=await import(toDataUrl(transpile(strategySource)));

const quote=(venue,category,title,overrides={})=>({
 id:venue+':'+title,venue,category,title,expiresAt:'2026-12-31',analyticsOnly:true,executionEnabled:false,...overrides
});
const fees=(takerFeeRate=.01)=>({takerFeeRate});

test('finds a guaranteed-profit pair when combined cost undercuts $1 after fees',()=>{
 const a=quote('Kalshi','CRYPTO','Will Bitcoin be above $100,000 on Dec 31?',{yesAsk:.40,yesBid:.38});
 const b=quote('Polymarket','CRYPTO','Bitcoin above 100k by Dec 31?',{yesAsk:.65,yesBid:.55});
 // Buy YES on Kalshi at .40, buy NO on Polymarket at (1-.55)=.45 -> cost .85 + 1% fee -> ~.8585, profit ~.1415
 const opportunity=evaluateCrossVenuePair(a,b,fees());
 assert.ok(opportunity);
 assert.equal(opportunity.status,'candidate');
 assert.equal(opportunity.analyticsOnly,true);
 assert.equal(opportunity.executionEnabled,false);
 assert.ok(opportunity.estimatedProfitPerDollar>0);
 assert.ok(opportunity.estimatedProfitPerDollar<1);
});

test('returns null when quotes are not equivalent contracts (different thresholds)',()=>{
 const a=quote('Kalshi','CRYPTO','Will Bitcoin be above $90,000 on Dec 31?',{yesAsk:.40,yesBid:.38});
 const b=quote('Polymarket','CRYPTO','Will Bitcoin be above $100,000 on Dec 31?',{yesAsk:.30,yesBid:.28});
 assert.equal(evaluateCrossVenuePair(a,b,fees()),null);
});

test('returns null when combined cost plus fees leaves no profit',()=>{
 const a=quote('Kalshi','CRYPTO','Will Bitcoin be above $100,000 on Dec 31?',{yesAsk:.55,yesBid:.53});
 const b=quote('Polymarket','CRYPTO','Bitcoin above 100k by Dec 31?',{yesAsk:.55,yesBid:.50});
 // cheapest combo: yes .55 (Kalshi) + no (1-.50)=.50 (Poly) = 1.05, already over $1 before fees
 assert.equal(evaluateCrossVenuePair(a,b,fees()),null);
});

test('returns null when neither leg has enough quote data',()=>{
 const a=quote('Kalshi','CRYPTO','Will Bitcoin be above $100,000 on Dec 31?',{});
 const b=quote('Polymarket','CRYPTO','Bitcoin above 100k by Dec 31?',{yesAsk:.40});
 assert.equal(evaluateCrossVenuePair(a,b,fees()),null);
});

test('scanCrossVenueArbitrage sorts opportunities best-first and skips same-venue pairs',()=>{
 const cheap=quote('Kalshi','CRYPTO','Will Bitcoin be above $100,000 on Dec 31?',{yesAsk:.30,yesBid:.28});
 const expensive=quote('Polymarket','CRYPTO','Bitcoin above 100k by Dec 31?',{yesAsk:.80,yesBid:.75});
 const duplicateVenue=quote('Kalshi','CRYPTO','Will Bitcoin be above $100,000 on Dec 31?',{yesAsk:.31,yesBid:.29});
 const results=scanCrossVenueArbitrage([cheap,expensive,duplicateVenue],fees());
 assert.ok(results.length>=1);
 for(const opp of results){
  assert.notEqual(opp.legs[0].venue,opp.legs[1].venue);
 }
 for(let i=1;i<results.length;i++){
  assert.ok(results[i-1].estimatedProfitPerDollar>=results[i].estimatedProfitPerDollar);
 }
});
