import test from 'node:test';
import assert from 'node:assert/strict';
import { guardScannerVerdict } from '../server/scannerGuards.ts';
test('scanner guard downgrades stale buy to no trade', () => {
  const now = Date.UTC(2027, 0, 4, 12, 0);
  const r = guardScannerVerdict({
    symbol: 'EUR/USD', verdict: 'BUY', verdictReason: 'Trend up.', nowMs: now,
    candles: [{ closeTime: now - 90 * 60000, closed: true, close: 1.1 }],
  });
  assert.equal(r.verdict, 'NO TRADE');
  assert.match(r.verdictReason, /Signals suppressed/);
});
