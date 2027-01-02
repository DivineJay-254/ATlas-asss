import { resolveSignalOutcome, type BacktestCandle, type PlannedSignal, type ResolvedSignal } from './backtest.ts';

export interface AutoJournalEntry {
  id: string; symbol: string; direction: 'BUY' | 'SELL';
  plannedEntry: number; plannedStop: number; plannedTarget: number;
  score: number; outcome: 'OPEN' | 'WIN' | 'LOSS' | 'EXPIRED';
  resultR: number | null; createdAtIso: string; resolvedAtIso: string | null;
  source: 'AUTO'; note: string;
}
export function toJournalEntry(row: ResolvedSignal): AutoJournalEntry {
  return {
    id: row.id, symbol: row.symbol, direction: row.direction,
    plannedEntry: row.entry, plannedStop: row.stop, plannedTarget: row.target,
    score: row.score, outcome: row.outcome, resultR: row.resultR,
    createdAtIso: new Date(row.createdAtMs).toISOString(),
    resolvedAtIso: row.resolvedAtMs ? new Date(row.resolvedAtMs).toISOString() : null,
    source: 'AUTO',
    note: row.ambiguousBar ? 'Target and stop hit in same bar. Counted as loss.' : 'Auto resolved from closed candles.',
  };
}
export function autoResolveJournal(signals: PlannedSignal[], candlesBySymbol: Record<string, BacktestCandle[]>) {
  return signals.map(s => toJournalEntry(resolveSignalOutcome(s, candlesBySymbol[s.symbol] ?? [])));
}
export function mergeJournal(existing: AutoJournalEntry[], incoming: AutoJournalEntry[]) {
  const byId = new Map(existing.map(e => [e.id, e]));
  for (const entry of incoming) {
    const old = byId.get(entry.id);
    // Never downgrade a resolved entry back to open.
    if (old && old.outcome !== 'OPEN' && entry.outcome === 'OPEN') continue;
    byId.set(entry.id, entry);
  }
  return [...byId.values()].sort((a, b) => Date.parse(b.createdAtIso) - Date.parse(a.createdAtIso));
}
