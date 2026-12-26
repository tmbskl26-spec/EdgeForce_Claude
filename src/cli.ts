// Runnable entry point: `npm run scan` (or `node --experimental-strip-types
// src/cli.ts`). Fetches both public feeds, runs every fully-automatic
// strategy, and prints the report as JSON. Everything this prints is
// `status: 'candidate'` — detect-and-alert only, nothing here places an
// order, and nothing here has independently confirmed contract wording,
// resolution rules, or real order-book depth. See each strategy module's
// header comment for exactly what it does and doesn't verify.
//
// This process makes outbound HTTPS requests to api.elections.kalshi.com
// and gamma-api.polymarket.com. If either is unreachable (a restrictive
// network, an outage) that feed reports ok:false with an error and the scan
// still runs on whatever data the other feed returned.

import {runLiveScan,DEFAULT_FEES} from './lib/runner.ts';

async function main(){
 const feeArg=process.argv.find(arg=>arg.startsWith('--fee='));
 const takerFeeRate=feeArg?Number(feeArg.slice('--fee='.length)):DEFAULT_FEES.takerFeeRate;
 if(!Number.isFinite(takerFeeRate)||takerFeeRate<0){
  console.error(`Invalid --fee value; expected a non-negative number, got: ${feeArg}`);
  process.exitCode=1;
  return;
 }

 const report=await runLiveScan({takerFeeRate});
 console.log(JSON.stringify(report,null,2));

 const total=report.opportunities.crossVenueArbitrage.length
  +report.opportunities.singleVenueOverround.length
  +report.opportunities.calendarTermStructure.length
  +report.opportunities.cryptoStrikeMispricing.length;
 const feedSummary=report.feeds
  .map(f=>f.ok?`${f.venue}=${f.count} quotes`:`${f.venue}=FAILED (${f.error})`)
  .join(', ');
 const categorySummary=Object.entries(report.categoryBreakdown)
  .sort((a,b)=>b[1]-a[1])
  .map(([category,count])=>`${category}=${count}`)
  .join(', ')||'(none)';
 const eventJoinSummary=report.eventJoin.feeds
  .map(f=>f.ok?`${f.venue}=${f.count} events`:`${f.venue}=FAILED (${f.error})`)
  .join(', ');
 console.error(`\nFeeds: ${feedSummary}`);
 console.error(`Event feeds (for category join): ${eventJoinSummary}`);
 console.error(`Quotes reclassified from OTHER via event-category join: ${report.eventJoin.reclassifiedCount}`);
 console.error(`Polymarket event-nested markets (player props etc.): attempted ${report.polymarketEventMarkets.attempted} events, ${report.polymarketEventMarkets.failed} failed, ${report.polymarketEventMarkets.quotesAdded} new quotes added`);
 console.error(report.cryptoSpotFeed.ok
  ?`Crypto spot feed (${report.cryptoSpotFeed.venue}): ${report.cryptoSpotFeed.count} price(s)`
  :`Crypto spot feed (${report.cryptoSpotFeed.venue}): FAILED (${report.cryptoSpotFeed.error}) — crypto strike-mispricing strategy found nothing this run`);
 console.error(`By category: ${categorySummary}`);
 console.error(`Opportunities found: ${total} — all status 'candidate', none independently verified or executable.`);
}

main().catch(error=>{
 console.error(error);
 process.exitCode=1;
});
