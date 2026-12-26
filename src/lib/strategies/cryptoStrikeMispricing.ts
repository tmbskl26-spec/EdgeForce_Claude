// Strategy: Kalshi 15-minute crypto strike mispricing (KXBTC15M, KXETH15M,
// KXXRP15M, KXSOL15M — added 2026-12-25, after the user pointed out these
// on pro.kalshi.com's own screener, which showed real volume behind them
// ($482M/24h on BTC alone, not a thin/dead market).
//
// Each of these markets opens with a `floor_strike` (or `cap_strike`) set
// to a reference index price at open time, and resolves Yes if the
// settlement price ends up at least that reference 15 minutes later — in
// effect "did the price go up or stay flat over this window" (confirmed
// live via raw Kalshi API fields, 2026-12-25,
// kalshi-crypto-strike-fields-check.yml). The settlement source is CF
// Benchmarks' BRTI, averaged over the 60 seconds before close — NOT a
// plain exchange spot price (that same workflow's rules_secondary text
// says so explicitly: a source "like Google or Coinbase may help guide
// your decision" but isn't what actually settles it).
//
// That means this can only ever be an approximate signal, never a
// certainty: it compares the market's quoted price against a free
// spot-price proxy (../providers/cryptoSpot.ts, CoinGecko), not against
// the real settlement index, so a result here can disagree with BRTI's
// own number — especially inside a fast-moving 15-minute window. The
// `minDeviation` buffer below exists specifically to only flag a gap large
// enough that ordinary spot-vs-BRTI basis noise is unlikely to explain it
// away on its own, and `maxSecondsToClose` keeps this to markets close
// enough to settlement that BRTI's own 60-second trailing average is
// mostly "already baked in" rather than still wide open.
//
// detect-and-alert only, like everything else in this repo —
// analyticsOnly:true, executionEnabled:false on every signal, and nothing
// here places an order.

import type {ContractQuote,Opportunity} from '../types';

// Also the list runner.ts fetches directly via kalshi.ts's
// fetchKalshiMarketsBySeries — see that function's header for why: the
// generic paginated /markets feed doesn't reliably reach these (confirmed
// live, 2026-12-26, kalshi-status-filter-check.yml — a 1000-row page of
// Kalshi's "active" markets, un-paginated further, contained zero 15M-
// series tickers, so these need fetching by series_ticker directly rather
// than hoping the broad feed's pagination happens to include them).
export const ASSET_SERIES:Record<string,string>={
 KXBTC15M:'BTC',KXETH15M:'ETH',KXXRP15M:'XRP',KXSOL15M:'SOL'
};
export const CRYPTO_STRIKE_SERIES_TICKERS=Object.keys(ASSET_SERIES);

export type CryptoStrikeOptions={
 /** Minimum spot-vs-strike relative deviation (e.g. 0.003 = 0.3%) before a
  * signal fires at all — comfortably above ordinary spot-vs-BRTI basis
  * noise for these assets by eye, not a backtested/tuned number. Lower it
  * only after actually comparing this feed's price against real settled
  * BRTI values over time. */
 minDeviation:number;
 /** Only look at markets closing within this many seconds. */
 maxSecondsToClose:number;
 /** How far the favored side's ask is allowed to already be from 1.00
  * before this considers the move "already priced in" and skips it. */
 alreadyPricedThreshold:number;
};

export const DEFAULT_CRYPTO_STRIKE_OPTIONS:CryptoStrikeOptions={
 minDeviation:0.003,
 maxSecondsToClose:90,
 alreadyPricedThreshold:0.90
};

/** `quote.id` is `kalshi:<ticker>` and a crypto-strike ticker starts with
 * its series (e.g. `KXBTC15M-26DEC251530-30` -> series `KXBTC15M`) —
 * cheaper and more direct than re-deriving it from title text. */
function assetSymbolFor(quote:ContractQuote):string|undefined{
 const ticker=quote.id.replace(/^kalshi:/,'');
 const series=ticker.split('-')[0];
 return series?ASSET_SERIES[series]:undefined;
}

export function evaluateCryptoStrikeMispricing(
 quote:ContractQuote,
 spotPrice:number|undefined,
 nowMs:number,
 opts:CryptoStrikeOptions=DEFAULT_CRYPTO_STRIKE_OPTIONS
):Opportunity|null{
 if(quote.venue!=='Kalshi')return null;
 if(quote.strikePrice===undefined||!quote.strikeType)return null;
 if(spotPrice===undefined)return null;
 if(!quote.expiresAt)return null;
 const assetSymbol=assetSymbolFor(quote);
 if(!assetSymbol)return null;

 const closeMs=Date.parse(quote.expiresAt);
 if(!Number.isFinite(closeMs))return null;
 const secondsToClose=(closeMs-nowMs)/1000;
 if(secondsToClose<0||secondsToClose>opts.maxSecondsToClose)return null;

 const deviation=(spotPrice-quote.strikePrice)/quote.strikePrice;
 if(Math.abs(deviation)<opts.minDeviation)return null;

 const spotFavorsYes=quote.strikeType==='greater_or_equal'?deviation>0:deviation<0;
 const favoredAsk=spotFavorsYes?quote.yesAsk:quote.noAsk;
 if(favoredAsk===undefined)return null;
 if(favoredAsk>=opts.alreadyPricedThreshold)return null; // already reflects it — nothing to flag

 return {
  strategy:'crypto-strike-mispricing',
  status:'candidate',
  legs:[quote],
  reason:`${assetSymbol} spot is ${(Math.abs(deviation)*100).toFixed(2)}% ${deviation>0?'above':'below'} `
   +`${quote.title}'s strike ($${quote.strikePrice}), with ${Math.round(secondsToClose)}s left, but `
   +`${spotFavorsYes?'YES':'NO'} is still only priced at ${favoredAsk.toFixed(2)} — proxied against a `
   +`free spot feed, not Kalshi's actual CF Benchmarks BRTI settlement source, so treat this as a `
   +`lower-confidence signal (see cryptoSpot.ts's header).`,
  analyticsOnly:true,
  executionEnabled:false
 };
}

export function scanCryptoStrikeMispricing(
 quotes:ContractQuote[],
 spotPrices:Partial<Record<string,number>>,
 now:string,
 opts:CryptoStrikeOptions=DEFAULT_CRYPTO_STRIKE_OPTIONS
):Opportunity[]{
 const nowMs=Date.parse(now);
 const opportunities:Opportunity[]=[];
 for(const quote of quotes){
  const assetSymbol=assetSymbolFor(quote);
  if(!assetSymbol)continue;
  const opportunity=evaluateCryptoStrikeMispricing(quote,spotPrices[assetSymbol],nowMs,opts);
  if(opportunity)opportunities.push(opportunity);
 }
 return opportunities;
}
