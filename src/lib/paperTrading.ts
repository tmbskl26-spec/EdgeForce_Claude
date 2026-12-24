// Paper-trading engine: simulates placing a flat-stake bet (no real money,
// no venue credentials, nothing executable) whenever propVolatility.ts
// flags a player-prop contract's price swinging hard, so the "does this
// pattern actually make money" question the user raised can be answered
// from real, accumulating data instead of a one-off anecdote.
//
// Scope, deliberately narrow for v1 (per explicit user direction,
// 2026-12-23): flat stake per bet, player props only, simulated fills only.
// This module never places a real order and never needs API keys/trading
// credentials — see README.md's "Paper trading" section for what would be
// needed to go from this to live execution, which is a separate, much
// bigger decision the user has not yet made.
//
// What "settlement" means here, honestly: this sandbox cannot query either
// venue's resolution/settlement API, so a position is closed as won/lost
// only when its own live price converges to near-certainty (>= 1-epsilon
// or <= epsilon) before the contract disappears from the feed. If a
// contract simply vanishes from the feed without that convergence (closed
// early, delisted, this scanner's own feed missed a page), the position is
// closed as 'unknown' with its last observed price kept — never guessed
// into a win or a loss.

import type {ContractQuote} from './types';
import type {VolatilitySignal} from './propVolatility.ts';

export type PaperPosition={
 id:string;
 venue:string;
 title:string;
 /** Always 'YES': v1 only ever bets the direction the swing already moved
  * toward, buying YES at the current ask — see openPositionsFromSignals. */
 side:'YES';
 openedAt:string;
 entryPrice:number;
 stake:number;
 /** How many $1-payout contracts `stake` dollars bought at entryPrice. */
 contracts:number;
 /** The volatility swing that triggered this bet, kept for later review. */
 triggerSwing:number;
 triggerDirection:'up'|'down';
 status:'open'|'closed_won'|'closed_lost'|'closed_unknown';
 lastPrice:number;
 lastObservedAt:string;
 closedAt?:string;
 /** stake * (lastPrice/entryPrice - 1); realized once status is no longer 'open'. */
 pnl:number;
};

export type PaperLedger={
 positions:PaperPosition[];
};

export const DEFAULT_STAKE=100;
export const SETTLE_EPSILON=0.02;

function markToMarketPrice(contracts:number,entryPrice:number,stake:number,currentPrice:number):number{
 return contracts*currentPrice-stake;
}

/** Opens one new flat-stake paper position per volatility signal, skipping
 * any contract id that already has an open or previously-closed position
 * (a contract is only ever paper-traded once — re-triggering on the same
 * ongoing swing would just be the same bet counted twice). Enters at the
 * CURRENT ask (buying YES, following the direction the price already
 * moved, since the user's own report was a bet that would have profited
 * by holding through the bounce, not by fading it) when that quote is
 * still present and has an ask to buy at. */
export function openPositionsFromSignals(
 signals:VolatilitySignal[],
 quotesById:Map<string,ContractQuote>,
 ledger:PaperLedger,
 now:string,
 stake=DEFAULT_STAKE
):PaperPosition[] {
 const alreadyTraded=new Set(ledger.positions.map(p=>p.id));
 const opened:PaperPosition[]=[];
 for(const signal of signals){
  if(alreadyTraded.has(signal.id))continue;
  const quote=quotesById.get(signal.id);
  const entryPrice=quote?.yesAsk;
  if(entryPrice===undefined||entryPrice<=0||entryPrice>=1)continue;
  const contracts=stake/entryPrice;
  opened.push({
   id:signal.id,
   venue:signal.venue,
   title:signal.title,
   side:'YES',
   openedAt:now,
   entryPrice,
   stake,
   contracts,
   triggerSwing:signal.swing,
   triggerDirection:signal.direction,
   status:'open',
   lastPrice:entryPrice,
   lastObservedAt:now,
   pnl:0
  });
  alreadyTraded.add(signal.id);
 }
 return opened;
}

/** Updates every open position's mark-to-market value against this run's
 * quotes, and closes any whose contract has settled (price converged to
 * near 0 or 1) or disappeared from the feed entirely. Returns a new
 * ledger; never mutates the one passed in. */
export function markToMarket(
 ledger:PaperLedger,
 quotesById:Map<string,ContractQuote>,
 now:string,
 settleEpsilon=SETTLE_EPSILON
):PaperLedger{
 const positions=ledger.positions.map(position=>{
  if(position.status!=='open')return position;
  const quote=quotesById.get(position.id);
  if(!quote||quote.yesAsk===undefined&&quote.yesBid===undefined){
   // No longer in the feed at all: close at the last price we actually
   // observed, without inventing a settlement outcome.
   return {
    ...position,
    status:'closed_unknown' as const,
    closedAt:now,
    pnl:markToMarketPrice(position.contracts,position.entryPrice,position.stake,position.lastPrice)
   };
  }
  const currentPrice=quote.yesBid??quote.yesAsk as number;
  const updated={...position,lastPrice:currentPrice,lastObservedAt:now,pnl:markToMarketPrice(position.contracts,position.entryPrice,position.stake,currentPrice)};
  if(currentPrice>=1-settleEpsilon){
   return {...updated,status:'closed_won' as const,closedAt:now,lastPrice:1,pnl:markToMarketPrice(position.contracts,position.entryPrice,position.stake,1)};
  }
  if(currentPrice<=settleEpsilon){
   return {...updated,status:'closed_lost' as const,closedAt:now,lastPrice:0,pnl:markToMarketPrice(position.contracts,position.entryPrice,position.stake,0)};
  }
  return updated;
 });
 return {positions};
}

export type LedgerSummary={
 open:number;
 closedWon:number;
 closedLost:number;
 closedUnknown:number;
 realizedPnl:number;
 unrealizedPnl:number;
 totalStaked:number;
};

export function summarizeLedger(ledger:PaperLedger):LedgerSummary{
 const summary:LedgerSummary={open:0,closedWon:0,closedLost:0,closedUnknown:0,realizedPnl:0,unrealizedPnl:0,totalStaked:0};
 for(const position of ledger.positions){
  summary.totalStaked+=position.stake;
  if(position.status==='open'){
   summary.open++;
   summary.unrealizedPnl+=position.pnl;
  }else{
   summary.realizedPnl+=position.pnl;
   if(position.status==='closed_won')summary.closedWon++;
   else if(position.status==='closed_lost')summary.closedLost++;
   else summary.closedUnknown++;
  }
 }
 return summary;
}
