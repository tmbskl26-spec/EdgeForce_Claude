// Wires the two public feeds into the three strategies that can run fully
// automatically. Strategy #3 (logicalConsistency.ts) is deliberately NOT
// included here: it needs a caller-supplied assertion about which contracts
// are related and why, which this runner has no way to generate on its own
// — see that module's header comment for why that's a hard requirement,
// not an oversight.

import type {ContractQuote,DiscoveredEvent,FeeModel,Opportunity} from './types';
import {fetchKalshiMarkets} from './providers/kalshi.ts';
import {fetchKalshiMarketsBySeries} from './providers/kalshi.ts';
import {fetchPolymarketMarkets} from './providers/polymarket.ts';
import {fetchKalshiEvents} from './providers/kalshiEvents.ts';
import {fetchPolymarketEvents} from './providers/polymarketEvents.ts';
import {fetchEventMarketsBatch} from './providers/polymarketEventMarkets.ts';
import {fetchCryptoSpotPrices} from './providers/cryptoSpot.ts';
import {scanCrossVenueArbitrage} from './strategies/crossVenueArbitrage.ts';
import {scanSingleVenueOverround} from './strategies/singleVenueOverround.ts';
import {scanCalendarTermStructure} from './strategies/calendarTermStructure.ts';
import {scanCryptoStrikeMispricing,CRYPTO_STRIKE_SERIES_TICKERS} from './strategies/cryptoStrikeMispricing.ts';
import {scanComboExoticNoMispricing} from './strategies/comboExoticNoMispricing.ts';
import {PLAYER_PROP_SERIES_TICKERS} from './propVolatility.ts';
import {buildEventCategoryIndex,applyEventCategoryJoin} from './eventCategoryJoin.ts';

export const DEFAULT_FEES:FeeModel={takerFeeRate:.01};

export type FeedStatus={venue:string;ok:boolean;count:number;error?:string};

export type ScanOpportunities={
 crossVenueArbitrage:Opportunity[];
 singleVenueOverround:Opportunity[];
 calendarTermStructure:Opportunity[];
 cryptoStrikeMispricing:Opportunity[];
 /** Kalshi-only, NO-side only — see comboExoticNoMispricing.ts's header for
  * the full scope note and the standing-rule carve-out this required. Not
  * part of scanAllStrategies() because it needs a lookup map of the other
  * Kalshi quotes fetched the same run (its legs' own tickers), not just the
  * flat quotes list every other strategy here takes. */
 comboExoticNoMispricing:Opportunity[];
};

export type ScanReport={
 generatedAt:string;
 feeds:FeedStatus[];
 /** Quote count per category, combined across venues — the cheap way to confirm
  * real coverage (e.g. "is SPORTS actually full of player props") without
  * printing every individual quote. */
 categoryBreakdown:Record<string,number>;
 /** Transparency on the event-category join (eventCategoryJoin.ts): whether
  * each venue's event-level feed could be fetched, and how many OTHER
  * quotes it actually reclassified. If the events feeds fail, the scan
  * still runs on title-only classification rather than failing outright. */
 eventJoin:{feeds:FeedStatus[];reclassifiedCount:number};
 /** Player-prop (and other per-game) markets live nested inside each
  * Polymarket event, not in any flat list — confirmed live (2026-12-21,
  * .github/workflows/polymarket-us-check.yml) for a real game, where
  * /markets?slug=<game> returned nothing but /events?slug=<game> held
  * dozens of real player-stat contracts in its own "markets" array. This
  * reports how that per-event fetch went: how many SPORTS events were
  * attempted, how many failed individually (tolerated, not fatal — see
  * polymarketEventMarkets.ts), and how many extra quotes it added. */
 polymarketEventMarkets:{attempted:number;failed:number;quotesAdded:number};
 /** Live spot-price feed for cryptoStrikeMispricing.ts (see its header for
  * why this is a proxy, not Kalshi's actual settlement source). A failure
  * here just means that strategy finds nothing this run — it never fails
  * the scan. */
 cryptoSpotFeed:FeedStatus;
 opportunities:ScanOpportunities;
 /** Every quote this run actually classified and scanned, after the
  * event-category join. Exposed so a separate process (paperTradeCli.ts)
  * can run on the same fetched data without a second round of network
  * requests against either venue. */
 quotes:ContractQuote[];
};

export function scanAllStrategies(
 quotes:ContractQuote[],
 fees:FeeModel=DEFAULT_FEES,
 cryptoSpotPrices:Partial<Record<string,number>>={},
 now:string=new Date().toISOString(),
 // Separate combo quotes + a lookup of the other Kalshi quotes fetched the
 // same run, keyed by bare ticker (see comboExoticNoMispricing.ts's header
 // for why leg coverage has to come from quotes already fetched this run,
 // not a fresh per-leg call). Both default empty so existing callers/tests
 // that only pass the first four args are unaffected.
 comboQuotes:ContractQuote[]=[],
 leafQuotesByTicker:Map<string,ContractQuote> =new Map()
):ScanOpportunities{
 return {
  crossVenueArbitrage:scanCrossVenueArbitrage(quotes,fees),
  singleVenueOverround:scanSingleVenueOverround(quotes,fees),
  calendarTermStructure:scanCalendarTermStructure(quotes),
  cryptoStrikeMispricing:scanCryptoStrikeMispricing(quotes,cryptoSpotPrices,now),
  comboExoticNoMispricing:scanComboExoticNoMispricing(comboQuotes,leafQuotesByTicker,fees)
 };
}

export function categoryBreakdownOf(quotes:ContractQuote[]):Record<string,number>{
 const breakdown:Record<string,number>={};
 for(const quote of quotes)breakdown[quote.category]=(breakdown[quote.category]??0)+1;
 return breakdown;
}

export async function runLiveScan(fees:FeeModel=DEFAULT_FEES):Promise<ScanReport>{
 // Each venue's own two feeds (markets + events) are fetched sequentially,
 // not with Promise.all, to avoid doubling peak concurrent request rate
 // against that one host — a live run (2026-12-19) got Kalshi's events
 // feed rate-limited (HTTP 429) specifically when both of Kalshi's feeds
 // were fetched at once. The two *venues* still run in parallel with each
 // other, since they're separate hosts with separate rate limits.
 // CoinGecko (cryptoSpotPrices) is a third, unrelated host, so it runs
 // alongside the other two venues rather than after either of them.
 const [[kalshi,kalshiEvents,kalshiCryptoStrike,kalshiPlayerProps,kalshiCombo],[polymarket,polymarketEvents,eventMarkets],cryptoSpot]=await Promise.all([
  (async():Promise<[Awaited<ReturnType<typeof fetchKalshiMarkets>>,Awaited<ReturnType<typeof fetchKalshiEvents>>,Awaited<ReturnType<typeof fetchKalshiMarketsBySeries>>,Awaited<ReturnType<typeof fetchKalshiMarketsBySeries>>,Awaited<ReturnType<typeof fetchKalshiMarketsBySeries>>]>=>{
   const kalshiResult=await fetchKalshiMarkets();
   const kalshiEventsResult=await fetchKalshiEvents();
   // Fetched directly by series_ticker, not relied on to be included in
   // kalshiResult's broad paginated feed — see fetchKalshiMarketsBySeries's
   // header for the real, live-confirmed reason. Same single-host
   // sequencing as the other two Kalshi fetches above.
   const kalshiCryptoStrikeResult=await fetchKalshiMarketsBySeries(CRYPTO_STRIKE_SERIES_TICKERS);
   // Standalone NBA/NFL player-prop series — see propVolatility.ts's
   // PLAYER_PROP_SERIES_TICKERS header for why this exists (same
   // fetch-depth blind spot as the crypto-strike series above, confirmed
   // live 2026-12-27). Sequential for the same single-host rate-limit
   // reason as the rest of this block. pageLimit=1000/maxPages=1 (not the
   // crypto-strike call's 200/3 default): these series have hundreds of
   // open contracts, not "a couple", and the default's extra pagination
   // requests got every one of these 5 series HTTP 429'd on first wiring
   // — see fetchKalshiMarketsBySeries's header for the live evidence. A
   // short pause here too (not just between series within one call,
   // which fetchKalshiMarketsBySeries already does) — a real run right
   // after that per-series gap was added still got 4 of 5 series 429'd,
   // immediately after this same crypto-strike call with no gap at this
   // exact boundary, which is the one place that per-series gap doesn't
   // reach.
   await new Promise(resolve=>setTimeout(resolve,300));
   const kalshiPlayerPropsResult=await fetchKalshiMarketsBySeries(
    PLAYER_PROP_SERIES_TICKERS,undefined,1000,1
   );
   // Combo/exotic (KXMVECROSSCATEGORY) markets — see
   // comboExoticNoMispricing.ts's header for the full scope note. Same
   // single-host spacing as the player-prop fetch above (this is the one
   // call-boundary fetchKalshiMarketsBySeries's own internal per-series
   // delay doesn't reach, since there's only one series here too).
   // pageLimit/maxPages are a safety cap, not a known real total — the
   // live total count of open combo markets hasn't been established yet.
   await new Promise(resolve=>setTimeout(resolve,300));
   const kalshiComboResult=await fetchKalshiMarketsBySeries(
    ['KXMVECROSSCATEGORY'],undefined,1000,2
   );
   return [kalshiResult,kalshiEventsResult,kalshiCryptoStrikeResult,kalshiPlayerPropsResult,kalshiComboResult];
  })(),
  (async():Promise<[Awaited<ReturnType<typeof fetchPolymarketMarkets>>,Awaited<ReturnType<typeof fetchPolymarketEvents>>,Awaited<ReturnType<typeof fetchEventMarketsBatch>>]>=>{
   const polymarketResult=await fetchPolymarketMarkets();
   const polymarketEventsResult=await fetchPolymarketEvents();
   // Player-prop markets don't appear in the flat /markets feed at all —
   // see polymarketEventMarkets.ts's header for the live evidence. Fetched
   // only after both of this venue's other feeds are done (not
   // concurrently with them), for the same single-host request-rate
   // reason the rest of this function already follows.
   const sportsEventIds=polymarketEventsResult.ok
    ?polymarketEventsResult.events.filter(e=>e.venue==='Polymarket'&&e.category==='SPORTS').map(e=>e.eventId)
    :[];
   const eventMarketsResult=await fetchEventMarketsBatch(sportsEventIds);
   return [polymarketResult,polymarketEventsResult,eventMarketsResult];
  })(),
  fetchCryptoSpotPrices()
 ]);
 const existingIds=new Set([...kalshi.quotes,...polymarket.quotes].map(q=>q.id));
 const newEventMarketQuotes=eventMarkets.quotes.filter(q=>!existingIds.has(q.id));
 const newKalshiCryptoStrikeQuotes=kalshiCryptoStrike.quotes.filter(q=>!existingIds.has(q.id));
 const newKalshiPlayerPropQuotes=kalshiPlayerProps.quotes.filter(q=>!existingIds.has(q.id));
 const newKalshiComboQuotes=kalshiCombo.quotes.filter(q=>!existingIds.has(q.id));
 const rawQuotes=[...kalshi.quotes,...polymarket.quotes,...newEventMarketQuotes,...newKalshiCryptoStrikeQuotes,...newKalshiPlayerPropQuotes,...newKalshiComboQuotes];
 // Lookup of every Kalshi (not Polymarket) quote fetched this run, keyed by
 // its bare ticker (ids are always 'kalshi:'+ticker — see kalshi.ts) — how
 // comboExoticNoMispricing.ts resolves a combo leg's own ticker to a real
 // current quote without a second network call per leg.
 const kalshiQuotesByTicker=new Map<string,ContractQuote>();
 for(const q of [...kalshi.quotes,...newKalshiCryptoStrikeQuotes,...newKalshiPlayerPropQuotes]){
  if(q.venue==='Kalshi'&&q.id.startsWith('kalshi:'))kalshiQuotesByTicker.set(q.id.slice('kalshi:'.length),q);
 }
 const feeds:FeedStatus[]=[
  kalshi.ok
   ?{venue:'Kalshi',ok:true,count:kalshi.quotes.length}
   :{venue:'Kalshi',ok:false,count:0,error:kalshi.error},
  polymarket.ok
   ?{venue:'Polymarket',ok:true,count:polymarket.quotes.length}
   :{venue:'Polymarket',ok:false,count:0,error:polymarket.error},
  kalshiCryptoStrike.ok
   ?{venue:'Kalshi crypto-strike series',ok:true,count:newKalshiCryptoStrikeQuotes.length}
   :{venue:'Kalshi crypto-strike series',ok:false,count:newKalshiCryptoStrikeQuotes.length,
     error:`failed series: ${kalshiCryptoStrike.failedSeries.join(', ')}`},
  kalshiPlayerProps.ok
   ?{venue:'Kalshi player-prop series',ok:true,count:newKalshiPlayerPropQuotes.length}
   :{venue:'Kalshi player-prop series',ok:false,count:newKalshiPlayerPropQuotes.length,
     error:`failed series: ${kalshiPlayerProps.failedSeries.join(', ')}`},
  kalshiCombo.ok
   ?{venue:'Kalshi combo/exotic series',ok:true,count:newKalshiComboQuotes.length}
   :{venue:'Kalshi combo/exotic series',ok:false,count:newKalshiComboQuotes.length,
     error:`failed series: ${kalshiCombo.failedSeries.join(', ')}`}
 ];
 const eventJoinFeeds:FeedStatus[]=[
  kalshiEvents.ok
   ?{venue:'Kalshi events',ok:true,count:kalshiEvents.events.length}
   :{venue:'Kalshi events',ok:false,count:0,error:kalshiEvents.error},
  polymarketEvents.ok
   ?{venue:'Polymarket events',ok:true,count:polymarketEvents.events.length}
   :{venue:'Polymarket events',ok:false,count:0,error:polymarketEvents.error}
 ];
 const events:DiscoveredEvent[]=[
  ...(kalshiEvents.ok?kalshiEvents.events:[]),
  ...(polymarketEvents.ok?polymarketEvents.events:[])
 ];
 const {quotes,reclassifiedCount}=applyEventCategoryJoin(rawQuotes,buildEventCategoryIndex(events));
 const comboQuotes=quotes.filter(q=>q.comboLegs&&q.comboLegs.length>0);
 const generatedAt=new Date().toISOString();
 const cryptoSpotFeed:FeedStatus=cryptoSpot.ok
  ?{venue:'CoinGecko (crypto spot)',ok:true,count:Object.keys(cryptoSpot.prices).length}
  :{venue:'CoinGecko (crypto spot)',ok:false,count:0,error:cryptoSpot.error};
 return {
  generatedAt,
  feeds,
  categoryBreakdown:categoryBreakdownOf(quotes),
  eventJoin:{feeds:eventJoinFeeds,reclassifiedCount},
  polymarketEventMarkets:{
   attempted:eventMarkets.attempted,
   failed:eventMarkets.failedEventIds.length,
   quotesAdded:newEventMarketQuotes.length
  },
  cryptoSpotFeed,
  opportunities:scanAllStrategies(quotes,fees,cryptoSpot.prices,generatedAt,comboQuotes,kalshiQuotesByTicker),
  quotes
 };
}
