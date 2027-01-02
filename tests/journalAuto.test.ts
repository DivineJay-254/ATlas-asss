import test from 'node:test';
import assert from 'node:assert/strict';
import { autoResolveJournal, mergeJournal } from '../shared/journalAuto.ts';
test('journal auto resolves and merge never downgrades', () => {
  const t = Date.UTC(2027, 0, 4, 12, 0);
  const rows = autoResolveJournal(
    [{ id: 'j1', symbol: 'EUR/USD', direction: 'BUY', entry: 1.1, stop: 1.09, target: 1.12, score: 80, createdAtMs: t, expiresAtMs: t + 3600000 }],
    { 'EUR/USD': [{ time: t, closeTime: t + 900000, open: 1.1, high: 1.121, low: 1.099, close: 1.12, closed: true }] },
  );
  assert.equal(rows[0].outcome, 'WIN');
  const merged = mergeJournal(rows, [{ ...rows[0], outcome: 'OPEN', resultR: null }]);
  assert.equal(merged[0].outcome, 'WIN');
});
