import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import ts from 'typescript';

const transpile=src=>ts.transpileModule(src,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText;
const toDataUrl=js=>'data:text/javascript;base64,'+Buffer.from(js).toString('base64');
const read=p=>readFileSync(new URL(p,import.meta.url),'utf8');

const source=read('../src/lib/propVolatility.ts').replace("import type {ContractQuote} from './types';\n","");
const {
 isPlayerPropTitle,
 filterPlayerPropQuotes,
 updatePriceHistory,
 detectVolatilitySpikes
}=await import(toDataUrl(transpile(source)));

test('isPlayerPropTitle recognizes real player-prop titles seen live',()=>{
 assert.ok(isPlayerPropTitle('Aaron Nesmith Over 1.5 Rebounds?'));
 assert.ok(isPlayerPropTitle('Robert Thomas 1+ Assists'));
});

test('isPlayerPropTitle rejects game-level markets that share a stat keyword but name no player',()=>{
 assert.ok(!isPlayerPropTitle('Total goals: Over 5.5?'));
 assert.ok(!isPlayerPropTitle('Pacers vs. Clippers')); // moneyline, no stat keyword at all
 assert.ok(!isPlayerPropTitle('Bruins vs. Islanders: Puck line')); // no digit threshold
});

// Real bug found live (2026-12-26): a plain scan report showed these exact
// titles — all real Polymarket questions, none of them player props — had
// been passing isPlayerPropTitle and polluting the entire price-history
// file (31 tracked entries, 0 of them a real player prop). A bare digit
// anywhere, plus the generic "two capitalized words" name heuristic, was
// enough to match them; "hit"/"hits?" and "board"/"boards?" collided with
// ordinary English words in these titles.
test('isPlayerPropTitle rejects the real false positives found live in prop-price-history.json',()=>{
 assert.ok(!isPlayerPropTitle('Will Bitcoin hit $150k by December 31, 2026?'));
 assert.ok(!isPlayerPropTitle("Will Anthropic's valuation hit (HIGH) $3.0T by December 31?"));
 assert.ok(!isPlayerPropTitle('Will Gold (GC) hit (HIGH) $6,000 by end of December?'));
 assert.ok(!isPlayerPropTitle('Jerome Powell out from Fed Board by December 31?')); // "Board" collided with "boards?"
 assert.ok(!isPlayerPropTitle("Will Dune: Part Three win Best Picture at the 99th Academy Awards?")); // "Three" collided with "threes?"
 assert.ok(!isPlayerPropTitle('Will USDC hit 50% of USDT market cap by December 31, 2026?'));
 assert.ok(!isPlayerPropTitle('Another NVIDIA board member announced resignation or removal by December 31, 2026?'));
});

test('filterPlayerPropQuotes keeps only prop-shaped titles',()=>{
 const quotes=[
  {id:'a',venue:'Kalshi',category:'SPORTS',title:'Aaron Nesmith Over 1.5 Rebounds?',analyticsOnly:true,executionEnabled:false},
  {id:'b',venue:'Kalshi',category:'SPORTS',title:'Pacers vs. Clippers',analyticsOnly:true,executionEnabled:false}
 ];
 const filtered=filterPlayerPropQuotes(quotes);
 assert.equal(filtered.length,1);
 assert.equal(filtered[0].id,'a');
});

test('updatePriceHistory appends an observation per player-prop quote and caps history length',()=>{
 let history=[];
 for(let i=0;i<5;i++){
  const quotes=[{id:'x',venue:'Kalshi',category:'SPORTS',title:'Robert Thomas 1+ Assists',yesAsk:0.1*i+0.4,analyticsOnly:true,executionEnabled:false}];
  history=updatePriceHistory(history,quotes,`2026-12-22T0${i}:00:00Z`);
 }
 assert.equal(history.length,1);
 assert.equal(history[0].observations.length,5);
 assert.equal(history[0].observations[4].yesAsk,0.8);
});

test('updatePriceHistory ignores non-prop quotes and quotes with no price at all',()=>{
 const quotes=[
  {id:'a',venue:'Kalshi',category:'SPORTS',title:'Pacers vs. Clippers',yesAsk:0.5,analyticsOnly:true,executionEnabled:false},
  {id:'b',venue:'Kalshi',category:'SPORTS',title:'Aaron Nesmith Over 1.5 Rebounds?',analyticsOnly:true,executionEnabled:false}
 ];
 assert.deepEqual(updatePriceHistory([],quotes,'2026-12-22T00:00:00Z'),[]);
});

test('detectVolatilitySpikes flags the real reported pattern: 46% -> 96% in consecutive observations',()=>{
 const history=[{
  id:'kalshi:robert-thomas-1-assists',
  venue:'Kalshi',
  title:'Robert Thomas 1+ Assists',
  observations:[
   {observedAt:'2026-12-22T00:00:00Z',yesAsk:0.46},
   {observedAt:'2026-12-22T00:05:00Z',yesAsk:0.96}
  ]
 }];
 const signals=detectVolatilitySpikes(history);
 assert.equal(signals.length,1);
 assert.equal(signals[0].direction,'up');
 assert.ok(Math.abs(signals[0].swing-0.50)<1e-9);
 assert.equal(signals[0].currentPrice,0.96);
});

test('detectVolatilitySpikes requires at least 2 observations and a swing at or above the threshold',()=>{
 assert.deepEqual(detectVolatilitySpikes([{id:'a',venue:'Kalshi',title:'x',observations:[{observedAt:'t',yesAsk:0.5}]}]),[]);
 const smallSwing=[{id:'a',venue:'Kalshi',title:'x',observations:[{observedAt:'t1',yesAsk:0.5},{observedAt:'t2',yesAsk:0.55}]}];
 assert.deepEqual(detectVolatilitySpikes(smallSwing,0.20),[]);
});

test('detectVolatilitySpikes picks the larger of an up-swing vs a down-swing against the whole prior range',()=>{
 const history=[{
  id:'a',venue:'Kalshi',title:'x',
  observations:[
   {observedAt:'t1',yesAsk:0.90}, // prior high
   {observedAt:'t2',yesAsk:0.40}, // prior low
   {observedAt:'t3',yesAsk:0.45}  // latest: up from the low (0.05) but down from the high (0.45) -> down-swing wins
  ]
 }];
 const signals=detectVolatilitySpikes(history,0.20);
 assert.equal(signals.length,1);
 assert.equal(signals[0].direction,'down');
 assert.ok(Math.abs(signals[0].swing-0.45)<1e-9);
});

test('updatePriceHistory tracks eventId from quote.eventId, keeping the latest one seen',()=>{
 let history=[];
 history=updatePriceHistory(history,[{
  id:'x',venue:'Kalshi',category:'SPORTS',title:'Robert Thomas 1+ Assists',
  yesAsk:0.5,eventId:'KXNHLAST-26DEC22BOSNYI',analyticsOnly:true,executionEnabled:false
 }],'2026-12-22T00:00:00Z');
 assert.equal(history[0].eventId,'KXNHLAST-26DEC22BOSNYI');
});

test('detectVolatilitySpikes with a liveGameFilter skips entries the filter rejects',()=>{
 const history=[
  {id:'live',venue:'Kalshi',title:'live game prop',
   observations:[{observedAt:'t1',yesAsk:0.46},{observedAt:'t2',yesAsk:0.96}]},
  {id:'not-live',venue:'Kalshi',title:'pre-game prop',
   observations:[{observedAt:'t1',yesAsk:0.46},{observedAt:'t2',yesAsk:0.96}]}
 ];
 const signals=detectVolatilitySpikes(history,0.20,entry=>entry.id==='live');
 assert.equal(signals.length,1);
 assert.equal(signals[0].id,'live');
});

test('detectVolatilitySpikes with no liveGameFilter behaves exactly as before (no restriction)',()=>{
 const history=[{
  id:'a',venue:'Kalshi',title:'x',
  observations:[{observedAt:'t1',yesAsk:0.46},{observedAt:'t2',yesAsk:0.96}]
 }];
 assert.equal(detectVolatilitySpikes(history).length,1);
});
