import test from 'node:test'; import assert from 'node:assert/strict';
import { newsConsensus } from '../shared/newsConsensus.ts';
const now = Date.UTC(2027, 0, 4, 12);
const w = { a: 0.9, b: 0.8, c: 0.6 };
test('two sources agreeing gives consensus, dupes not double counted', () => {
  const r = newsConsensus([
    { title: 'USD strong growth beats forecasts', sourceId: 'a', timeMs: now - 1000 },
    { title: 'USD strong growth beats forecasts', sourceId: 'b', timeMs: now - 500 },
    { title: 'Dollar rally gains record', sourceId: 'c', timeMs: now },
  ], w, now);
  assert.equal(r.label, 'BULLISH');
  assert.equal(r.unique, 2);
  assert.equal(r.duplicates, 1);
});
test('single source is not consensus', () => {
  const r = newsConsensus([{ title: 'Gold surge record', sourceId: 'a', timeMs: now }], w, now);
  assert.equal(r.label, 'SINGLE SOURCE');
});
test('conflicting sources are mixed, stale ignored', () => {
  const r = newsConsensus([
    { title: 'USD strong rally', sourceId: 'a', timeMs: now },
    { title: 'USD weak plunge', sourceId: 'b', timeMs: now },
    { title: 'USD strong record surge', sourceId: 'c', timeMs: now - 48 * 3600000 },
  ], w, now);
  assert.equal(r.label, 'MIXED');
});
