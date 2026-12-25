// Runnable entry point: `npm run paper-trade` (or `node
// --experimental-strip-types src/paperTradeCli.ts <scan-report.json>`).
//
// Reads a scan report already produced by `npm run scan` (so this makes NO
// network requests of its own and never doubles the request rate against
// either venue), plus this project's own persisted state files
// (data/prop-price-history.json, data/paper-trades.json — created empty on
// first run), and:
//  1. appends this run's player-prop prices to the price history
//     (propVolatility.ts),
//  2. detects any contract whose price has swung hard since an earlier
//     observation (the exact pattern reported live on Kalshi, 2026-12-22),
//  3. opens one new flat-stake paper position per newly-detected swing
//     (paperTrading.ts — simulated only; no money, no venue credentials,
//     nothing executable),
//  4. marks every already-open position to this run's prices, closing any
//     that have settled or vanished from the feed,
// then writes both files back out and prints a summary.
//
// Detect-and-alert / simulate-only: this never places a real order and
// never reads or writes trading credentials for either venue.

import {readFileSync,writeFileSync,existsSync,mkdirSync} from 'node:fs';
import type {ContractQuote} from './lib/types';
import {updatePriceHistory,detectVolatilitySpikes,type PriceHistoryEntry} from './lib/propVolatility.ts';
import {openPositionsFromSignals,markToMarket,summarizeLedger,DEFAULT_STAKE,type PaperLedger} from './lib/paperTrading.ts';
import {fetchEspnScoreboard,buildKalshiLiveGameFilter,type EspnGame} from './lib/providers/liveGameMatcher.ts';

// Which leagues to check ESPN's scoreboard for before detecting swings —
// the same three liveGameMatcher.ts already supports. A league whose
// scoreboard fetch fails is just missing from `liveGames` below (not
// fatal); only if every one of them fails do we skip the live-game
// restriction entirely, rather than risk treating an ESPN outage as "no
// games are live" and silently suppressing every Kalshi signal this run.
const ESPN_LEAGUES=['nhl','nba','nfl'] as const;

async function fetchLiveGames():Promise<{games:EspnGame[];failedLeagues:string[]}>{
 const results=await Promise.all(ESPN_LEAGUES.map(league=>fetchEspnScoreboard(league)));
 const games:EspnGame[]=[];
 const failedLeagues:string[]=[];
 results.forEach((result,i)=>{
  if(result.ok)games.push(...result.games.filter(g=>g.state==='in'));
  else failedLeagues.push(ESPN_LEAGUES[i] as string);
 });
 return {games,failedLeagues};
}

function readJson<T>(path:string,fallback:T):T{
 if(!existsSync(path))return fallback;
 try{
  return JSON.parse(readFileSync(path,'utf8')) as T;
 }catch{
  return fallback;
 }
}

async function main(){
 const scanReportPath=process.argv[2]??'scan-report.json';
 const historyPath=process.argv[3]??'data/prop-price-history.json';
 const ledgerPath=process.argv[4]??'data/paper-trades.json';
 const stakeArg=process.argv.find(arg=>arg.startsWith('--stake='));
 const stake=stakeArg?Number(stakeArg.slice('--stake='.length)):DEFAULT_STAKE;

 if(!existsSync(scanReportPath)){
  console.error(`No scan report found at ${scanReportPath} — run \`npm run scan\` first.`);
  process.exitCode=1;
  return;
 }
 const report=JSON.parse(readFileSync(scanReportPath,'utf8')) as {generatedAt:string;quotes:ContractQuote[]};
 const quotes=Array.isArray(report.quotes)?report.quotes:[];
 if(quotes.length===0){
  console.error('Scan report has no `quotes` field (an older report from before paper trading existed?) — nothing to do.');
 }
 const now=report.generatedAt??new Date().toISOString();

 const history=readJson<PriceHistoryEntry[]>(historyPath,[]);
 const updatedHistory=updatePriceHistory(history,quotes,now);

 // ESPN is a separate host from Kalshi/Polymarket, so fetching it here
 // doesn't add to either venue's request rate. See liveGameMatcher.ts's
 // header for why this only restricts Kalshi entries (Polymarket's
 // player-prop eventId isn't reliably matchable to a slug yet).
 const {games:liveGames,failedLeagues}=await fetchLiveGames();
 const allEspnFetchesFailed=failedLeagues.length===ESPN_LEAGUES.length;
 const liveGameFilter=allEspnFetchesFailed?undefined:buildKalshiLiveGameFilter(liveGames);
 const signals=detectVolatilitySpikes(updatedHistory,0.20,liveGameFilter);
 const unrestrictedSignalCount=liveGameFilter?detectVolatilitySpikes(updatedHistory).length:signals.length;
 const suppressedAsNotLive=unrestrictedSignalCount-signals.length;

 const ledger=readJson<PaperLedger>(ledgerPath,{positions:[]});
 const quotesById=new Map(quotes.map(q=>[q.id,q]));
 const markedLedger=markToMarket(ledger,quotesById,now);
 const newPositions=openPositionsFromSignals(signals,quotesById,markedLedger,now,stake);
 const finalLedger:PaperLedger={positions:[...markedLedger.positions,...newPositions]};

 mkdirSync('data',{recursive:true});
 writeFileSync(historyPath,JSON.stringify(updatedHistory,null,2));
 writeFileSync(ledgerPath,JSON.stringify(finalLedger,null,2));

 const summary=summarizeLedger(finalLedger);
 console.error(`\nPaper trading (player props, flat $${stake} stake, simulated only — no real orders):`);
 console.error(`Tracked player-prop contracts: ${updatedHistory.length}`);
 console.error(allEspnFetchesFailed
  ?`Live-game check: ESPN scoreboard unreachable for every league (${failedLeagues.join(', ')}) — running unrestricted this run, same as before this existed.`
  :`Live-game check: ${liveGames.length} game(s) live right now`
   +(failedLeagues.length?` (${failedLeagues.join(', ')} scoreboard unreachable, not restricted)`:'')
   +(suppressedAsNotLive?`; suppressed ${suppressedAsNotLive} Kalshi swing(s) whose game isn't live right now (pre/post-game move, not this pattern)`:'.'));
 console.error(`Volatility swings detected this run: ${signals.length}${newPositions.length?` (${newPositions.length} new paper bets opened)`:''}`);
 console.error(`Ledger: ${summary.open} open, ${summary.closedWon} won, ${summary.closedLost} lost, ${summary.closedUnknown} unknown-close `
  +`— realized PnL $${summary.realizedPnl.toFixed(2)}, unrealized PnL $${summary.unrealizedPnl.toFixed(2)} on $${summary.totalStaked.toFixed(2)} total staked.`);
}

main().catch(error=>{
 console.error(error);
 process.exitCode=1;
});
