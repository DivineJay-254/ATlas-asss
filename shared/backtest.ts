export interface BacktestCandle { time: number; closeTime: number; open: number; high: number; low: number; close: number; closed: boolean; }
export interface PlannedSignal { id: string; symbol: string; direction: 'BUY' | 'SELL'; entry: number; stop: number; target: number; score: number; createdAtMs: number; expiresAtMs: number; costR?: number; }
export interface ResolvedSignal extends PlannedSignal { outcome: 'WIN' | 'LOSS' | 'EXPIRED' | 'OPEN'; resultR: number | null; resolvedAtMs: number | null; ambiguousBar: boolean; }
export function resolveSignalOutcome(signal: PlannedSignal, candles: BacktestCandle[]): ResolvedSignal {
  const risk = Math.abs(signal.entry - signal.stop);
  const reward = Math.abs(signal.target - signal.entry);
  if (!(risk > 0) || !(reward > 0)) return { ...signal, outcome: 'EXPIRED', resultR: null, resolvedAtMs: null, ambiguousBar: false };
  const costR = Math.max(0, signal.costR ?? 0);
  const ordered = candles.filter(c => c.closed && c.closeTime > signal.createdAtMs).sort((a,b)=>a.time-b.time);
  for (const c of ordered) {
    if (c.time > signal.expiresAtMs) break;
    const hitTarget = signal.direction === 'BUY' ? c.high >= signal.target : c.low <= signal.target;
    const hitStop = signal.direction === 'BUY' ? c.low <= signal.stop : c.high >= signal.stop;
    if (hitTarget && hitStop) return { ...signal, outcome: 'LOSS', resultR: -1 - costR, resolvedAtMs: c.closeTime, ambiguousBar: true };
    if (hitTarget) return { ...signal, outcome: 'WIN', resultR: reward / risk - costR, resolvedAtMs: c.closeTime, ambiguousBar: false };
    if (hitStop) return { ...signal, outcome: 'LOSS', resultR: -1 - costR, resolvedAtMs: c.closeTime, ambiguousBar: false };
  }
  const expired = ordered.some(c => c.time > signal.expiresAtMs) || (ordered.at(-1)?.closeTime ?? 0) >= signal.expiresAtMs;
  return { ...signal, outcome: expired ? 'EXPIRED' : 'OPEN', resultR: expired ? -costR : null, resolvedAtMs: expired ? signal.expiresAtMs : null, ambiguousBar: false };
}
export interface BacktestSummary { trades: number; wins: number; losses: number; expired: number; winRatePct: number | null; expectancyR: number | null; netR: number; profitFactor: number | null; maxDrawdownR: number; }
export function summarizeBacktest(rows: ResolvedSignal[]): BacktestSummary {
  const done = rows.filter(r => r.resultR !== null).sort((a,b)=>(a.resolvedAtMs??0)-(b.resolvedAtMs??0));
  const wins = done.filter(r=>r.outcome==='WIN').length;
  const losses = done.filter(r=>r.outcome==='LOSS').length;
  const grossWin = done.reduce((s,r)=>s+Math.max(0,r.resultR??0),0);
  const grossLoss = Math.abs(done.reduce((s,r)=>s+Math.min(0,r.resultR??0),0));
  let equity=0, peak=0, maxDd=0;
  for (const r of done) { equity += r.resultR ?? 0; peak=Math.max(peak,equity); maxDd=Math.max(maxDd,peak-equity); }
  return { trades: done.length, wins, losses, expired: done.filter(r=>r.outcome==='EXPIRED').length,
    winRatePct: wins+losses ? Math.round(wins/(wins+losses)*1000)/10 : null,
    expectancyR: done.length ? Math.round(equity/done.length*1000)/1000 : null,
    netR: Math.round(equity*1000)/1000,
    profitFactor: grossLoss>0 ? Math.round(grossWin/grossLoss*1000)/1000 : null,
    maxDrawdownR: Math.round(maxDd*1000)/1000 };
}
export function scoreBandStats(rows: ResolvedSignal[]): Array<{band:string; summary:BacktestSummary; experimental:boolean}> {
  const bands: Array<[string,number,number]> = [['0-5',0,6],['6-7',6,8],['8+',8,Infinity]];
  return bands.map(([band,lo,hi])=>{ const s=summarizeBacktest(rows.filter(r=>r.score>=lo&&r.score<hi));
    return { band, summary:s, experimental: s.trades<30 || (s.expectancyR??0)<=0 }; });
}
export function walkForwardSplit<T extends {createdAtMs:number}>(rows:T[], trainRatio=0.7): {train:T[]; test:T[]} {
  const ordered=[...rows].sort((a,b)=>a.createdAtMs-b.createdAtMs);
  const cut=Math.max(0,Math.min(ordered.length,Math.floor(ordered.length*trainRatio)));
  return { train: ordered.slice(0,cut), test: ordered.slice(cut) };
}
