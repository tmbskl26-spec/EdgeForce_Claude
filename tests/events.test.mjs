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

function loadEventsProvider(path){
 const source=read(path)
  .replace("import type {DiscoveredEvent} from '../types';\n","")
  .replace("from '../categoryClassifier.ts'","from '"+categoryUrl+"'");
 return import(toDataUrl(transpile(source)));
}

const {normalizeKalshiEvents,paginateKalshiEvents}=await loadEventsProvider('../src/lib/providers/kalshiEvents.ts');
const {normalizePolymarketEvents,paginatePolymarketEvents}=await loadEventsProvider('../src/lib/providers/polymarketEvents.ts');

test('normalizeKalshiEvents builds a joined title, classifies via title or category hint, and assigns a stable id',()=>{
 const events=normalizeKalshiEvents({events:[
  {event_ticker:'NBA-LAL-BOS-25DEC19',series_ticker:'NBA',title:'Lakers vs. Celtics',sub_title:'Who wins?',category:'Sports'},
  {event_ticker:'BTC-100K',title:'Will Bitcoin be above $100,000 by Dec 31?'}
 ]});
 assert.equal(events.length,2);
 assert.equal(events[0].venue,'Kalshi');
 assert.equal(events[0].eventId,'NBA-LAL-BOS-25DEC19');
 assert.equal(events[0].title,'Lakers vs. Celtics — Who wins?');
 assert.equal(events[0].category,'SPORTS'); // no league/stat keyword in title, picked up from category hint
 assert.equal(events[1].category,'CRYPTO'); // picked up from title keyword alone
});

test('normalizeKalshiEvents falls back to series_ticker or a synthetic id when event_ticker is missing',()=>{
 const events=normalizeKalshiEvents({events:[
  {series_ticker:'NFLGAME',title:'Chiefs vs. Bills'},
  {title:'Untickered event'}
 ]});
 assert.equal(events[0].eventId,'NFLGAME');
 assert.equal(events[1].eventId,'kalshi-event-1');
});

test('normalizePolymarketEvents reads title/slug, combines category and tags into the classification hint',()=>{
 const events=normalizePolymarketEvents([
  {id:'evt-1',slug:'lakers-celtics-dec-19',title:'Lakers vs. Celtics',category:'Sports',tags:[{label:'NBA'},'Basketball']},
  {id:'evt-2',title:'Will Bitcoin be above $100,000 by Dec 31?'}
 ]);
 assert.equal(events.length,2);
 assert.equal(events[0].venue,'Polymarket');
 assert.equal(events[0].eventId,'evt-1');
 assert.equal(events[0].category,'SPORTS');
 assert.equal(events[1].category,'CRYPTO');
});

test('normalizePolymarketEvents falls back to slug or a synthetic id when id is missing',()=>{
 const events=normalizePolymarketEvents([
  {slug:'some-event',title:'Some Event'},
  {title:'No id or slug'}
 ]);
 assert.equal(events[0].eventId,'some-event');
 assert.equal(events[1].eventId,'polymarket-event-1');
});

test('paginateKalshiEvents follows the cursor until the server stops returning one',async()=>{
 const pages=[
  {events:[{event_ticker:'A'},{event_ticker:'B'}],cursor:'next-1'},
  {events:[{event_ticker:'C'}]}
 ];
 let calls=0;
 const rows=await paginateKalshiEvents(async cursor=>{
  assert.equal(cursor,calls===0?undefined:`next-${calls}`);
  return pages[calls++];
 });
 assert.equal(calls,2);
 assert.deepEqual(rows.map(r=>r.event_ticker),['A','B','C']);
});

test('paginatePolymarketEvents pages by offset until a short page signals the end',async()=>{
 const pages=[
  Array.from({length:2},(_,i)=>({id:String(i)})),
  Array.from({length:1},(_,i)=>({id:String(2+i)}))
 ];
 const calls=[];
 const rows=await paginatePolymarketEvents(async(offset,limit)=>{
  calls.push([offset,limit]);
  return pages[calls.length-1];
 },2);
 assert.deepEqual(calls,[[0,2],[2,2]]);
 assert.equal(rows.length,3);
});
