import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import ts from 'typescript';

const transpile=src=>ts.transpileModule(src,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText;
const toDataUrl=js=>'data:text/javascript;base64,'+Buffer.from(js).toString('base64');
const read=p=>readFileSync(new URL(p,import.meta.url),'utf8');

const source=read('../src/lib/categoryClassifier.ts').replace("import type {MarketCategory} from './types';\n","");
const {classifyMarketCategory}=await import(toDataUrl(transpile(source)));

test('classifies crypto, politics, economics and sports titles',()=>{
 assert.equal(classifyMarketCategory('Will Bitcoin be above $100,000?'),'CRYPTO');
 assert.equal(classifyMarketCategory('Will the Democrat nominee win the primary?'),'POLITICS');
 assert.equal(classifyMarketCategory('Will the Fed cut interest rates in December?'),'ECONOMICS');
 assert.equal(classifyMarketCategory('Will the Chiefs win the Super Bowl?'),'SPORTS');
});

test('uses the venue-supplied category hint as a fallback signal',()=>{
 assert.equal(classifyMarketCategory('Market 42',undefined),'OTHER');
 assert.equal(classifyMarketCategory('Market 42','Crypto'),'CRYPTO');
});

test('returns OTHER for titles matching no known category',()=>{
 assert.equal(classifyMarketCategory('Will Zorblatt win the regional spelling bee?'),'OTHER');
});
