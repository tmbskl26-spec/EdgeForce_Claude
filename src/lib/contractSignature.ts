// Decides whether two ContractQuotes from different venues are the same bet.
//
// Pure word-overlap similarity cannot tell "Bitcoin above $90,000" from
// "Bitcoin above $100,000" apart — the two titles share every word except
// the one token that actually decides whether the contracts are the same
// bet. For numeric-threshold categories (crypto prices, economic
// indicators, index/commodity levels, and vote-share-style political
// numbers) this module extracts a structured {asset, direction, threshold,
// unit} signature and requires it to match. Word overlap is still used,
// but only as a secondary sanity check and as the sole check for titles
// that don't carry an extractable number.
//
// Deliberately conservative: a title that doesn't match a known asset,
// doesn't carry an extractable number, or has no clear above/below/range
// phrasing returns null rather than a guessed signature. Weather is left
// out of structured extraction entirely — a bare temperature number means
// nothing without a normalized location, and collapsing cities into one
// generic asset would silently merge unrelated markets, which is worse than
// falling back to text similarity.
//
// SPORTS gets the same treatment, but only for player-prop markets ("LeBron
// James Over 7.5 Rebounds"): the exact bug this module exists to catch for
// crypto ("Bitcoin above $90,000" vs "$100,000") shows up identically here
// — "...Over 7.5 Rebounds" and "...Over 8.5 Rebounds" share every word but
// the line. Non-prop sports titles (moneylines, spreads — no player+stat
// pair to anchor on) fall back to text similarity exactly as before.

import type {ContractQuote,MarketCategory} from './types';

export type NumericUnit='USD'|'PERCENT'|'COUNT';
export type NumericDirection='ABOVE'|'BELOW'|'RANGE';

export type NumericContractSignature={
 asset:string;
 direction:NumericDirection;
 threshold:number;
 thresholdHigh?:number;
 unit:NumericUnit;
};

// Categories where the contract's identity hinges on a number rather than
// on the title's wording alone.
export const NUMERIC_EQUIVALENCE_CATEGORIES=new Set<MarketCategory>(['CRYPTO','ECONOMICS','FINANCE','POLITICS','SPORTS']);

const ASSET_RULES:Array<[string,RegExp]>=[
 ['BTC',/\b(bitcoin|btc)\b/i],
 ['ETH',/\b(ethereum|\beth\b)/i],
 ['SOL',/\b(solana|\bsol\b)/i],
 ['XRP',/\bxrp\b/i],
 ['DOGE',/\b(dogecoin|doge)\b/i],
 ['CPI',/\bcpi\b|\bconsumer price index\b/i],
 ['GDP',/\bgdp\b/i],
 ['UNEMPLOYMENT',/\bunemployment\b/i],
 ['FED_RATE',/\b(fed funds|federal funds|fed rate|interest rate|rate (?:cut|hike))\b/i],
 ['SPX',/\bs&p ?500\b|\bs&p\b|\bspx\b/i],
 ['NASDAQ',/\bnasdaq\b/i],
 ['DOW',/\bdow\b/i],
 ['GOLD',/\bgold\b/i],
 ['OIL',/\boil\b|\bwti\b|\bcrude\b/i]
];

const ABOVE=/\b(above|over|exceed(?:s|ed)?|more than|higher than|at least|or higher|or above|or more|greater than|reach(?:es|ed)?|hit|surpass(?:es|ed)?|win(?:s)? (?:with|by))\b/i;
const BELOW=/\b(below|under|less than|lower than|at most|or lower|or below|or fewer|falls? below|drops? below)\b/i;
const BETWEEN=/\bbetween\b/i;

const STAT_RULES:Array<[string,RegExp]>=[
 ['POINTS',/\b(points?|pts)\b/i],
 ['REBOUNDS',/\b(rebounds?|boards?|reb)\b/i],
 ['ASSISTS',/\b(assists?|ast)\b/i],
 ['STEALS',/\b(steals?|stl)\b/i],
 ['BLOCKS',/\b(blocks?|blk)\b/i],
 ['THREES',/\b(three[- ]?pointers?|threes|3[- ]?pointers?|3pt)\b/i]
];

// Player-prop subject has no fixed vocabulary either, so the player's name
// is read as the capitalized phrase at the very start of the (interrogative-
// stripped) title — the common "<Player Name> ..." or Kalshi-style
// "<Player Name> <stat> — <line> — Yes" shape. A title phrased the other
// way round ("Over 7.5 Rebounds for LeBron James") won't match: that's a
// missed match (falls back to text similarity), never a wrong one, which
// is the safe failure direction for this module.
function extractPlayerPropSignature(title:string):NumericContractSignature|null{
 const stripped=title.replace(/^\s*(will|does|is|did|can|could|would)\s+/i,'');
 // Capped at two capitalized words (the common first+last name case) rather
 // than three, so a following capitalized verb ("Over", "Under", "Scores")
 // isn't swept into the name. A genuinely three-word surname is a known,
 // accepted miss here — it falls back to text similarity, not a wrong name.
 const nameMatch=stripped.match(/^([A-Z][a-zA-Z.'-]+(?:\s[A-Z][a-zA-Z.'-]+){0,1})\b/);
 if(!nameMatch||!nameMatch[1])return null;
 // A title that opens with the direction word itself ("Over 7.5 Rebounds
 // for LeBron James") would otherwise be misread as a player named "Over" —
 // reject rather than fabricate a name.
 if(ABOVE.test(nameMatch[1])||BELOW.test(nameMatch[1]))return null;

 let statSymbol:string|undefined;
 for(const [symbol,pattern] of STAT_RULES)if(pattern.test(stripped)){statSymbol=symbol;break;}
 if(!statSymbol)return null;

 const numberMatch=stripped.match(/(\d+(?:\.\d+)?)\+?/);
 if(!numberMatch||!numberMatch[1])return null;
 const threshold=Number(numberMatch[1]);
 if(!Number.isFinite(threshold))return null;

 const asset=nameMatch[1].trim().toUpperCase().replace(/\s+/g,'_')+'_'+statSymbol;
 if(BELOW.test(stripped))return {asset,direction:'BELOW',threshold,unit:'COUNT'};
 if(ABOVE.test(stripped))return {asset,direction:'ABOVE',threshold,unit:'COUNT'};
 return null;
}

function parseNumber(raw:string,suffix?:string):number{
 const n=Number(raw.replace(/,/g,''));
 if(!Number.isFinite(n))return NaN;
 const s=(suffix||'').toLowerCase();
 if(s==='k')return n*1_000;
 if(s==='m'||s==='million')return n*1_000_000;
 if(s==='b'||s==='bn'||s==='billion')return n*1_000_000_000;
 return n;
}

function extractThresholds(title:string):{values:number[];unit:NumericUnit}|null{
 const usd=[...title.matchAll(/\$\s?([\d][\d,]*(?:\.\d+)?)\s?(k|m|b|bn|million|billion)?\b/gi)]
  .map(m=>parseNumber(m[1]??'',m[2]))
  .filter(Number.isFinite);
 if(usd.length)return {values:usd,unit:'USD'};

 const pct=[...title.matchAll(/([\d]+(?:\.\d+)?)\s?%/g)]
  .map(m=>Number(m[1]))
  .filter(Number.isFinite);
 if(pct.length)return {values:pct,unit:'PERCENT'};

 const bps=[...title.matchAll(/([\d]+(?:\.\d+)?)\s?(?:bps|basis points)/gi)]
  .map(m=>Number(m[1])/100)
  .filter(Number.isFinite);
 if(bps.length)return {values:bps,unit:'PERCENT'};

 // Casual phrasing with no "$" ("BTC 100k", "Bitcoin hit 100k")
 const bareK=[...title.matchAll(/\b([\d]+(?:\.\d+)?)\s?k\b/gi)]
  .map(m=>Number(m[1])*1000)
  .filter(Number.isFinite);
 if(bareK.length)return {values:bareK,unit:'USD'};

 return null;
}

// Political numeric subjects have no fixed vocabulary (any candidate/party
// name), so the "asset" for a POLITICS title is the normalized subject noun
// phrase immediately preceding the number/direction, when one can be found
// with reasonable confidence. This is intentionally narrow: it only fires
// for an explicit "<Name> <verb> <pct>%" shape, never a bare guess.
function extractPoliticalSubject(title:string):string|null{
 // Strip a leading interrogative so it isn't mistaken for the subject's name
 // ("Will Jane Smith win..." should find "Jane Smith", not "Will Jane").
 const stripped=title.replace(/^\s*(will|does|is|did|can|could|would)\s+/i,'');
 const match=stripped.match(/\b([A-Z][a-zA-Z.'-]+(?:\s[A-Z][a-zA-Z.'-]+){0,2})\b[^.?!]{0,40}?(\d+(?:\.\d+)?)\s?%/);
 if(!match||!match[1])return null;
 return match[1].trim().toUpperCase().replace(/\s+/g,'_');
}

export function extractNumericSignature(title:string,category:MarketCategory):NumericContractSignature|null{
 if(category==='SPORTS')return extractPlayerPropSignature(title);

 let asset:string|undefined;
 for(const [symbol,pattern] of ASSET_RULES){
  if(pattern.test(title)){asset=symbol;break;}
 }
 if(!asset&&category==='POLITICS'){
  asset=extractPoliticalSubject(title)??undefined;
 }
 if(!asset)return null;

 const thresholds=extractThresholds(title);
 if(!thresholds||!thresholds.values.length)return null;

 if(BETWEEN.test(title)&&thresholds.values.length>=2){
  const [low,high]=[...thresholds.values].sort((a,b)=>a-b) as [number,number];
  return {asset,direction:'RANGE',threshold:low,thresholdHigh:high,unit:thresholds.unit};
 }
 const value=thresholds.values[0] as number;
 if(BELOW.test(title))return {asset,direction:'BELOW',threshold:value,unit:thresholds.unit};
 if(ABOVE.test(title))return {asset,direction:'ABOVE',threshold:value,unit:thresholds.unit};
 // A number exists but no comparison direction could be read from the
 // title — too ambiguous to trust for equivalence.
 return null;
}

export function numericSignaturesCompatible(
 a:NumericContractSignature,
 b:NumericContractSignature,
 toleranceRatio=.01
):{compatible:boolean;reason:string}{
 if(a.asset!==b.asset)return {compatible:false,reason:'different underlying asset or indicator'};
 if(a.unit!==b.unit)return {compatible:false,reason:'different unit (e.g. USD vs percent vs stat count)'};
 if(a.direction!==b.direction)return {compatible:false,reason:'different comparison direction (above vs below vs range)'};
 const close=(x:number,y:number)=>Math.abs(x-y)<=Math.max(1,Math.abs(y))*toleranceRatio;
 if(!close(a.threshold,b.threshold))return {compatible:false,reason:'threshold values differ beyond tolerance'};
 if(a.direction==='RANGE'){
  if(a.thresholdHigh===undefined||b.thresholdHigh===undefined||!close(a.thresholdHigh,b.thresholdHigh)){
   return {compatible:false,reason:'range upper bound differs beyond tolerance'};
  }
 }
 return {compatible:true,reason:'matching asset, direction and threshold within tolerance'};
}

const STOPWORDS=new Set(['will','the','a','an','to','of','by','on','in','before','after','be','is','this','that']);

function normalizedWords(value:string):string[]{
 return value.toLowerCase()
  .replace(/[^a-z0-9\s]/g,' ')
  .split(/\s+/)
  .filter(Boolean)
  .filter(x=>!STOPWORDS.has(x));
}

export function titleSimilarity(a:string,b:string):number{
 const aw=new Set(normalizedWords(a));
 const bw=new Set(normalizedWords(b));
 if(!aw.size||!bw.size)return 0;
 let overlap=0;
 for(const word of aw)if(bw.has(word))overlap++;
 return overlap/Math.max(aw.size,bw.size);
}

function expiryCompatible(a:ContractQuote,b:ContractQuote,toleranceMs=36*60*60*1000):boolean{
 if(!a.expiresAt||!b.expiresAt)return true;
 return Math.abs(new Date(a.expiresAt).getTime()-new Date(b.expiresAt).getTime())<=toleranceMs;
}

export type EquivalenceResult={equivalent:boolean;similarity:number;reason:string};

export function equivalentContractPair(a:ContractQuote,b:ContractQuote):EquivalenceResult{
 if(a.venue===b.venue)return {equivalent:false,similarity:0,reason:'same venue'};
 if(a.category!==b.category)return {equivalent:false,similarity:0,reason:'different category'};

 const similarity=titleSimilarity(a.title,b.title);
 const expiryOk=expiryCompatible(a,b);

 if(NUMERIC_EQUIVALENCE_CATEGORIES.has(a.category)){
  const sigA=extractNumericSignature(a.title,a.category);
  const sigB=extractNumericSignature(b.title,b.category);
  if(sigA&&sigB){
   const check=numericSignaturesCompatible(sigA,sigB);
   // Require some residual text overlap even once the numeric signature
   // matches, so two same-asset-same-threshold contracts about genuinely
   // different questions don't get waved through on numbers alone.
   const equivalent=check.compatible&&expiryOk&&similarity>=.35;
   const reason=!check.compatible?'numeric threshold mismatch: '+check.reason
    :!expiryOk?'numeric signatures match but expiry windows differ by more than 36h'
    :!equivalent?'numeric signatures match but titles share too little context; requires manual resolution-rule verification'
    :'matching numeric threshold signature ('+check.reason+') with compatible expiry';
   return {equivalent,similarity,reason};
  }
  // Fall through to text-only comparison when either title couldn't be
  // parsed into a numeric signature.
 }

 const equivalent=similarity>=.78&&expiryOk;
 return {
  equivalent,
  similarity,
  reason:equivalent?'high text similarity with compatible expiry':'requires manual resolution-rule verification'
 };
}
