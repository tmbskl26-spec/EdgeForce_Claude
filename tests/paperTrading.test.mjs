import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import ts from 'typescript';

const transpile=src=>ts.transpileModule(src,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText;
const toDataUrl=js=>'data:text/javascript;base64,'+Buffer.from(js).toString('base64');
const read=p=>readFileSync(new URL(p,import.meta.url),'utf8');

const source=read('../src/lib/paperTrading.ts')
 .replace("import type {ContractQuote} from './types';\n","")
 .replace("import type {VolatilitySignal} from './propVolatility.ts';\n","");

const {
 openPositionsFromSignals,
 markToMarket,
 summarizeLedger,
 DEFAULT_STAKE
}=await import(toDataUrl(transpile(source)));

const signal=(id,currentPrice,priorPrice=0.46)=>({id,venue:'Kalshi',title:'Robert Thomas 1+ Assists',priorPrice,currentPrice,swing:currentPrice-priorPrice,direction:'up',observedAt:'2026-12-22T00:05:00Z'});
const quote=(id,yesAsk,yesBid)=>[id,{id,venue:'Kalshi',category:'SPORTS',title:'Robert Thomas 1+ Assists',yesAsk,yesBid,analyticsOnly:true,executionEnabled:false}];

test('openPositionsFromSignals opens a flat-stake YES position at the current ask',()=>{
 const quotesById=new Map([quote('a',0.96,0.95)]);
 const positions=openPositionsFromSignals([signal('a',0.96)],quotesById,{positions:[]},'2026-12-22T00:05:00Z');
 assert.equal(positions.length,1);
 assert.equal(positions[0].stake,DEFAULT_STAKE);
 assert.equal(positions[0].entryPrice,0.96);
 assert.ok(Math.abs(positions[0].contracts-DEFAULT_STAKE/0.96)<1e-9);
 assert.equal(positions[0].status,'open');
 assert.equal(positions[0].side,'YES');
});

test('openPositionsFromSignals never opens a second position for a contract already traded',()=>{
 const quotesById=new Map([quote('a',0.96,0.95)]);
 const ledger={positions:[{id:'a',venue:'Kalshi',title:'x',side:'YES',openedAt:'t',entryPrice:0.5,stake:100,contracts:200,triggerSwing:0.3,triggerDirection:'up',status:'closed_won',lastPrice:1,lastObservedAt:'t',closedAt:'t',pnl:100}]};
 const positions=openPositionsFromSignals([signal('a',0.96)],quotesById,ledger,'2026-12-22T00:05:00Z');
 assert.equal(positions.length,0);
});

test('openPositionsFromSignals skips a signal whose contract no longer has a usable ask',()=>{
 const quotesById=new Map(); // contract vanished between detection and open
 const positions=openPositionsFromSignals([signal('a',0.96)],quotesById,{positions:[]},'t');
 assert.equal(positions.length,0);
});

test('markToMarket updates unrealized PnL for an open position still in the feed',()=>{
 const ledger={positions:[{id:'a',venue:'Kalshi',title:'x',side:'YES',openedAt:'t0',entryPrice:0.5,stake:100,contracts:200,triggerSwing:0.3,triggerDirection:'up',status:'open',lastPrice:0.5,lastObservedAt:'t0',pnl:0}]};
 const quotesById=new Map([quote('a',0.70,0.68)]);
 const result=markToMarket(ledger,quotesById,'t1');
 assert.equal(result.positions[0].status,'open');
 assert.equal(result.positions[0].lastPrice,0.68); // prefers bid as the realizable mark
 assert.ok(Math.abs(result.positions[0].pnl-(200*0.68-100))<1e-9);
});

test('markToMarket closes won when price converges near 1, and lost near 0',()=>{
 const base={venue:'Kalshi',title:'x',side:'YES',openedAt:'t0',entryPrice:0.5,stake:100,contracts:200,triggerSwing:0.3,triggerDirection:'up',status:'open',lastPrice:0.5,lastObservedAt:'t0',pnl:0};
 const ledger={positions:[{...base,id:'win'},{...base,id:'lose'}]};
 const quotesById=new Map([quote('win',0.99,0.99),quote('lose',0.01,0.01)]);
 const result=markToMarket(ledger,quotesById,'t1');
 const win=result.positions.find(p=>p.id==='win');
 const lose=result.positions.find(p=>p.id==='lose');
 assert.equal(win.status,'closed_won');
 assert.ok(Math.abs(win.pnl-(200*1-100))<1e-9);
 assert.equal(lose.status,'closed_lost');
 assert.ok(Math.abs(lose.pnl-(200*0-100))<1e-9);
});

test('markToMarket closes a vanished contract as unknown, never guessing a settlement',()=>{
 const ledger={positions:[{id:'a',venue:'Kalshi',title:'x',side:'YES',openedAt:'t0',entryPrice:0.5,stake:100,contracts:200,triggerSwing:0.3,triggerDirection:'up',status:'open',lastPrice:0.7,lastObservedAt:'t0',pnl:40}]};
 const result=markToMarket(ledger,new Map(),'t1');
 assert.equal(result.positions[0].status,'closed_unknown');
 assert.equal(result.positions[0].lastPrice,0.7); // kept, not guessed to 0 or 1
 assert.ok(Math.abs(result.positions[0].pnl-40)<1e-9);
});

test('markToMarket leaves already-closed positions untouched',()=>{
 const closed={id:'a',venue:'Kalshi',title:'x',side:'YES',openedAt:'t0',entryPrice:0.5,stake:100,contracts:200,triggerSwing:0.3,triggerDirection:'up',status:'closed_won',lastPrice:1,lastObservedAt:'t0',closedAt:'t0',pnl:100};
 const result=markToMarket({positions:[closed]},new Map([quote('a',0.5,0.5)]),'t1');
 assert.deepEqual(result.positions[0],closed);
});

test('summarizeLedger totals realized/unrealized PnL and status counts correctly',()=>{
 const positions=[
  {id:'a',stake:100,status:'open',pnl:20},
  {id:'b',stake:100,status:'closed_won',pnl:50},
  {id:'c',stake:100,status:'closed_lost',pnl:-100},
  {id:'d',stake:100,status:'closed_unknown',pnl:10}
 ];
 const summary=summarizeLedger({positions});
 assert.equal(summary.open,1);
 assert.equal(summary.closedWon,1);
 assert.equal(summary.closedLost,1);
 assert.equal(summary.closedUnknown,1);
 assert.equal(summary.unrealizedPnl,20);
 assert.equal(summary.realizedPnl,-40); // 50 - 100 + 10
 assert.equal(summary.totalStaked,400);
});
