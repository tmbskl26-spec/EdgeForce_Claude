import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import ts from 'typescript';

const transpile=src=>ts.transpileModule(src,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText;
const toDataUrl=js=>'data:text/javascript;base64,'+Buffer.from(js).toString('base64');
const read=p=>readFileSync(new URL(p,import.meta.url),'utf8');

const source=read('../src/lib/strategies/cryptoStrikeMispricing.ts')
 .replace("import type {ContractQuote,Opportunity} from '../types';\n","");
const {evaluateCryptoStrikeMispricing,scanCryptoStrikeMispricing,DEFAULT_CRYPTO_STRIKE_OPTIONS}=
 await import(toDataUrl(transpile(source)));

const btcQuote=(overrides={})=>({
 id:'kalshi:KXBTC15M-26DEC251530-30',
 venue:'Kalshi',category:'CRYPTO',title:'BTC price up in next 15 mins?',
 strikePrice:49327.9,strikeType:'greater_or_equal',
 expiresAt:'2026-12-25T20:30:00Z',
 yesBid:0.33,yesAsk:0.34,noBid:0.66,noAsk:0.67,
 analyticsOnly:true,executionEnabled:false,
 ...overrides
});

const NOW_60S_BEFORE_CLOSE=Date.parse('2026-12-25T20:29:00Z');

test('evaluateCryptoStrikeMispricing fires when spot is well above strike, close to expiry, and YES is still cheap',()=>{
 const opp=evaluateCryptoStrikeMispricing(btcQuote(),50200,NOW_60S_BEFORE_CLOSE);
 assert.ok(opp);
 assert.equal(opp.strategy,'crypto-strike-mispricing');
 assert.equal(opp.status,'candidate');
 assert.equal(opp.analyticsOnly,true);
 assert.equal(opp.executionEnabled,false);
 assert.match(opp.reason,/BTC spot is/);
});

test('evaluateCryptoStrikeMispricing fires for the NO side when spot is well below a greater_or_equal strike',()=>{
 const opp=evaluateCryptoStrikeMispricing(btcQuote({noAsk:0.40}),48500,NOW_60S_BEFORE_CLOSE);
 assert.ok(opp);
 assert.match(opp.reason,/NO is still only priced/);
});

test('evaluateCryptoStrikeMispricing returns null when the deviation is below minDeviation',()=>{
 // 49327.9 * 1.001 is well inside the default 0.3% buffer
 assert.equal(evaluateCryptoStrikeMispricing(btcQuote(),49377,NOW_60S_BEFORE_CLOSE),null);
});

test('evaluateCryptoStrikeMispricing returns null when the favored side is already priced near certainty',()=>{
 assert.equal(evaluateCryptoStrikeMispricing(btcQuote({yesAsk:0.97}),50200,NOW_60S_BEFORE_CLOSE),null);
});

test('evaluateCryptoStrikeMispricing returns null outside the maxSecondsToClose window',()=>{
 const farFromClose=Date.parse('2026-12-25T20:00:00Z'); // 30 minutes before close
 assert.equal(evaluateCryptoStrikeMispricing(btcQuote(),50200,farFromClose),null);
});

test('evaluateCryptoStrikeMispricing returns null once the market has already closed',()=>{
 const afterClose=Date.parse('2026-12-25T20:31:00Z');
 assert.equal(evaluateCryptoStrikeMispricing(btcQuote(),50200,afterClose),null);
});

test('evaluateCryptoStrikeMispricing returns null for a non-Kalshi venue',()=>{
 assert.equal(evaluateCryptoStrikeMispricing(btcQuote({venue:'Polymarket'}),50200,NOW_60S_BEFORE_CLOSE),null);
});

test('evaluateCryptoStrikeMispricing returns null without strikePrice/strikeType, spot price, or expiresAt',()=>{
 assert.equal(evaluateCryptoStrikeMispricing(btcQuote({strikePrice:undefined}),50200,NOW_60S_BEFORE_CLOSE),null);
 assert.equal(evaluateCryptoStrikeMispricing(btcQuote({strikeType:undefined}),50200,NOW_60S_BEFORE_CLOSE),null);
 assert.equal(evaluateCryptoStrikeMispricing(btcQuote(),undefined,NOW_60S_BEFORE_CLOSE),null);
 assert.equal(evaluateCryptoStrikeMispricing(btcQuote({expiresAt:undefined}),50200,NOW_60S_BEFORE_CLOSE),null);
});

test('evaluateCryptoStrikeMispricing returns null for a ticker outside the known crypto-strike series',()=>{
 const other=btcQuote({id:'kalshi:KXSOMETHINGELSE-1',title:'Not a crypto-strike market'});
 assert.equal(evaluateCryptoStrikeMispricing(other,50200,NOW_60S_BEFORE_CLOSE),null);
});

test('evaluateCryptoStrikeMispricing respects a less_or_equal strike type (favors NO when spot is above)',()=>{
 const belowStrike=btcQuote({strikeType:'less_or_equal',noAsk:0.40});
 // spot ABOVE strike with strikeType less_or_equal -> deviation>0 -> spotFavorsYes=false -> NO favored
 const opp=evaluateCryptoStrikeMispricing(belowStrike,50200,NOW_60S_BEFORE_CLOSE);
 assert.ok(opp);
 assert.match(opp.reason,/NO is still only priced/);
});

test('scanCryptoStrikeMispricing skips quotes it cannot map to a known asset, and finds signals for the ones it can',()=>{
 const unrelated={id:'kalshi:KXNFLGAME-1',venue:'Kalshi',category:'SPORTS',title:'Unrelated',analyticsOnly:true,executionEnabled:false};
 const signals=scanCryptoStrikeMispricing(
  [btcQuote(),unrelated],
  {BTC:50200},
  '2026-12-25T20:29:00Z',
  DEFAULT_CRYPTO_STRIKE_OPTIONS
 );
 assert.equal(signals.length,1);
 assert.equal(signals[0].legs[0].id,'kalshi:KXBTC15M-26DEC251530-30');
});

test('scanCryptoStrikeMispricing returns an empty array when no spot prices are available',()=>{
 assert.deepEqual(scanCryptoStrikeMispricing([btcQuote()],{},'2026-12-25T20:29:00Z'),[]);
});
