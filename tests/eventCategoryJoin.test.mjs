import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import ts from 'typescript';

const transpile=src=>ts.transpileModule(src,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText;
const toDataUrl=js=>'data:text/javascript;base64,'+Buffer.from(js).toString('base64');
const read=p=>readFileSync(new URL(p,import.meta.url),'utf8');

const source=read('../src/lib/eventCategoryJoin.ts')
 .replace("import type {ContractQuote,DiscoveredEvent,MarketCategory,Venue} from './types';\n","");
const {buildEventCategoryIndex,applyEventCategoryJoin}=await import(toDataUrl(transpile(source)));

const quote=(venue,category,eventId,overrides={})=>({
 id:venue+':'+(eventId??'none'),venue,category,title:'t',analyticsOnly:true,executionEnabled:false,
 ...(eventId!==undefined?{eventId}:{}),...overrides
});
const event=(venue,eventId,category)=>({venue,eventId,title:'e',category});

test('buildEventCategoryIndex skips OTHER-classified events (no information to contribute)',()=>{
 const index=buildEventCategoryIndex([
  event('Kalshi','k1','SPORTS'),
  event('Kalshi','k2','OTHER')
 ]);
 assert.equal(index.get('Kalshi:k1'),'SPORTS');
 assert.equal(index.get('Kalshi:k2'),undefined);
});

test('applyEventCategoryJoin reclassifies an OTHER quote whose event is known and non-OTHER',()=>{
 const index=buildEventCategoryIndex([event('Kalshi','k1','SPORTS')]);
 const {quotes,reclassifiedCount}=applyEventCategoryJoin([quote('Kalshi','OTHER','k1')],index);
 assert.equal(quotes[0].category,'SPORTS');
 assert.equal(reclassifiedCount,1);
});

test('applyEventCategoryJoin never overrides a quote that already has a specific category',()=>{
 const index=buildEventCategoryIndex([event('Kalshi','k1','CRYPTO')]);
 const {quotes,reclassifiedCount}=applyEventCategoryJoin([quote('Kalshi','SPORTS','k1')],index);
 assert.equal(quotes[0].category,'SPORTS'); // left alone, not overridden to CRYPTO
 assert.equal(reclassifiedCount,0);
});

test('applyEventCategoryJoin leaves an OTHER quote alone when it has no eventId, or the eventId is unknown',()=>{
 const index=buildEventCategoryIndex([event('Kalshi','k1','SPORTS')]);
 const noEventId=quote('Kalshi','OTHER',undefined);
 const unknownEventId=quote('Kalshi','OTHER','k-unknown');
 const {quotes,reclassifiedCount}=applyEventCategoryJoin([noEventId,unknownEventId],index);
 assert.equal(quotes[0].category,'OTHER');
 assert.equal(quotes[1].category,'OTHER');
 assert.equal(reclassifiedCount,0);
});

test('applyEventCategoryJoin keys by venue, so the same eventId on another venue never matches',()=>{
 const index=buildEventCategoryIndex([event('Kalshi','k1','SPORTS')]);
 const {quotes,reclassifiedCount}=applyEventCategoryJoin([quote('Polymarket','OTHER','k1')],index);
 assert.equal(quotes[0].category,'OTHER');
 assert.equal(reclassifiedCount,0);
});

test('applyEventCategoryJoin does not mutate the original quote objects',()=>{
 const index=buildEventCategoryIndex([event('Kalshi','k1','SPORTS')]);
 const original=quote('Kalshi','OTHER','k1');
 applyEventCategoryJoin([original],index);
 assert.equal(original.category,'OTHER');
});
