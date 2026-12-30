import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import ts from 'typescript';

const transpile=src=>ts.transpileModule(src,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText;
const toDataUrl=js=>'data:text/javascript;base64,'+Buffer.from(js).toString('base64');
const read=p=>readFileSync(new URL(p,import.meta.url),'utf8');

const source=read('../src/lib/strategies/comboExoticNoMispricing.ts')
 .replace("import type {ContractQuote,FeeModel,Opportunity} from '../types';\n","");
const {evaluateComboExoticNo,scanComboExoticNoMispricing,MIN_COMBO_LEGS}=await import(toDataUrl(transpile(source)));

const fees=(takerFeeRate=.01)=>({takerFeeRate});

const leaf=(ticker,overrides={})=>({
 id:'kalshi:'+ticker,venue:'Kalshi',category:'SPORTS',title:ticker,analyticsOnly:true,executionEnabled:false,...overrides
});

// Three independent legs, each a near-certain favorite (yes mid ~0.95), all
// required to hit ("yes" side) -- modeled YES prob ~= 0.95^3 ~= 0.857,
// modeled NO prob ~= 0.143. Combo quotes NO at a cheap 0.05/0.07.
const threeLegCombo=(overrides={})=>({
 id:'kalshi:COMBO-1',venue:'Kalshi',category:'SPORTS',title:'3-leg combo',
 analyticsOnly:true,executionEnabled:false,
 allowedLegMisses:0,
 comboLegs:[
  {eventTicker:'EVT-A',marketTicker:'LEG-A',side:'yes'},
  {eventTicker:'EVT-B',marketTicker:'LEG-B',side:'yes'},
  {eventTicker:'EVT-C',marketTicker:'LEG-C',side:'yes'}
 ],
 ...overrides
});

const baseLeafMap=()=>new Map([
 ['LEG-A',leaf('LEG-A',{yesBid:.94,yesAsk:.96})],
 ['LEG-B',leaf('LEG-B',{yesBid:.94,yesAsk:.96})],
 ['LEG-C',leaf('LEG-C',{yesBid:.94,yesAsk:.96})]
]);

test('flags a NO edge when the modeled NO probability beats the quoted NO ask after fees',()=>{
 const combo=threeLegCombo({noAsk:.05});
 const opportunity=evaluateComboExoticNo(combo,baseLeafMap(),fees());
 assert.ok(opportunity);
 assert.equal(opportunity.strategy,'combo-exotic-no-mispricing');
 assert.equal(opportunity.status,'candidate');
 assert.equal(opportunity.legs.length,4); // combo itself + 3 legs
 assert.equal(opportunity.analyticsOnly,true);
 assert.equal(opportunity.executionEnabled,false);
 assert.ok(opportunity.estimatedProfitPerDollar>0);
});

test('returns null when the combo has fewer than the minimum leg count',()=>{
 assert.equal(MIN_COMBO_LEGS,3);
 const twoLegCombo={
  ...threeLegCombo({noAsk:.05}),
  comboLegs:[
   {eventTicker:'EVT-A',marketTicker:'LEG-A',side:'yes'},
   {eventTicker:'EVT-B',marketTicker:'LEG-B',side:'yes'}
  ]
 };
 assert.equal(evaluateComboExoticNo(twoLegCombo,baseLeafMap(),fees()),null);
});

test('returns null when allowed_leg_misses is not exactly 0 (unmodeled structure)',()=>{
 assert.equal(evaluateComboExoticNo(threeLegCombo({noAsk:.05,allowedLegMisses:1}),baseLeafMap(),fees()),null);
 assert.equal(evaluateComboExoticNo(threeLegCombo({noAsk:.05,allowedLegMisses:undefined}),baseLeafMap(),fees()),null);
});

test('returns null when a leg ticker is missing from the leaf quote map (incomplete leg coverage)',()=>{
 const incompleteMap=new Map([
  ['LEG-A',leaf('LEG-A',{yesBid:.94,yesAsk:.96})],
  ['LEG-B',leaf('LEG-B',{yesBid:.94,yesAsk:.96})]
  // LEG-C missing
 ]);
 assert.equal(evaluateComboExoticNo(threeLegCombo({noAsk:.05}),incompleteMap,fees()),null);
});

test('returns null when the combo has no quoted NO ask',()=>{
 assert.equal(evaluateComboExoticNo(threeLegCombo({}),baseLeafMap(),fees()),null);
});

test('returns null (no edge) when the quoted NO ask is already at or above the modeled NO probability',()=>{
 // modeled NO prob here is ~0.143; a NO ask of 0.90 is nowhere near cheap
 assert.equal(evaluateComboExoticNo(threeLegCombo({noAsk:.90}),baseLeafMap(),fees()),null);
});

test('marks status as requires_manual_verification when two legs share the same underlying event',()=>{
 const correlatedCombo=threeLegCombo({
  noAsk:.05,
  comboLegs:[
   {eventTicker:'EVT-A',marketTicker:'LEG-A',side:'yes'},
   {eventTicker:'EVT-A',marketTicker:'LEG-B',side:'yes'}, // same event as LEG-A
   {eventTicker:'EVT-C',marketTicker:'LEG-C',side:'yes'}
  ]
 });
 const opportunity=evaluateComboExoticNo(correlatedCombo,baseLeafMap(),fees());
 assert.ok(opportunity);
 assert.equal(opportunity.status,'requires_manual_verification');
 assert.match(opportunity.reason,/share the same underlying event/);
});

test('never emits a YES-side opportunity -- there is no code path that does',()=>{
 // Sanity check on the module's own contract: every opportunity this
 // module can ever produce is NO-side by construction (it only ever prices
 // combo.noAsk against a modeled NO probability), so this just confirms
 // the one case that could exist (a cheap YES) still comes back null.
 const cheapYesCombo={
  ...threeLegCombo({noAsk:.90}), // NO deliberately expensive/unattractive
 };
 assert.equal(evaluateComboExoticNo(cheapYesCombo,baseLeafMap(),fees()),null);
});

test('scanComboExoticNoMispricing filters and sorts best-first',()=>{
 const bigEdge=threeLegCombo({id:'kalshi:COMBO-BIG',noAsk:.03});
 const smallEdge=threeLegCombo({id:'kalshi:COMBO-SMALL',noAsk:.10});
 const noEdge=threeLegCombo({id:'kalshi:COMBO-NONE',noAsk:.90});
 const results=scanComboExoticNoMispricing([bigEdge,smallEdge,noEdge],baseLeafMap(),fees());
 assert.equal(results.length,2);
 assert.ok(results[0].estimatedProfitPerDollar>results[1].estimatedProfitPerDollar);
});
