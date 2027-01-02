export interface WatchItem { symbol:string; bias:'BULLISH'|'BEARISH'|'NEUTRAL'; score:number; price:number|null; changePct:number|null; newsBlocked?:boolean; stale?:boolean; }
export function rankWatchlist(items:WatchItem[]) {
  return items.map(i=>{
    const reasons:string[]=[]; let rank=i.score;
    if (i.stale){rank-=50;reasons.push('Stale data.');}
    if (i.newsBlocked){rank-=40;reasons.push('News blackout.');}
    if (i.price===null){rank-=30;reasons.push('No live price.');}
    if (i.bias==='NEUTRAL'){rank-=10;reasons.push('No clear bias.');}
    const actionable = !i.stale && !i.newsBlocked && i.price!==null && i.bias!=='NEUTRAL' && i.score>=65;
    return {...i, rank, actionable, verdict: actionable ? (i.bias==='BULLISH'?'WATCH BUY':'WATCH SELL') : 'WAIT', reasons};
  }).sort((a,b)=>b.rank-a.rank);
}
export function watchlistSummary(items:WatchItem[]) { const r=rankWatchlist(items); return { total:r.length, actionable:r.filter(x=>x.actionable).length, top:r[0]??null, ranked:r }; }
