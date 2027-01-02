export interface FilterEvent { time: string; currency: string; impact: string; title: string; }
export function symbolCurrencies(symbol: string): string[] {
  const clean = symbol.toUpperCase().replace('_OTC','');
  if (clean.includes('/')) return clean.split('/');
  if (clean.startsWith('XAU')) return ['XAU','USD'];
  if (clean.startsWith('XAG')) return ['XAG','USD'];
  return [];
}
export function newsBlackout(symbol: string, events: FilterEvent[], nowMs: number, windowMinutes = 30): { blocked:boolean; event:FilterEvent|null; reason:string } {
  const currencies = new Set(symbolCurrencies(symbol));
  const event = events.find(e => e.impact.toUpperCase()==='HIGH' && currencies.has(e.currency.toUpperCase()) && Math.abs(Date.parse(e.time)-nowMs) <= windowMinutes*60000) ?? null;
  return event
    ? { blocked:true, event, reason:`High impact ${event.currency} news within ${windowMinutes} minutes: ${event.title}.` }
    : { blocked:false, event:null, reason:'No high impact news in blackout window.' };
}
export function sessionFilter(nowMs: number): { session:string; liquid:boolean; reason:string } {
  const hour = new Date(nowMs).getUTCHours();
  const day = new Date(nowMs).getUTCDay();
  if (day===0 || day===6) return { session:'WEEKEND', liquid:false, reason:'Weekend. FX liquidity is closed or thin.' };
  if (hour>=7 && hour<17) return { session:'LONDON_NEW_YORK', liquid:true, reason:'London and New York liquidity window.' };
  if (hour>=0 && hour<7) return { session:'ASIAN', liquid:true, reason:'Asian session. Require stronger trend confirmation.' };
  return { session:'LATE_NEW_YORK', liquid:false, reason:'Late New York rollover window. Spreads can widen.' };
}
export function multiTimeframeAgreement(biases: string[], direction: 'BUY'|'SELL'): { aligned:boolean; alignedCount:number; total:number; reason:string } {
  const wanted = direction==='BUY' ? 'BULLISH' : 'BEARISH';
  const opposite = direction==='BUY' ? 'BEARISH' : 'BULLISH';
  const alignedCount = biases.filter(b=>b===wanted).length;
  const aligned = biases.length>=3 && alignedCount>=3 && !biases.includes(opposite) && !biases.includes('UNAVAILABLE');
  return { aligned, alignedCount, total:biases.length, reason: aligned ? `${alignedCount} of ${biases.length} timeframes align ${wanted}.` : 'Higher timeframes do not fully agree. Wait.' };
}
export function spreadFilter(spreadPips: number | null, atrPips: number | null, maxSpreadPctOfAtr = 12): { ok:boolean; reason:string } {
  if (spreadPips===null || atrPips===null || atrPips<=0) return { ok:false, reason:'Spread or ATR missing. Cannot verify trading cost.' };
  const pct = spreadPips/atrPips*100;
  return pct<=maxSpreadPctOfAtr
    ? { ok:true, reason:`Spread is ${pct.toFixed(1)} percent of ATR.` }
    : { ok:false, reason:`Spread is ${pct.toFixed(1)} percent of ATR, above ${maxSpreadPctOfAtr} percent cap.` };
}
