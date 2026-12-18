import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import ts from 'typescript';

const transpile=src=>ts.transpileModule(src,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText;
const toDataUrl=js=>'data:text/javascript;base64,'+Buffer.from(js).toString('base64');
const read=p=>readFileSync(new URL(p,import.meta.url),'utf8');

const source=read('../src/lib/strategies/logicalConsistency.ts')
 .replace("import type {ContractQuote,FeeModel,Opportunity} from '../types';\n","");
const {evaluateImplicationBound,evaluateExhaustiveGroupUnderround,evaluateExhaustiveGroupOverround}=
 await import(toDataUrl(transpile(source)));

const quote=(venue,title,overrides={})=>({
 id:venue+':'+title,venue,category:'POLITICS',title,analyticsOnly:true,executionEnabled:false,...overrides
});
const fees=(takerFeeRate=.01)=>({takerFeeRate});
const assertion=(label='Race field',note='manually confirmed candidate list against official ballot')=>({groupLabel:label,verificationNote:note});

test('implication bound flags a violation when the subset event is priced above its superset',()=>{
 const winsGeneral=quote('Kalshi','Jane Smith wins the general election',{yesBid:.40,yesAsk:.42});
 const wonPrimary=quote('Kalshi','Jane Smith wins the primary',{yesBid:.30,yesAsk:.32});
 const opportunity=evaluateImplicationBound(winsGeneral,wonPrimary,'winning the general requires having won the primary');
 assert.ok(opportunity);
 assert.equal(opportunity.strategy,'logical-implication-bound');
 assert.equal(opportunity.status,'candidate');
 assert.match(opportunity.reason,/NOT been independently verified/);
 assert.ok(opportunity.estimatedProfitPerDollar>0);
});

test('implication bound does not flag a respected bound or a small gap within tolerance',()=>{
 const winsGeneral=quote('Kalshi','Jane Smith wins the general election',{yesBid:.20,yesAsk:.22});
 const wonPrimary=quote('Kalshi','Jane Smith wins the primary',{yesBid:.30,yesAsk:.32});
 assert.equal(evaluateImplicationBound(winsGeneral,wonPrimary,'x'),null);

 // margin of .01 (.31 vs .30) is within the default .02 tolerance
 const withinTolerance=quote('Kalshi','Jane Smith wins the general election',{yesBid:.30,yesAsk:.32});
 const nearlyEqualPrimary=quote('Kalshi','Jane Smith wins the primary',{yesBid:.29,yesAsk:.31});
 assert.equal(evaluateImplicationBound(withinTolerance,nearlyEqualPrimary,'x'),null);
});

test('implication bound returns null without enough quote data on either side',()=>{
 const noData=quote('Kalshi','Jane Smith wins the general election',{});
 const hasData=quote('Kalshi','Jane Smith wins the primary',{yesBid:.3});
 assert.equal(evaluateImplicationBound(noData,hasData,'x'),null);
});

test('exhaustive group underround finds a guaranteed profit when YES asks sum under $1',()=>{
 const outcomes=[
  quote('Kalshi','Candidate A wins',{yesAsk:.30}),
  quote('Kalshi','Candidate B wins',{yesAsk:.35}),
  quote('Kalshi','Candidate C wins',{yesAsk:.30})
 ];
 const opportunity=evaluateExhaustiveGroupUnderround(outcomes,assertion(),fees());
 assert.ok(opportunity);
 assert.equal(opportunity.strategy,'exhaustive-group-underround');
 assert.equal(opportunity.legs.length,3);
 assert.match(opportunity.reason,/confirm completeness/);
 // sum .95, fee .0095, net .9595, profit .0405
 assert.ok(Math.abs(opportunity.estimatedProfitPerDollar-.0405)<1e-9);
});

test('exhaustive group underround returns null when YES asks sum to $1 or more, too few outcomes, or missing data',()=>{
 assert.equal(evaluateExhaustiveGroupUnderround([
  quote('Kalshi','A',{yesAsk:.34}),quote('Kalshi','B',{yesAsk:.33}),quote('Kalshi','C',{yesAsk:.34})
 ],assertion(),fees()),null);
 assert.equal(evaluateExhaustiveGroupUnderround([quote('Kalshi','A',{yesAsk:.3})],assertion(),fees()),null);
 assert.equal(evaluateExhaustiveGroupUnderround([
  quote('Kalshi','A',{yesAsk:.3}),quote('Kalshi','B',{})
 ],assertion(),fees()),null);
});

test('exhaustive group overround finds a guaranteed profit when NO asks sum under (n-1)',()=>{
 const outcomes=[
  quote('Kalshi','Candidate A wins',{noAsk:.60}),
  quote('Kalshi','Candidate B wins',{noAsk:.60}),
  quote('Kalshi','Candidate C wins',{noAsk:.60})
 ];
 const opportunity=evaluateExhaustiveGroupOverround(outcomes,assertion(),fees());
 assert.ok(opportunity);
 assert.equal(opportunity.strategy,'exhaustive-group-overround');
 // total 1.8, guaranteed payout 2, scaled cost .9, fee .009, net .909, profit .091
 assert.ok(Math.abs(opportunity.estimatedProfitPerDollar-.091)<1e-9);
});

test('exhaustive group overround returns null when NO asks do not clear (n-1) after fees',()=>{
 const outcomes=[
  quote('Kalshi','Candidate A wins',{noAsk:.70}),
  quote('Kalshi','Candidate B wins',{noAsk:.70}),
  quote('Kalshi','Candidate C wins',{noAsk:.70})
 ];
 assert.equal(evaluateExhaustiveGroupOverround(outcomes,assertion(),fees()),null);
});
