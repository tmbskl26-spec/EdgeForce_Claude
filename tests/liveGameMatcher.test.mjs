import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import ts from 'typescript';

const transpile=src=>ts.transpileModule(src,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText;
const toDataUrl=js=>'data:text/javascript;base64,'+Buffer.from(js).toString('base64');
const read=p=>readFileSync(new URL(p,import.meta.url),'utf8');

const source=read('../src/lib/providers/liveGameMatcher.ts');
const {
 normalizeEspnScoreboard,
 fetchEspnScoreboard,
 parseKalshiTicker,
 kalshiTickerMatchesGame,
 usEasternDate,
 toPolymarketSlug,
 buildPolymarketSlugLookups,
 kalshiEntryIsLiveNow,
 buildKalshiLiveGameFilter
}=await import(toDataUrl(transpile(source)));

// --- ESPN scoreboard normalization ---------------------------------------

test('normalizeEspnScoreboard extracts away/home/state/detail from a real-shaped scoreboard response',()=>{
 const payload={
  events:[{
   date:'2026-12-23T00:00Z', // 7pm ET on 2026-12-22
   status:{type:{state:'in',detail:'11:33 - 3rd Period',shortDetail:'3rd - 11:33'}},
   competitions:[{competitors:[
    {homeAway:'home',team:{abbreviation:'NYI'}},
    {homeAway:'away',team:{abbreviation:'BOS'}}
   ]}]
  }]
 };
 const games=normalizeEspnScoreboard('nhl',payload);
 assert.equal(games.length,1);
 assert.deepEqual(games[0],{
  league:'nhl',awayAbbr:'BOS',homeAbbr:'NYI',state:'in',
  detail:'11:33 - 3rd Period',startTimeUtc:'2026-12-23T00:00Z'
 });
});

test('normalizeEspnScoreboard skips events missing a team abbreviation or start time rather than throwing',()=>{
 const payload={events:[
  {date:'2026-12-22T00:00Z',competitions:[{competitors:[{homeAway:'home',team:{}},{homeAway:'away',team:{abbreviation:'BOS'}}]}]},
  {competitions:[{competitors:[{homeAway:'home',team:{abbreviation:'NYI'}},{homeAway:'away',team:{abbreviation:'BOS'}}]}]},
  {}
 ]};
 assert.deepEqual(normalizeEspnScoreboard('nhl',payload),[]);
});

test('fetchEspnScoreboard rejects an unsupported league without making a network call',async()=>{
 const result=await fetchEspnScoreboard('mlb');
 assert.equal(result.ok,false);
 assert.match(result.error,/Unsupported league/);
});

test('fetchEspnScoreboard surfaces a non-OK HTTP response as a failure',async()=>{
 const originalFetch=globalThis.fetch;
 globalThis.fetch=async()=>({ok:false,status:503,json:async()=>({})});
 try{
  const result=await fetchEspnScoreboard('nba');
  assert.equal(result.ok,false);
  assert.match(result.error,/503/);
 }finally{
  globalThis.fetch=originalFetch;
 }
});

// --- Kalshi ticker parsing (no venue query needed) -----------------------

test('parseKalshiTicker extracts date and teams from a real event ticker shape',()=>{
 const parsed=parseKalshiTicker('KXNHLGOAL-26DEC22BOSNYI');
 assert.deepEqual(parsed,{date:'2026-12-22',team1:'BOS',team2:'NYI'});
});

test('parseKalshiTicker handles every confirmed-live NHL series prefix',()=>{
 for(const prefix of ['KXNHLAST','KXNHLGOAL','KXNHLPTS','KXNHLSPREAD','KXNHLTEAMTOTAL','KXNHLTOTAL','KXNHLFIRSTGOAL','KXNHLF10G','KXNHLGAME']){
  const parsed=parseKalshiTicker(`${prefix}-26DEC22BOSNYI`);
  assert.ok(parsed,`expected ${prefix} to parse`);
  assert.equal(parsed.date,'2026-12-22');
 }
});

test('parseKalshiTicker returns null for a ticker that does not match the known shape',()=>{
 assert.equal(parseKalshiTicker('SOMETHING-ELSE'),null);
 assert.equal(parseKalshiTicker('KXNHLGOAL-26XXX22BOSNYI'),null); // bad month
});

test('kalshiTickerMatchesGame matches on date and both teams regardless of ticker team order',()=>{
 const game={league:'nhl',awayAbbr:'BOS',homeAbbr:'NYI',state:'in',startTimeUtc:'2026-12-23T00:00Z'};
 assert.ok(kalshiTickerMatchesGame({date:'2026-12-22',team1:'BOS',team2:'NYI'},game));
 assert.ok(kalshiTickerMatchesGame({date:'2026-12-22',team1:'NYI',team2:'BOS'},game));
 assert.ok(!kalshiTickerMatchesGame({date:'2026-12-23',team1:'BOS',team2:'NYI'},game)); // wrong date
 assert.ok(!kalshiTickerMatchesGame({date:'2026-12-22',team1:'BOS',team2:'PIT'},game)); // wrong team
});

// --- Polymarket slug construction (US-Eastern date + confirmed aliases) --

test('usEasternDate converts a UTC evening-game timestamp to the correct US-local calendar date',()=>{
 assert.equal(usEasternDate('2026-12-23T00:00Z'),'2026-12-22'); // 7pm ET on the 22nd
 assert.equal(usEasternDate('2026-12-22T17:00Z'),'2026-12-22'); // noon ET, same UTC day
});

test('toPolymarketSlug matches every real, live-confirmed slug for 2026-12-22 games',()=>{
 const cases=[
  [{league:'nhl',awayAbbr:'STL',homeAbbr:'TB',startTimeUtc:'2026-12-23T00:00Z'},'nhl-stl-tb-2026-12-22'],
  [{league:'nhl',awayAbbr:'BOS',homeAbbr:'NYI',startTimeUtc:'2026-12-23T00:00Z'},'nhl-bos-nyi-2026-12-22'],
  [{league:'nhl',awayAbbr:'NJ',homeAbbr:'NYR',startTimeUtc:'2026-12-23T00:00Z'},'nhl-nj-nyr-2026-12-22'],
  [{league:'nhl',awayAbbr:'BUF',homeAbbr:'PIT',startTimeUtc:'2026-12-23T00:00Z'},'nhl-buf-pit-2026-12-22'],
  [{league:'nhl',awayAbbr:'TOR',homeAbbr:'DET',startTimeUtc:'2026-12-23T00:00Z'},'nhl-tor-det-2026-12-22'],
  [{league:'nhl',awayAbbr:'WPG',homeAbbr:'NSH',startTimeUtc:'2026-12-23T01:00Z'},'nhl-wpg-nsh-2026-12-22'],
  [{league:'nhl',awayAbbr:'LA',homeAbbr:'MIN',startTimeUtc:'2026-12-23T01:00Z'},'nhl-lak-min-2026-12-22'], // LA -> lak
  [{league:'nhl',awayAbbr:'SJ',homeAbbr:'SEA',startTimeUtc:'2026-12-23T02:40Z'},'nhl-sj-sea-2026-12-22'],
  [{league:'nba',awayAbbr:'DET',homeAbbr:'OKC',startTimeUtc:'2026-12-23T01:00Z'},'nba-det-okc-2026-12-22'],
  // not directly confirmed as a HIT live (that game's Polymarket event may
  // not exist yet), but the alias is confirmed from polymarket.us's own
  // listing-page hrefs, which show `nhl-cgy-dal-2026-12-22` verbatim
  [{league:'nhl',awayAbbr:'CGY',homeAbbr:'DAL',startTimeUtc:'2026-12-23T01:00Z'},'nhl-cgy-dal-2026-12-22'],
  // aliases confirmed only from the polymarket.us listing-page scrape
  [{league:'nhl',awayAbbr:'MTL',homeAbbr:'CBJ',startTimeUtc:'2026-12-23T00:00Z'},'nhl-mon-cbj-2026-12-22'], // MTL -> mon
  [{league:'nhl',awayAbbr:'VGK',homeAbbr:'ANA',startTimeUtc:'2026-12-23T01:00Z'},'nhl-veg-ana-2026-12-22'], // VGK -> veg
  [{league:'nba',awayAbbr:'TOR',homeAbbr:'WSH',startTimeUtc:'2026-12-23T00:00Z'},'nba-tor-was-2026-12-22'] // WSH -> was
 ];
 for(const [game,expected] of cases){
  assert.equal(toPolymarketSlug(game),expected,`league=${game.league} ${game.awayAbbr}@${game.homeAbbr}`);
 }
});

test('buildPolymarketSlugLookups pairs each game with its built slug',()=>{
 const games=[
  {league:'nhl',awayAbbr:'BOS',homeAbbr:'NYI',state:'in',startTimeUtc:'2026-12-23T00:00Z'},
  {league:'nba',awayAbbr:'TOR',homeAbbr:'WSH',state:'pre',startTimeUtc:'2026-12-23T00:00Z'}
 ];
 const lookups=buildPolymarketSlugLookups(games);
 assert.equal(lookups.length,2);
 assert.equal(lookups[0].slug,'nhl-bos-nyi-2026-12-22');
 assert.equal(lookups[1].slug,'nba-tor-was-2026-12-22');
 assert.equal(lookups[0].game,games[0]);
});

test('kalshiEntryIsLiveNow is true only for a Kalshi entry whose ticker matches a live game',()=>{
 const liveGame={league:'nhl',awayAbbr:'BOS',homeAbbr:'NYI',state:'in',startTimeUtc:'2026-12-23T00:00Z'};
 assert.equal(
  kalshiEntryIsLiveNow({venue:'Kalshi',eventId:'KXNHLAST-26DEC22BOSNYI'},[liveGame]),
  true
 );
 // same ticker, but the game ESPN has right now isn't live (e.g. already final)
 assert.equal(
  kalshiEntryIsLiveNow({venue:'Kalshi',eventId:'KXNHLAST-26DEC22BOSNYI'},[]),
  false
 );
 // a different game is live, this ticker's game isn't among them
 assert.equal(
  kalshiEntryIsLiveNow({venue:'Kalshi',eventId:'KXNHLAST-26DEC22TORDET'},[liveGame]),
  false
 );
 // not Kalshi at all
 assert.equal(
  kalshiEntryIsLiveNow({venue:'Polymarket',eventId:'KXNHLAST-26DEC22BOSNYI'},[liveGame]),
  false
 );
 // no eventId
 assert.equal(kalshiEntryIsLiveNow({venue:'Kalshi'},[liveGame]),false);
 // eventId doesn't parse as a known ticker shape
 assert.equal(kalshiEntryIsLiveNow({venue:'Kalshi',eventId:'KXNFLCAREERPASSYDS-PMAHOMES'},[liveGame]),false);
});

test('buildKalshiLiveGameFilter suppresses only a Kalshi entry confidently known to be pre/post-game',()=>{
 const liveGame={league:'nhl',awayAbbr:'BOS',homeAbbr:'NYI',state:'in',startTimeUtc:'2026-12-23T00:00Z'};
 const filter=buildKalshiLiveGameFilter([liveGame]);

 // Kalshi, game is live right now -> kept
 assert.equal(filter({venue:'Kalshi',eventId:'KXNHLAST-26DEC22BOSNYI'}),true);
 // Kalshi, ticker parses but names a game not in the live list -> suppressed
 assert.equal(filter({venue:'Kalshi',eventId:'KXNHLAST-26DEC22TORDET'}),false);
 // Kalshi, but no eventId at all -> can't classify, passed through unrestricted
 assert.equal(filter({venue:'Kalshi'}),true);
 // Kalshi, eventId doesn't match the known ticker shape -> can't classify, passed through
 assert.equal(filter({venue:'Kalshi',eventId:'KXNFLCAREERPASSYDS-PMAHOMES'}),true);
 // Polymarket entirely unrestricted (known, documented gap)
 assert.equal(filter({venue:'Polymarket',eventId:'232603'}),true);
});
