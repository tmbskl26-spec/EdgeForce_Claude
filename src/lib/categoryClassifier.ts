// Classifies a contract title into the MarketCategory buckets used by
// contractSignature.ts and the strategies that key off category (numeric
// equivalence is only attempted within CRYPTO/ECONOMICS/FINANCE/POLITICS;
// everything else falls back to text similarity). Same rule shape as a
// mature sibling project's classifier — keyword regexes, first match wins,
// 'OTHER' if nothing matches. Simple on purpose: a wrong classification
// just routes a contract to the text-similarity fallback instead of the
// numeric-signature path, it doesn't silently fabricate a match.

import type {MarketCategory} from './types';

const CATEGORY_RULES:Array<[MarketCategory,RegExp]>=[
 ['SPORTS',/\b(nfl|nba|wnba|mlb|nhl|ncaa|football|basketball|baseball|hockey|soccer|tennis|ufc|mma|golf|world cup|super bowl|championship|playoffs?|formula 1|f1|cricket|rugby|rebounds?|boards?|assists?|steals?|blocks?|three[- ]?pointers?|double-double|triple-double)\b/i],
 ['POLITICS',/\b(election|president|senate|house|congress|governor|democrat|republican|primary|nominee|vote|ballot|poll|midterm|cabinet)\b/i],
 ['ECONOMICS',/\b(fed|federal reserve|inflation|cpi|gdp|unemployment|jobs report|interest rate|rate cut|rate hike|recession|tariff|payroll|pce)\b/i],
 ['CRYPTO',/\b(bitcoin|btc|ethereum|eth|crypto|solana|sol|token|blockchain|dogecoin|xrp|stablecoin)\b/i],
 ['WEATHER',/\b(weather|temperature|rain|snow|hurricane|storm|tornado|precipitation|heat|cold|wind|landfall)\b/i],
 ['TECH',/\b(ai|artificial intelligence|openai|apple|google|microsoft|nvidia|tesla|spacex|launch|iphone|software|chip|semiconductor|robotaxi)\b/i],
 ['ENTERTAINMENT',/\b(movie|film|box office|oscar|emmy|grammy|album|song|celebrity|netflix|tv|show|award|streaming)\b/i],
 ['GEOPOLITICS',/\b(war|ceasefire|invasion|ukraine|russia|china|taiwan|israel|iran|nato|sanction|treaty|military|missile|peace deal)\b/i],
 ['SCIENCE',/\b(science|space|nasa|climate|vaccine|fda|drug|trial|research|asteroid|moon|mars|spacecraft)\b/i],
 ['LEGAL',/\b(court|supreme court|lawsuit|ruling|judge|indictment|conviction|trial|legal|ban|regulation|appeal)\b/i],
 ['FINANCE',/\b(stock|s&p|nasdaq|dow|oil|gold|treasury|yield|earnings|ipo|market cap|mortgage|bond|commodity)\b/i]
];

export function classifyMarketCategory(title:string,venueCategory?:string):MarketCategory{
 const text=(venueCategory??'')+' '+title;
 for(const [category,pattern] of CATEGORY_RULES)if(pattern.test(text))return category;
 return 'OTHER';
}
