export interface ConfluenceInput { direction:'BUY'|'SELL'; trendAligned:boolean; mtfAligned:boolean; regimeTradeable:boolean; regimeAligned:boolean; sentimentLabel:string; newsBlocked:boolean; sessionLiquid:boolean; spreadOk:boolean; freshData:boolean; score:number; }
export function confluenceScore(i:ConfluenceInput) {
  const parts:{id:string;points:number;max:number;reason:string}[]=[];
  const add=(id:string,ok:boolean,max:number,reason:string)=>parts.push({id,points:ok?max:0,max,reason});
  add('fresh-data',i.freshData,15,i.freshData?'Data fresh.':'Stale data blocks trade.');
  add('trend',i.trendAligned,15,i.trendAligned?'Trend aligned.':'Against trend.');
  add('multi-timeframe',i.mtfAligned,15,i.mtfAligned?'Timeframes agree.':'Timeframes disagree.');
  add('regime',i.regimeTradeable&&i.regimeAligned,15,i.regimeTradeable?(i.regimeAligned?'Regime supports direction.':'Regime against direction.'):'Regime not tradeable.');
  const sentOk = i.direction==='BUY' ? i.sentimentLabel!=='BEARISH' : i.sentimentLabel!=='BULLISH';
  add('sentiment',sentOk&&i.sentimentLabel!=='NO NEWS',10,i.sentimentLabel==='NO NEWS'?'No fresh news sentiment.':sentOk?'News sentiment does not conflict.':'News sentiment conflicts.');
  add('news-clear',!i.newsBlocked,10,i.newsBlocked?'High impact news blackout.':'No news blackout.');
  add('session',i.sessionLiquid,10,i.sessionLiquid?'Liquid session.':'Low liquidity session.');
  add('spread',i.spreadOk,10,i.spreadOk?'Spread acceptable.':'Spread too wide.');
  const base=parts.reduce((s,p)=>s+p.points,0);
  const total=Math.round(base*0.8 + Math.max(0,Math.min(100,i.score))*0.2);
  const hardBlock = !i.freshData||i.newsBlocked||!i.regimeTradeable;
  const verdict = hardBlock||total<65 ? 'NO TRADE' : total>=80 ? i.direction : 'WATCH';
  return { total, verdict, parts, blockers:parts.filter(p=>p.points===0).map(p=>p.reason), reason: verdict==='NO TRADE'?'Confluence too weak or hard blocker present. Stay out.':verdict==='WATCH'?'Setup forming. Wait for stronger confluence.':'Strong confluence. Still paper trade first and risk small.' };
}
