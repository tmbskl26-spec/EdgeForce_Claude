// Live spot-price feed for the crypto strike-mispricing strategy
// (../strategies/cryptoStrikeMispricing.ts). CoinGecko's `simple/price`
// endpoint needs no API key for this volume of requests — same "read-only,
// no key" pattern as every other provider in this repo.
//
// IMPORTANT, read before trusting a signal built on this feed: Kalshi's
// KXBTC15M/KXETH15M/KXXRP15M/KXSOL15M markets do NOT settle against this
// price, or against any single exchange's spot price. Per the real raw
// market data (confirmed live, 2026-12-25,
// .github/workflows/kalshi-crypto-strike-fields-check.yml), each market's
// own rules read: "the price used to determine this market is based on CF
// Benchmarks' corresponding Real Time Index (RTI)... checking a source
// like Google or Coinbase may help guide your decision" but is explicitly
// NOT the settlement source, which is a 60-second trailing average of
// BRTI right before close. CoinGecko's aggregated price is a reasonable
// stand-in for that index, not a guarantee of matching it — treat every
// signal built from this feed as lower-confidence than a same-venue or
// cross-venue quote comparison, and see cryptoStrikeMispricing.ts's own
// buffer, which exists specifically to allow for this gap.

export type CryptoAsset='BTC'|'ETH'|'XRP'|'SOL';

const COINGECKO_IDS:Record<CryptoAsset,string>={
 BTC:'bitcoin',ETH:'ethereum',XRP:'ripple',SOL:'solana'
};

type CoinGeckoResponse=Record<string,{usd?:number}>;

export function normalizeCryptoSpotPrices(
 assets:CryptoAsset[],
 payload:CoinGeckoResponse
):Partial<Record<CryptoAsset,number>>{
 const prices:Partial<Record<CryptoAsset,number>>={};
 for(const asset of assets){
  const value=payload[COINGECKO_IDS[asset]]?.usd;
  if(typeof value==='number'&&Number.isFinite(value)&&value>0)prices[asset]=value;
 }
 return prices;
}

export type CryptoSpotFetchResult=
 |{ok:true;prices:Partial<Record<CryptoAsset,number>>}
 |{ok:false;prices:Partial<Record<CryptoAsset,number>>;error:string};

export async function fetchCryptoSpotPrices(
 assets:CryptoAsset[]=['BTC','ETH','XRP','SOL'],
 baseUrl=process.env.COINGECKO_API_BASE_URL||'https://api.coingecko.com/api/v3'
):Promise<CryptoSpotFetchResult>{
 try{
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),8000);
  let payload:CoinGeckoResponse;
  try{
   const url=new URL(baseUrl.replace(/\/$/,'')+'/simple/price');
   url.searchParams.set('ids',assets.map(a=>COINGECKO_IDS[a]).join(','));
   url.searchParams.set('vs_currencies','usd');
   const res=await fetch(url,{headers:{Accept:'application/json'},signal:controller.signal});
   if(!res.ok)throw new Error(`HTTP ${res.status}`);
   payload=await res.json() as CoinGeckoResponse;
  }finally{
   clearTimeout(timer);
  }
  return {ok:true,prices:normalizeCryptoSpotPrices(assets,payload)};
 }catch(error){
  return {ok:false,prices:{},error:error instanceof Error?error.message:'CoinGecko request failed'};
 }
}
