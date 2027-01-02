import { evaluateSignalGate } from '../shared/signalGate.ts';
import type { FilterEvent } from '../shared/signalFilters.ts';
import type { OpenExposure } from '../shared/portfolioRisk.ts';

// Adapter for server/signalScanner.ts and the pro engine.
// Call after analysis, before summary creation and before any notification.
// If allowed is false, set verdict to NO TRADE and use blockers as the reason.
export function guardScannerVerdict(input: {
  symbol: string;
  verdict: 'BUY' | 'SELL' | 'HOLD' | 'NO TRADE';
  verdictReason: string;
  nowMs: number;
  candles: Array<{ closeTime: number; closed: boolean; close: number }>;
  events?: FilterEvent[];
  biases?: string[];
  score?: number | null;
  open?: OpenExposure[];
  dailyLossPct?: number;
}) {
  const closed = input.candles.filter(c => c.closed);
  const last = closed.at(-1);
  const gate = evaluateSignalGate({
    symbol: input.symbol,
    direction: input.verdict,
    nowMs: input.nowMs,
    lastCloseMs: last?.closeTime ?? null,
    timeframeMinutes: 15,
    primaryPrice: last?.close ?? null,
    events: input.events ?? [],
    biases: input.biases ?? [],
    // Scanner has no second feed or broker spread yet, so do not fake those checks.
    requireSecondSource: false,
    requireSpread: false,
    requireMtf: (input.biases?.length ?? 0) >= 3,
    score: input.score ?? null,
    open: input.open ?? [],
    dailyLossPct: input.dailyLossPct ?? 0,
  });
  return {
    verdict: gate.allowed ? input.verdict : 'NO TRADE' as const,
    verdictReason: gate.allowed ? input.verdictReason : gate.blockers.join(' '),
    gate,
  };
}
