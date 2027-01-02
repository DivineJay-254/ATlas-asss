export interface PaperTrade { id:string; symbol:string; direction:'BUY'|'SELL'; entry:number; stop:number; target:number; riskPct:number; openedMs:number; expiresMs:number; status:'OPEN'|'WIN'|'LOSS'|'EXPIRED'; exit?:number; resultR?:number; }
export function openPaperTrade(input: Omit<PaperTrade,'status'>, open: PaperTrade[], dailyLossPct=0, maxOpen=3, maxDailyLossPct=2) {
  const reasons:string[]=[];
  if (!(input.entry>0&&input.stop>0&&input.target>0)) reasons.push('Prices must be positive.');
  const risk = input.direction==='BUY' ? input.entry-input.stop : input.stop-input.entry;
  const reward = input.direction==='BUY' ? input.target-input.entry : input.entry-input.target;
  if (risk<=0) reasons.push('Stop is on the wrong side of entry.');
  if (reward<=0) reasons.push('Target is on the wrong side of entry.');
  if (risk>0 && reward/risk < 1.5) reasons.push('Reward to risk below 1.5. Stay out.');
  if (input.riskPct<=0||input.riskPct>1) reasons.push('Paper risk per trade must be above 0 and at most 1 percent.');
  if (open.filter(t=>t.status==='OPEN').length>=maxOpen) reasons.push('Maximum open paper trades reached.');
  if (open.some(t=>t.status==='OPEN'&&t.symbol===input.symbol)) reasons.push('Paper trade already open on this symbol.');
  if (dailyLossPct>=maxDailyLossPct) reasons.push('Daily loss limit reached. No new paper trades today.');
  if (input.expiresMs<=input.openedMs) reasons.push('Expiry must be after open time.');
  return reasons.length ? { ok:false as const, reasons } : { ok:true as const, trade:{...input,status:'OPEN' as const}, rewardRisk: reward/risk };
}
export function markPaperTrade(trade:PaperTrade, candle:{high:number;low:number;close:number;timeMs:number}):PaperTrade {
  if (trade.status!=='OPEN') return trade;
  const risk=Math.abs(trade.entry-trade.stop);
  const hitStop = trade.direction==='BUY' ? candle.low<=trade.stop : candle.high>=trade.stop;
  const hitTarget = trade.direction==='BUY' ? candle.high>=trade.target : candle.low<=trade.target;
  // Same candle both: count loss, conservative.
  if (hitStop) return {...trade,status:'LOSS',exit:trade.stop,resultR:-1};
  if (hitTarget) return {...trade,status:'WIN',exit:trade.target,resultR:Math.abs(trade.target-trade.entry)/risk};
  if (candle.timeMs>=trade.expiresMs) { const move=trade.direction==='BUY'?candle.close-trade.entry:trade.entry-candle.close; return {...trade,status:'EXPIRED',exit:candle.close,resultR:move/risk}; }
  return trade;
}
export function paperStats(trades:PaperTrade[]) {
  const done=trades.filter(t=>t.status!=='OPEN');
  const wins=done.filter(t=>t.status==='WIN').length;
  const netR=done.reduce((s,t)=>s+(t.resultR??0),0);
  return { open:trades.length-done.length, resolved:done.length, wins, winRate:done.length?wins/done.length:0, netR, expectancy:done.length?netR/done.length:0, trust: done.length>=30 && netR>0 ? 'PROVEN' as const : 'EXPERIMENTAL' as const };
}
