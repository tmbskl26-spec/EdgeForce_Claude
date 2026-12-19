// Runnable entry point: `npm run discover` (or `node --experimental-strip-types
// src/cli-events.ts`). Fetches both venues' event-level listings and prints
// real event ids/titles grouped by category, focused on SPORTS, CRYPTO and
// FINANCE ("stocks" — S&P/Nasdaq/Dow/commodities/individual equities) per
// MAJOR_DISCOVERY_CATEGORIES in eventDiscovery.ts. This is a discovery/
// catalog tool, not a trading signal — detect-and-alert only, same as
// cli.ts: nothing here places an order and nothing here has independently
// confirmed contract wording or resolution rules.
//
// This process makes outbound HTTPS requests to api.elections.kalshi.com
// and gamma-api.polymarket.com. If either is unreachable that feed reports
// ok:false with an error and the catalog still runs on whatever the other
// feed returned.

import {discoverMajorEvents,MAJOR_DISCOVERY_CATEGORIES} from './lib/eventDiscovery.ts';

async function main(){
 const report=await discoverMajorEvents();
 console.log(JSON.stringify(report,null,2));

 const feedSummary=report.feeds
  .map(f=>f.ok?`${f.venue}=${f.count} events`:`${f.venue}=FAILED (${f.error})`)
  .join(', ');
 const categorySummary=Object.entries(report.categoryCounts)
  .sort((a,b)=>b[1]-a[1])
  .map(([category,count])=>`${category}=${count}`)
  .join(', ')||'(none)';
 console.error(`\nFeeds: ${feedSummary}`);
 console.error(`All event categories: ${categorySummary}`);
 for(const category of MAJOR_DISCOVERY_CATEGORIES){
  const events=report.eventsByCategory[category]??[];
  console.error(`\n${category} (${events.length} events):`);
  for(const event of events.slice(0,50)){
   console.error(`  [${event.venue}] ${event.eventId} — ${event.title}`);
  }
  if(events.length>50)console.error(`  ...and ${events.length-50} more`);
 }
}

main().catch(error=>{
 console.error(error);
 process.exitCode=1;
});
