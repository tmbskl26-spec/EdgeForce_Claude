// Hand-ported mirror of src/lib/categoryClassifier.ts — same content and
// same reasoning as netlify/functions/lib/classifier.mjs (this project's
// other serverless runtime). Azure Functions' Node v4 model runs plain
// CommonJS here rather than ESM, and like the Netlify copy, there's no
// build step wiring this repo's src/lib/*.ts into either function bundle,
// so this is a small, well-commented copy rather than a fragile cross-
// bundle import. KEEP IN SYNC BY HAND with both
// src/lib/categoryClassifier.ts and netlify/functions/lib/classifier.mjs.

const TITLE_RULES = [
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

const VENUE_LABEL_RULES = [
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

function classifyMarketCategory(title, venueCategory) {
 for (const [category, pattern] of TITLE_RULES) if (pattern.test(title)) return category;
 const label = (venueCategory ?? '').trim();
 if (label) for (const [category, pattern] of VENUE_LABEL_RULES) if (pattern.test(label)) return category;
 return 'OTHER';
}

module.exports = { classifyMarketCategory };
