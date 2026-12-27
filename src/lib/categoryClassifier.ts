// Classifies a contract title into the MarketCategory buckets used by
// contractSignature.ts and the strategies that key off category (numeric
// equivalence is only attempted within CRYPTO/ECONOMICS/FINANCE/POLITICS;
// everything else falls back to text similarity). Same rule shape as a
// mature sibling project's classifier — keyword regexes, first match wins,
// 'OTHER' if nothing matches. Simple on purpose: a wrong classification
// just routes a contract to the text-similarity fallback instead of the
// numeric-signature path, it doesn't silently fabricate a match.
//
// Title keywords alone systematically miss venue-labeled markets whose
// title has no domain keyword in it at all — a generic moneyline/spread
// market ("Lakers vs. Celtics — Who wins?") has no stat keyword and no
// league keyword, so it fell to OTHER on title text alone even though it's
// obviously a sports market. Found via a live run (2026-12-19) showing
// OTHER (6378) vastly outnumbering SPORTS (251) in the category breakdown.
//
// The fix is the `venueCategory` hint both providers already pass through
// (Kalshi's/Polymarket's own per-market category/tag field — often
// literally "Sports", "Politics", "Crypto", "Business"), checked as its own
// pass with its own, deliberately more generic word list. It is kept
// separate from TITLE_RULES rather than folded into one combined-text
// check: a bare word like "tech" or "sports" is safe to match against a
// short venue-supplied label field, but unsafe against free-text titles,
// where it would collide with real proper nouns ("Georgia Tech",
// "Virginia Tech" are common college sports market subjects; matching
// bare "tech" against the title would misfile them as TECH before SPORTS
// ever got a look, since school names carry none of SPORTS' keywords
// either). Title keywords are checked first (the more specific signal);
// the venue category label is the fallback when the title alone doesn't
// give it away.
import type {MarketCategory} from './types';

// Standalone Kalshi player-prop markets (confirmed live, 2026-12-27, once
// the broad-feed fetch-depth gap for these was fixed — see
// propVolatility.ts's PLAYER_PROP_SERIES_TICKERS) are titled e.g. "Ayo
// Dosunmu: 30+ points" or "<Player>: N+ passing yards" — no league/team
// keyword at all, and "points"/"yards" are each too generic to add as
// bare keywords here (would misfile "Dow gains 200 points" or "$50 in
// gift-card points" as SPORTS). Scoped to the exact "N+ <stat>"
// phrasing these real titles use (the same threshold shape
// propVolatility.ts's THRESHOLD_PATTERN already requires) rather than
// the bare word, so it only fires on an actual player-prop-shaped title.
const PLAYER_PROP_SPORTS_PATTERN=
 /\b\d+(?:\.\d+)?\+\s*(?:points?|(?:passing|rushing|receiving)\s+yards?|touchdowns?|receptions?|strikeouts?|saves?|goals?)\b/i;

const TITLE_RULES:Array<[MarketCategory,RegExp]>=[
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

// Matched only against the venue's own category/tag field, never the
// title — see header comment for why bare words like "tech" or "sports"
// are only safe there.
const VENUE_LABEL_RULES:Array<[MarketCategory,RegExp]>=[
 ['SPORTS',/\bsports?\b/i],
 ['POLITICS',/\bpolitics?\b|\bpolitical\b|\belections?\b/i],
 ['ECONOMICS',/\beconomy\b|\beconomics?\b/i],
 ['CRYPTO',/\bcrypto(?:currency)?\b/i],
 ['TECH',/\btech(?:nology)?\b/i],
 ['ENTERTAINMENT',/\bentertainment\b|\bpop culture\b/i],
 ['GEOPOLITICS',/\bgeopolitics\b|\bworld affairs\b/i],
 ['LEGAL',/\blegal\b/i],
 ['FINANCE',/\bfinance\b|\bfinancial\b|\bbusiness\b/i]
];

export function classifyMarketCategory(title:string,venueCategory?:string):MarketCategory{
 if(PLAYER_PROP_SPORTS_PATTERN.test(title))return 'SPORTS';
 for(const [category,pattern] of TITLE_RULES)if(pattern.test(title))return category;
 const label=(venueCategory??'').trim();
 if(label)for(const [category,pattern] of VENUE_LABEL_RULES)if(pattern.test(label))return category;
 return 'OTHER';
}
