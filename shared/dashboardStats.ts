export interface BoardSignal { symbol: string; category?: string; verdict: string; newsBlocked?: boolean; score?: number | null; updatedAtIso?: string; }
export interface OutcomeRow { symbol: string; outcome: string; resultR: number | null; score?: number | null; }
const round = (n: number) => Math.round(n * 100) / 100;
export function boardStats(signals: BoardSignal[], nowMs = Date.now()) {
  const count = (v: string) => signals.filter(s => s.verdict === v).length;
  const scores = signals.map(s => s.score).filter((s): s is number => typeof s === 'number');
  const stale = signals.filter(s => !s.updatedAtIso || nowMs - Date.parse(s.updatedAtIso) > 35 * 60000).length;
  const byCategory: Record<string, number> = {};
  for (const s of signals) byCategory[s.category ?? 'Other'] = (byCategory[s.category ?? 'Other'] ?? 0) + 1;
  return {
    total: signals.length, buy: count('BUY'), sell: count('SELL'), hold: count('HOLD'),
    noTrade: count('NO TRADE'), pending: count('PENDING'),
    newsBlocked: signals.filter(s => s.newsBlocked).length, stale,
    actionable: count('BUY') + count('SELL'),
    averageScore: scores.length ? round(scores.reduce((a, b) => a + b, 0) / scores.length) : null,
    byCategory,
    healthLabel: signals.length === 0 ? 'NO DATA' : stale > signals.length / 2 ? 'STALE' : 'LIVE',
  };
}
export function performanceStats(rows: OutcomeRow[]) {
  const resolved = rows.filter(r => typeof r.resultR === 'number');
  const wins = resolved.filter(r => (r.resultR ?? 0) > 0);
  const losses = resolved.filter(r => (r.resultR ?? 0) < 0);
  const netR = resolved.reduce((s, r) => s + (r.resultR ?? 0), 0);
  let peak = 0; let equity = 0; let maxDrawdownR = 0;
  for (const r of resolved) { equity += r.resultR ?? 0; peak = Math.max(peak, equity); maxDrawdownR = Math.max(maxDrawdownR, peak - equity); }
  const grossWin = wins.reduce((s, r) => s + (r.resultR ?? 0), 0);
  const grossLoss = Math.abs(losses.reduce((s, r) => s + (r.resultR ?? 0), 0));
  const expectancyR = resolved.length ? netR / resolved.length : null;
  return {
    trades: resolved.length, wins: wins.length, losses: losses.length,
    winRatePct: resolved.length ? round(wins.length / resolved.length * 100) : null,
    netR: round(netR), expectancyR: expectancyR === null ? null : round(expectancyR),
    profitFactor: grossLoss > 0 ? round(grossWin / grossLoss) : null,
    maxDrawdownR: round(maxDrawdownR),
    trustLabel: resolved.length < 30 || (expectancyR ?? 0) <= 0 ? 'EXPERIMENTAL' : 'MEASURED EDGE',
    note: resolved.length < 30 ? 'Under 30 resolved trades. Do not trust this edge yet.' : 'Measured from resolved signals only.',
  };
}
export function statsBySymbol(rows: OutcomeRow[]) {
  const symbols = [...new Set(rows.map(r => r.symbol))];
  return symbols.map(symbol => ({ symbol, ...performanceStats(rows.filter(r => r.symbol === symbol)) }))
    .sort((a, b) => b.netR - a.netR);
}
