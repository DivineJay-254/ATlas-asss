import test from 'node:test';
import assert from 'node:assert/strict';
import { markAlertsSent, planSignalAlerts } from '../shared/signalAlerts.ts';
test('alerts dedupe with cooldown and warn expiry', () => {
  const now = Date.UTC(2027, 0, 4, 12, 0);
  const sig = { id: 'a1', symbol: 'EUR/USD', direction: 'BUY', entry: 1.1, stop: 1.09, target: 1.12, expiresAtMs: now + 10 * 60000, score: 80 };
  const first = planSignalAlerts(sig, now);
  assert.equal(first.length, 2);
  const sent = markAlertsSent(first, now);
  assert.equal(planSignalAlerts(sig, now + 60000, sent).length, 0);
});
