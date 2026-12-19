import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import ts from 'typescript';

const transpile=src=>ts.transpileModule(src,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText;
const toDataUrl=js=>'data:text/javascript;base64,'+Buffer.from(js).toString('base64');
const read=p=>readFileSync(new URL(p,import.meta.url),'utf8');

// Only groupMajorEvents is tested here (a pure function) — discoverMajorEvents
// itself just wires the two live-fetching providers together and isn't worth
// re-deriving through the inline-transpile harness; it's exercised for real
// by the GitHub Actions workflow instead.
let source=read('../src/lib/eventDiscovery.ts');
source=source
 .replace("import type {DiscoveredEvent,MarketCategory} from './types';\n","")
 .split('\n').filter(line=>!line.startsWith('import {fetchKalshiEvents}')&&!line.startsWith('import {fetchPolymarketEvents}')).join('\n');

const {groupMajorEvents,MAJOR_DISCOVERY_CATEGORIES}=await import(toDataUrl(transpile(source)));

const event=(venue,eventId,title,category)=>({venue,eventId,title,category});

test('MAJOR_DISCOVERY_CATEGORIES covers sports, crypto, and stocks (FINANCE)',()=>{
 assert.deepEqual(MAJOR_DISCOVERY_CATEGORIES,['SPORTS','CRYPTO','FINANCE']);
});

test('groupMajorEvents buckets only the requested categories but counts every category',()=>{
 const events=[
  event('Kalshi','k1','Lakers vs Celtics','SPORTS'),
  event('Polymarket','p1','BTC above $100k by Dec 31','CRYPTO'),
  event('Kalshi','k2','S&P 500 above 6000 by Dec 31','FINANCE'),
  event('Polymarket','p2','Will the ceasefire hold?','GEOPOLITICS'),
  event('Kalshi','k3','Will the Fed cut rates?','ECONOMICS')
 ];
 const {eventsByCategory,categoryCounts}=groupMajorEvents(events);
 assert.deepEqual(eventsByCategory.SPORTS.map(e=>e.eventId),['k1']);
 assert.deepEqual(eventsByCategory.CRYPTO.map(e=>e.eventId),['p1']);
 assert.deepEqual(eventsByCategory.FINANCE.map(e=>e.eventId),['k2']);
 assert.equal(eventsByCategory.GEOPOLITICS,undefined); // not a major-discovery category
 assert.equal(eventsByCategory.ECONOMICS,undefined);
 assert.equal(categoryCounts.GEOPOLITICS,1); // but still counted
 assert.equal(categoryCounts.ECONOMICS,1);
 assert.equal(categoryCounts.SPORTS,1);
});

test('groupMajorEvents accepts a custom category list',()=>{
 const events=[event('Kalshi','k1','Will the Fed cut rates?','ECONOMICS')];
 const {eventsByCategory}=groupMajorEvents(events,['ECONOMICS']);
 assert.deepEqual(eventsByCategory.ECONOMICS.map(e=>e.eventId),['k1']);
});

test('groupMajorEvents returns empty structures for no events',()=>{
 const {eventsByCategory,categoryCounts}=groupMajorEvents([]);
 assert.deepEqual(eventsByCategory,{});
 assert.deepEqual(categoryCounts,{});
});
