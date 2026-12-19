import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import ts from 'typescript';

const transpile=src=>ts.transpileModule(src,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText;
const toDataUrl=js=>'data:text/javascript;base64,'+Buffer.from(js).toString('base64');
const read=p=>readFileSync(new URL(p,import.meta.url),'utf8');

let source=read('../src/lib/contractSignature.ts');
// Strip the type-only import (types.ts has no runtime exports) so this can
// run standalone with no build step, matching the rest of this repo's tests.
source=source.replace("import type {ContractQuote,MarketCategory} from './types';\n","");
const {extractNumericSignature,numericSignaturesCompatible,titleSimilarity,equivalentContractPair}=
 await import(toDataUrl(transpile(source)));

const quote=(venue,category,title,expiresAt,extra={})=>({
 id:venue+':'+title,venue,category,title,expiresAt,analyticsOnly:true,executionEnabled:false,...extra
});

test('extracts asset, direction, threshold and unit from crypto titles',()=>{
 const a=extractNumericSignature('Will the price of Bitcoin be above $100,000 on Dec 31, 2026?','CRYPTO');
 assert.equal(a.asset,'BTC');assert.equal(a.direction,'ABOVE');assert.equal(a.threshold,100000);assert.equal(a.unit,'USD');

 const b=extractNumericSignature('Bitcoin above 100k on Dec 31?','CRYPTO');
 assert.equal(b.asset,'BTC');assert.equal(b.threshold,100000);
});

test('tells apart two different thresholds for the same asset and direction',()=>{
 const low=extractNumericSignature('Will Bitcoin be above $90,000 by December 31, 2026?','CRYPTO');
 const high=extractNumericSignature('Will Bitcoin be above $100,000 by December 31, 2026?','CRYPTO');
 assert.equal(numericSignaturesCompatible(low,high).compatible,false);
});

test('treats near-identical thresholds as compatible within tolerance',()=>{
 const a=extractNumericSignature('Will Bitcoin be above $100,000 by December 31?','CRYPTO');
 const b=extractNumericSignature('Bitcoin above $100,050 by Dec 31?','CRYPTO');
 assert.equal(numericSignaturesCompatible(a,b).compatible,true);
});

test('rejects opposite direction and mismatched asset even with the same number',()=>{
 const above=extractNumericSignature('Bitcoin above $100,000?','CRYPTO');
 const below=extractNumericSignature('Bitcoin below $100,000?','CRYPTO');
 assert.equal(numericSignaturesCompatible(above,below).compatible,false);

 const eth=extractNumericSignature('Ethereum above $100,000?','CRYPTO');
 assert.equal(numericSignaturesCompatible(above,eth).compatible,false);
});

test('parses economics and finance contracts',()=>{
 const cpi=extractNumericSignature('Will CPI inflation be above 3.5% in November?','ECONOMICS');
 assert.equal(cpi.asset,'CPI');assert.equal(cpi.threshold,3.5);assert.equal(cpi.unit,'PERCENT');

 const gold=extractNumericSignature('Will gold close below $2,500 this week?','FINANCE');
 assert.equal(gold.asset,'GOLD');assert.equal(gold.direction,'BELOW');
});

test('parses a between-range contract',()=>{
 const sig=extractNumericSignature('Will Bitcoin close between $95,000 and $100,000 on Dec 31?','CRYPTO');
 assert.equal(sig.direction,'RANGE');assert.equal(sig.threshold,95000);assert.equal(sig.thresholdHigh,100000);
});

test('returns null when no asset, number or direction can be read',()=>{
 assert.equal(extractNumericSignature('Will the next Marvel movie break box office records?','ENTERTAINMENT'),null);
 assert.equal(extractNumericSignature('Will Bitcoin flip Ethereum in market cap?','CRYPTO'),null);
 assert.equal(extractNumericSignature('Bitcoin price today','CRYPTO'),null);
});

test('equivalentContractPair rejects same-venue pairs and different categories',()=>{
 const a=quote('Kalshi','CRYPTO','Bitcoin above $100,000?','2026-12-31');
 const sameVenue=quote('Kalshi','CRYPTO','Bitcoin above $100,000?','2026-12-31');
 assert.equal(equivalentContractPair(a,sameVenue).equivalent,false);

 const otherCategory=quote('Polymarket','FINANCE','Bitcoin above $100,000?','2026-12-31');
 assert.equal(equivalentContractPair(a,otherCategory).equivalent,false);
});

test('equivalentContractPair rejects the classic false positive (same words, different number)',()=>{
 const a=quote('Kalshi','CRYPTO','Will Bitcoin be above $90,000 on December 31, 2026?','2026-12-31');
 const b=quote('Polymarket','CRYPTO','Will Bitcoin be above $100,000 on December 31, 2026?','2026-12-31');
 const result=equivalentContractPair(a,b);
 assert.equal(result.equivalent,false);
 assert.match(result.reason,/numeric threshold mismatch/);
 // The false-positive case this exists to catch: word overlap alone is high.
 assert.ok(titleSimilarity(a.title,b.title)>=.78);
});

test('equivalentContractPair accepts matching crypto thresholds across venues',()=>{
 const a=quote('Kalshi','CRYPTO','Will Bitcoin be above $100,000 on December 31, 2026?','2026-12-31T23:00:00Z');
 const b=quote('Polymarket','CRYPTO','Bitcoin above 100k by Dec 31, 2026?','2026-12-31T20:00:00Z');
 assert.equal(equivalentContractPair(a,b).equivalent,true);
});

test('equivalentContractPair falls back to text similarity for non-numeric titles',()=>{
 const a=quote('Kalshi','CRYPTO','Will Bitcoin flip Ethereum in market cap this year?','2026-12-31');
 const b=quote('Polymarket','CRYPTO','Will Bitcoin flip Ethereum in market cap this year?','2026-12-31');
 const result=equivalentContractPair(a,b);
 assert.equal(result.equivalent,true);
 assert.match(result.reason,/text similarity/);
});

test('extracts a narrow political vote-share subject when explicitly phrased',()=>{
 const sig=extractNumericSignature('Will Jane Smith win with above 50% of the vote?','POLITICS');
 assert.equal(sig.asset,'JANE_SMITH');assert.equal(sig.direction,'ABOVE');assert.equal(sig.threshold,50);assert.equal(sig.unit,'PERCENT');
});

test('extracts a player-prop signature from prose and Kalshi-joined title styles',()=>{
 const prose=extractNumericSignature('LeBron James Over 7.5 Rebounds',"SPORTS");
 assert.equal(prose.asset,'LEBRON_JAMES_REBOUNDS');assert.equal(prose.direction,'ABOVE');assert.equal(prose.threshold,7.5);assert.equal(prose.unit,'COUNT');

 const joined=extractNumericSignature('LeBron James rebounds — 8 or more — Yes','SPORTS');
 assert.equal(joined.asset,'LEBRON_JAMES_REBOUNDS');assert.equal(joined.direction,'ABOVE');assert.equal(joined.threshold,8);

 const under=extractNumericSignature('Nikola Jokic Under 10.5 Assists','SPORTS');
 assert.equal(under.asset,'NIKOLA_JOKIC_ASSISTS');assert.equal(under.direction,'BELOW');assert.equal(under.threshold,10.5);
});

test('rejects the classic player-prop false positive: same words, different line',()=>{
 const a=quote('Kalshi','SPORTS','LeBron James Over 7.5 Rebounds','2026-12-25');
 const b=quote('Polymarket','SPORTS','LeBron James Over 8.5 Rebounds','2026-12-25');
 const result=equivalentContractPair(a,b);
 assert.equal(result.equivalent,false);
 assert.match(result.reason,/numeric threshold mismatch/);
 assert.ok(titleSimilarity(a.title,b.title)>=.78);
});

test('accepts matching player-prop lines across venues and rejects different players or stats',()=>{
 const a=quote('Kalshi','SPORTS','LeBron James Over 7.5 Rebounds','2026-12-25');
 const b=quote('Polymarket','SPORTS','LeBron James rebounds — 7.5 or more — Yes','2026-12-25');
 assert.equal(equivalentContractPair(a,b).equivalent,true);

 const differentPlayer=quote('Polymarket','SPORTS','Nikola Jokic Over 7.5 Rebounds','2026-12-25');
 assert.equal(equivalentContractPair(a,differentPlayer).equivalent,false);

 const differentStat=quote('Polymarket','SPORTS','LeBron James Over 7.5 Assists','2026-12-25');
 assert.equal(equivalentContractPair(a,differentStat).equivalent,false);
});

test('player-prop titles with no stat keyword or no leading name fall back to null (text-similarity-safe)',()=>{
 assert.equal(extractNumericSignature('Will the Lakers beat the Celtics tonight?','SPORTS'),null);
 assert.equal(extractNumericSignature('Over 7.5 Rebounds for LeBron James','SPORTS'),null);
});
