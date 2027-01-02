export interface Candle { close:number; high:number; low:number; }
export function ema(values:number[], period:number) { if(values.length<period) return null; const k=2/(period+1); let e=values.slice(0,period).reduce((a,b)=>a+b,0)/period; for(const v of values.slice(period)) e=v*k+e*(1-k); return e; }
export function atr(candles:Candle[], period=14) { if(candles.length<period+1) return null; const trs:number[]=[]; for(let i=1;i<candles.length;i++){const c=candles[i],p=candles[i-1];trs.push(Math.max(c.high-c.low,Math.abs(c.high-p.close),Math.abs(c.low-p.close)));} const last=trs.slice(-period); return last.reduce((a,b)=>a+b,0)/period; }
export function detectRegime(candles:Candle[]) {
  if(candles.length<55) return { regime:'UNKNOWN' as const, tradeable:false, reason:'Not enough candles to judge regime. Stay out.' };
  const closes=candles.map(c=>c.close); const fast=ema(closes,20)!; const slow=ema(closes,50)!; const a=atr(candles)!; const price=closes[closes.length-1];
  const volPct=price>0?a/price*100:0; const trendPct=Math.abs(fast-slow)/price*100;
  if(volPct>1.5) return { regime:'VOLATILE' as const, tradeable:false, fast, slow, atr:a, volPct, reason:'Volatility extreme. Expert move is stay out or cut size hard.' };
  if(trendPct<0.05) return { regime:'RANGING' as const, tradeable:true, fast, slow, atr:a, volPct, reason:'Ranging market. Mean reversion only, no trend chasing.' };
  return { regime: fast>slow?'TREND UP' as const:'TREND DOWN' as const, tradeable:true, fast, slow, atr:a, volPct, reason: fast>slow?'Uptrend regime. Prefer buys on pullbacks.':'Downtrend regime. Prefer sells on rallies.' };
}
