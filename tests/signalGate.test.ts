import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateSignalGate } from '../shared/signalGate.ts';
// Monday 2027-01-04 12:00 UTC, liquid session.
const now = Date.UTC(2027, 0, 4, 12, 0);
const base = { symbol: 'EUR/USD', direction: 'BUY' as const, nowMs: now, lastCloseMs: now - 5 * 60000, biases: ['BULLISH', 'BULLISH', 'BULLISH'], score: 80, minScore: 60 };
test('gate allows clean aligned signal', () => {
  assert.equal(evaluateSignalGate(base).allowed, true);
});
test('gate blocks stale data and news', () => {
  const r = evaluateSignalGate({ ...base, lastCloseMs: now - 90 * 60000, events: [{ time: new Date(now).toISOString(), currency: 'USD', impact: 'HIGH', title: 'CPI' }] });
  assert.equal(r.allowed, false); assert.equal(r.verdict, 'NO TRADE'); assert.ok(r.blockers.length >= 2);
});
test('gate blocks correlated portfolio risk', () => {
  const r = evaluateSignalGate({ ...base, open: [{ symbol: 'GBP/USD', direction: 'BUY', riskPct: 0.9 }], riskPct: 0.5 });
  assert.equal(r.allowed, false);
});
