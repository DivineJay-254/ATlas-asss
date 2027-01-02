import test from 'node:test';
import assert from 'node:assert/strict';
import { boardStats, performanceStats, statsBySymbol } from '../shared/dashboardStats.ts';
test('board stats counts and health', () => {
  const now = Date.UTC(2027, 0, 4, 12, 0);
  const s = boardStats([
    { symbol: 'EUR/USD', category: 'FX', verdict: 'BUY', score: 80, updatedAtIso: new Date(now).toISOString() },
    { symbol: 'XAU/USD', category: 'Metal', verdict: 'NO TRADE', newsBlocked: true, updatedAtIso: new Date(now).toISOString() },
  ], now);
  assert.equal(s.actionable, 1); assert.equal(s.newsBlocked, 1); assert.equal(s.healthLabel, 'LIVE');
});
test('performance stays experimental under 30 trades', () => {
  const p = performanceStats([{ symbol: 'EUR/USD', outcome: 'WIN', resultR: 2 }, { symbol: 'EUR/USD', outcome: 'LOSS', resultR: -1 }]);
  assert.equal(p.netR, 1); assert.equal(p.trustLabel, 'EXPERIMENTAL');
  assert.equal(statsBySymbol([{ symbol: 'EUR/USD', outcome: 'WIN', resultR: 2 }])[0].symbol, 'EUR/USD');
});
