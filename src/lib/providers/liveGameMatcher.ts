// Matches live games (from ESPN's public scoreboard) to each venue's own
// game-level identifiers, so the rest of the repo can answer "which markets
// belong to the game that's on right now" without guessing blind.
//
// This exists because of a real, live-verified finding (2026-12-22/23, via
// .github/workflows/live-game-match-check.yml and polymarket-slug-check.yml,
// never guessed from memory):
//
// - Kalshi needs NO matching step at all. Its flat, unfiltered `/markets`
//   feed already contains every open market, player props included, and
//   each event ticker already embeds the date and both teams directly
//   (e.g. `KXNHLGOAL-26DEC22BOSNYI` = Dec 22, BOS @ NYI). So "is this
//   market for the game that's live right now" is answered by parsing the
//   ticker, not by querying another feed.
// - Polymarket's single-game event slugs follow the pattern
//   `{league}-{awayAbbr}-{homeAbbr}-{date}`, but two details are easy to
//   get wrong and were only confirmed by testing against the real
//   gamma-api and the real polymarket.us listing pages directly:
//     1. `{date}` is the US-Eastern calendar date of the game, not the
//        naive UTC date of ESPN's event timestamp. A 7pm ET game is
//        already the next calendar day in UTC, so using UTC verbatim
//        made every single guess fail in the first live test.
//     2. A handful of teams use a different short code on Polymarket than
//        ESPN's own abbreviation. Confirmed by diffing ESPN's scoreboard
//        abbreviations against the real hrefs on polymarket.us/sports/nhl
//        and /sports/nba:
//          ESPN  -> Polymarket   (team)
//          LA    -> lak          (LA Kings; Polymarket's slug needs the
//                                 fuller "lak", "la" alone 404s)
//          MTL   -> mon          (Montreal Canadiens)
//          VGK   -> veg          (Vegas Golden Knights)
//          WSH   -> was          (Washington Wizards/Capitals)
//     Every other team code tested (STL, TB, BOS, NYI, NJ, NYR, BUF, PIT,
//     TOR, DET, WPG, NSH, SJ, OKC, DAL, GS, ...) matched Polymarket's own
//     slug verbatim with no alias needed.
//
// Not every correctly-built slug is guaranteed to resolve the moment a game
// is found live on ESPN — Polymarket's event object for a given game can
// simply not exist yet. Callers should treat an empty gamma-api response as
// "not available yet", not as a permanent miss, and are free to retry later.

export type EspnGame={
 league:string;
 awayAbbr:string;
 homeAbbr:string;
 /** ESPN's own event state: "pre" | "in" | "post" (and others it may add). */
 state:string;
 /** Human-readable game clock/status, e.g. "11:33 - 3rd Period". */
 detail?:string;
 /** ISO 8601 UTC kickoff/start timestamp, as ESPN reports it. */
 startTimeUtc:string;
};

export type EspnScoreboardFetchResult=
 |{ok:true;games:EspnGame[]}
 |{ok:false;games:EspnGame[];error:string};

const ESPN_SPORT_PATH:Record<string,string>={
 nhl:'hockey/nhl',
 nba:'basketball/nba',
 nfl:'football/nfl'
};

type EspnCompetitor={
 homeAway?:'home'|'away';
 team?:{abbreviation?:string};
};

type EspnEvent={
 date?:string;
 status?:{type?:{state?:string;detail?:string;shortDetail?:string}};
 competitions?:Array<{competitors?:EspnCompetitor[]}>;
};

type EspnScoreboardResponse={events?:EspnEvent[]};

/** Fetches ESPN's public, keyless scoreboard for one league. Confirmed live
 * (2026-12-22, live-scores-check.yml): HTTP/2 200, permissive CORS,
 * `cache-control: max-age=10` (no point polling faster than that), and no
 * rate-limit signs across 5 rapid repeated calls. */
export async function fetchEspnScoreboard(
 league:string,
 baseUrl=process.env.ESPN_SCOREBOARD_BASE_URL||'https://site.api.espn.com/apis/site/v2/sports'
):Promise<EspnScoreboardFetchResult>{
 const sportPath=ESPN_SPORT_PATH[league.toLowerCase()];
 if(!sportPath)return {ok:false,games:[],error:`Unsupported league for ESPN scoreboard: ${league}`};
 const controller=new AbortController();
 const timer=setTimeout(()=>controller.abort(),8000);
 try{
  const res=await fetch(`${baseUrl.replace(/\/$/,'')}/${sportPath}/scoreboard`,{
   headers:{Accept:'application/json'},
   signal:controller.signal
  });
  if(!res.ok)return {ok:false,games:[],error:`HTTP ${res.status}`};
  const payload=await res.json() as EspnScoreboardResponse;
  return {ok:true,games:normalizeEspnScoreboard(league,payload)};
 }catch(error){
  return {ok:false,games:[],error:error instanceof Error?error.message:'ESPN scoreboard request failed'};
 }finally{
  clearTimeout(timer);
 }
}

export function normalizeEspnScoreboard(league:string,payload:EspnScoreboardResponse):EspnGame[]{
 const events=Array.isArray(payload.events)?payload.events:[];
 const games:EspnGame[]=[];
 for(const event of events){
  const competitors=event.competitions?.[0]?.competitors??[];
  const away=competitors.find(c=>c.homeAway==='away')?.team?.abbreviation;
  const home=competitors.find(c=>c.homeAway==='home')?.team?.abbreviation;
  const startTimeUtc=event.date;
  if(!away||!home||!startTimeUtc)continue;
  games.push({
   league:league.toLowerCase(),
   awayAbbr:away,
   homeAbbr:home,
   state:event.status?.type?.state??'unknown',
   detail:event.status?.type?.detail??event.status?.type?.shortDetail,
   startTimeUtc
  });
 }
 return games;
}

// --- Kalshi: ticker-embedded date+teams, no venue query needed ---------

// Matches event tickers like `KXNHLGOAL-26DEC22BOSNYI`: a `KX`-prefixed
// series ticker (letters and digits — `KXNHLF10G` is a real confirmed
// prefix), then a 2-digit year, 3-letter month, 2-digit day, and two team
// codes run together with no separator. Confirmed live against real
// tickers for NHL assists, goals, points, spreads, team totals, totals,
// first-goal, first-10-minutes-goal and full-game markets (KXNHLAST/GOAL/
// PTS/SPREAD/TEAMTOTAL/TOTAL/FIRSTGOAL/F10G/GAME).
const KALSHI_TICKER_PATTERN=/^KX[A-Z0-9]+-(\d{2})([A-Z]{3})(\d{2})([A-Z]{4,8})$/;

const MONTH_INDEX:Record<string,number>={
 JAN:0,FEB:1,MAR:2,APR:3,MAY:4,JUN:5,JUL:6,AUG:7,SEP:8,OCT:9,NOV:10,DEC:11
};

// Standard NHL/NBA short codes (ESPN-style), used only to split a ticker's
// run-together team codes (e.g. "NJNYR" -> "NJ"+"NYR") — team codes are
// themselves public, stable facts, not something this sandbox needed to
// verify live. Kept to 2-4 letters each, same as Kalshi's own tickers.
const KNOWN_TEAM_CODES=new Set([
 // NHL
 'ANA','ARI','BOS','BUF','CGY','CAR','CHI','COL','CBJ','DAL','DET','EDM',
 'FLA','LA','MIN','MTL','NSH','NJ','NYI','NYR','OTT','PHI','PIT','SJ',
 'SEA','STL','TB','TOR','VAN','VGK','WSH','WPG','UTA',
 // NBA
 'ATL','BKN','CHA','CLE','DEN','GS','HOU','IND','LAC','LAL','MEM','MIA',
 'MIL','NO','NY','OKC','ORL','PHX','POR','SA','SAC','UTAH'
]);

/** Splits a run-together team-code pair (e.g. "BOSNYI", "NJNYR", "LAMIN")
 * by trying each side's length against the known-code set, preferring the
 * most common 3+3 split first. Returns `null` if no combination of known
 * codes accounts for the whole string. */
function splitTeamCodes(combined:string):[string,string]|null{
 for(const team1Len of [3,2,4]){
  const team2Len=combined.length-team1Len;
  if(team2Len<2||team2Len>4)continue;
  const team1=combined.slice(0,team1Len);
  const team2=combined.slice(team1Len);
  if(KNOWN_TEAM_CODES.has(team1)&&KNOWN_TEAM_CODES.has(team2))return [team1,team2];
 }
 return null;
}

export type ParsedKalshiTicker={
 /** US-Eastern calendar date embedded in the ticker, as YYYY-MM-DD. */
 date:string;
 team1:string;
 team2:string;
};

/** Parses a Kalshi event ticker's embedded date and teams. Returns `null`
 * for any ticker that doesn't match the known shape, or whose team-code
 * pair can't be split against the known team-code set, rather than
 * guessing — an unparsed ticker should fall back to matching by title
 * text, not be silently dropped or split wrong. */
export function parseKalshiTicker(ticker:string):ParsedKalshiTicker|null{
 const match=KALSHI_TICKER_PATTERN.exec(ticker.toUpperCase());
 if(!match)return null;
 const [,yy,mon,dd,teamsCombined]=match;
 if(yy===undefined||mon===undefined||dd===undefined||teamsCombined===undefined)return null;
 const monthIndex=MONTH_INDEX[mon];
 if(monthIndex===undefined)return null;
 const teams=splitTeamCodes(teamsCombined);
 if(!teams)return null;
 const year=2000+Number(yy);
 const date=`${year}-${String(monthIndex+1).padStart(2,'0')}-${dd}`;
 return {date,team1:teams[0],team2:teams[1]};
}

/** True if a parsed Kalshi ticker's date+teams match a live ESPN game
 * (team codes compared case-insensitively, in either order — Kalshi's
 * ticker order isn't guaranteed to be away-then-home). */
export function kalshiTickerMatchesGame(parsed:ParsedKalshiTicker,game:EspnGame):boolean{
 if(parsed.date!==espnGameLocalDate(game))return false;
 const teams=new Set([parsed.team1.toUpperCase(),parsed.team2.toUpperCase()]);
 return teams.has(game.awayAbbr.toUpperCase())&&teams.has(game.homeAbbr.toUpperCase());
}

// --- Polymarket: build the real slug, confirmed-live alias table -------

// Keyed by uppercased ESPN abbreviation. Only the four teams actually
// confirmed to differ are listed; every other code is used as-is.
const ESPN_TO_POLYMARKET_ABBR:Record<string,string>={
 LA:'lak',
 MTL:'mon',
 VGK:'veg',
 WSH:'was'
};

function polymarketAbbr(espnAbbr:string):string{
 return ESPN_TO_POLYMARKET_ABBR[espnAbbr.toUpperCase()]??espnAbbr.toLowerCase();
}

/** Converts a UTC instant to its US-Eastern calendar date (YYYY-MM-DD).
 * Polymarket's single-game slugs use the local date the game is actually
 * played on, which for an evening ET game is one day behind the naive UTC
 * date — the root cause of every slug guess failing before this was
 * accounted for (confirmed live 2026-12-22/23). */
export function usEasternDate(utcIso:string):string{
 // en-CA gives YYYY-MM-DD directly with no reformatting needed.
 return new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'})
  .format(new Date(utcIso));
}

function espnGameLocalDate(game:EspnGame):string{
 return usEasternDate(game.startTimeUtc);
}

/** Builds the Polymarket single-game event slug for a live ESPN game,
 * using the confirmed alias table and US-Eastern date. */
export function toPolymarketSlug(game:EspnGame):string{
 const away=polymarketAbbr(game.awayAbbr);
 const home=polymarketAbbr(game.homeAbbr);
 return `${game.league}-${away}-${home}-${espnGameLocalDate(game)}`;
}

export type PolymarketSlugLookup={
 game:EspnGame;
 slug:string;
};

/** Builds the one expected-correct Polymarket slug for every live/upcoming
 * ESPN game given. Callers query `gamma-api.polymarket.com/events?slug=X`
 * themselves (polymarketEventMarkets.ts already does this, in bulk, with
 * bounded concurrency) and should treat an empty result as "event not
 * created yet on Polymarket", not a permanent failure. */
export function buildPolymarketSlugLookups(games:EspnGame[]):PolymarketSlugLookup[]{
 return games.map(game=>({game,slug:toPolymarketSlug(game)}));
}

// --- Restricting prop-volatility detection to live games ----------------
//
// propVolatility.ts's detectVolatilitySpikes() takes an optional
// `liveGameFilter(entry) => boolean`. This builds that filter from a set of
// currently-live ESPN games, for Kalshi entries only: an entry's
// `eventId` (Kalshi's event_ticker — see propVolatility.ts's
// PriceHistoryEntry) is exactly the string parseKalshiTicker already
// parses, so this is a direct reuse of the matching logic above, not new
// matching logic.
//
// Deliberately Kalshi-only for now. Polymarket player-prop quotes fetched
// via the general /markets or /events feed carry a numeric or
// slug-shaped `eventId` depending on which code path produced them (see
// polymarket.ts's and polymarketEventMarkets.ts's header comments) — there
// is no single reliable way yet to turn that back into the
// `{league}-{awayAbbr}-{homeAbbr}-{date}` slug this module builds, so
// restricting Polymarket entries the same way would risk silently
// dropping a real signal rather than keeping a mundane one. That's a
// separate, scoped gap (see BACKLOG.md item #8's "next steps"), not an
// oversight here.
type HasEventInfo={venue:string;eventId?:string};

/** True only when `entry` is a Kalshi entry whose event_ticker parses and
 * matches one of `liveGames` by date+teams. Any other case — a
 * non-Kalshi venue, a missing or unparseable eventId, or a parseable
 * ticker that matches no live game — returns `false`, meaning "not
 * confirmed live right now", which is the correct answer for a Kalshi
 * entry whose game hasn't started or has already ended, but is also what
 * this function returns for "can't tell" cases. Callers that want to keep
 * running unrestricted on "can't tell" (propVolatility.ts's filter is
 * meant to suppress only entries it's confident are pre/post-game, not
 * ones it simply can't classify) should check venue/eventId themselves
 * before calling this — see `buildKalshiLiveGameFilter` below, which does
 * exactly that. */
export function kalshiEntryIsLiveNow(entry:HasEventInfo,liveGames:EspnGame[]):boolean{
 if(entry.venue!=='Kalshi'||!entry.eventId)return false;
 const parsed=parseKalshiTicker(entry.eventId);
 if(!parsed)return false;
 return liveGames.some(game=>kalshiTickerMatchesGame(parsed,game));
}

/** Builds a `liveGameFilter` for propVolatility.ts's detectVolatilitySpikes:
 * suppresses a Kalshi entry whose event_ticker parses but names a game
 * that isn't live right now (per `liveGames`, which the caller should have
 * already filtered down to `state==='in'`), while passing through
 * everything this can't confidently classify — a non-Kalshi entry, or a
 * Kalshi entry whose eventId is missing or doesn't match the known ticker
 * shape — unrestricted, exactly as detectVolatilitySpikes behaved before
 * this existed. */
export function buildKalshiLiveGameFilter(liveGames:EspnGame[]):(entry:HasEventInfo)=>boolean{
 return entry=>{
  if(entry.venue!=='Kalshi')return true;
  if(!entry.eventId)return true;
  const parsed=parseKalshiTicker(entry.eventId);
  if(!parsed)return true;
  return liveGames.some(game=>kalshiTickerMatchesGame(parsed,game));
 };
}
