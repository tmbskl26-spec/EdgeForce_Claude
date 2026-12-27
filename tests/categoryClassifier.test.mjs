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

test('classifies a generic moneyline/spread title with no league or stat keyword via the venue category label (live-run gap, 2026-12-19)',()=>{
 assert.equal(classifyMarketCategory('Lakers vs. Celtics — Who wins?','Sports'),'SPORTS');
 assert.equal(classifyMarketCategory('Will this pass the Senate committee vote before recess?','Politics'),'POLITICS');
 assert.equal(classifyMarketCategory('Q4 outlook for the sector','Business'),'FINANCE');
});

test('does not let a bare venue-label word in the TITLE collide with an unrelated subject (Georgia Tech, Virginia Tech)',()=>{
 assert.equal(classifyMarketCategory('Will Georgia Tech cover the spread against Virginia Tech?'),'OTHER');
 assert.equal(classifyMarketCategory('Will Georgia Tech cover the spread against Virginia Tech?','Sports'),'SPORTS');
});

test('title keywords win over a conflicting or absent venue label',()=>{
 assert.equal(classifyMarketCategory('Will Bitcoin be above $100,000?','Sports'),'CRYPTO');
});

// Real bug found live (2026-12-27), once the player-prop fetch-depth gap
// itself was fixed: standalone Kalshi player-prop titles like these have
// no league/team keyword at all and fell to OTHER (confirmed against a
// real scan: "Will Riley: 20+ points", "Tre Johnson: 20+ points", etc.).
// "points" alone is too generic to add as a bare keyword (would misfile
// "Dow gains 200 points"), so this is scoped to the exact "N+ <stat>"
// phrasing real player-prop titles use.
test('classifies a standalone player-prop title with no league/team keyword as SPORTS (live-run gap, 2026-12-27)',()=>{
 assert.equal(classifyMarketCategory('Ayo Dosunmu: 30+ points'),'SPORTS');
 assert.equal(classifyMarketCategory('Will Riley: 20+ points — Will Riley: 20+'),'SPORTS');
 assert.equal(classifyMarketCategory('Spencer Rattler: 200+ passing yards'),'SPORTS');
 assert.equal(classifyMarketCategory('Dow gains 200 points today?'),'FINANCE'); // bare "points", no threshold shape — must not steal this from FINANCE's own "dow" keyword
});
