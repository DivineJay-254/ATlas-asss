import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveSignalOutcome, scoreBandStats, summarizeBacktest, walkForwardSplit } from '../shared/backtest.ts';
const signal = { id:'1', symbol:'EUR/USD', direction:'BUY' as const, entry:1.1, stop:1.09, target:1.12, score:8, createdAtMs:0, expiresAtMs:3600000, costR:0.05 };
test('auto resolves win with costs', () => {
  const r = resolveSignalOutcome(signal,[{time:1,closeTime:2,open:1.1,high:1.121,low:1.099,close:1.12,closed:true}]);
  assert.equal(r.outcome,'WIN'); assert.equal(r.resultR,1.95);
});
test('same bar target and stop counts as loss', () => {
  const r = resolveSignalOutcome(signal,[{time:1,closeTime:2,open:1.1,high:1.121,low:1.089,close:1.1,closed:true}]);
  assert.equal(r.outcome,'LOSS'); assert.equal(r.ambiguousBar,true);
});
test('summary and score bands', () => {
  const win = resolveSignalOutcome(signal,[{time:1,closeTime:2,open:1.1,high:1.121,low:1.099,close:1.12,closed:true}]);
  const loss = resolveSignalOutcome({...signal,id:'2'},[{time:1,closeTime:3,open:1.1,high:1.101,low:1.089,close:1.09,closed:true}]);
  const s=summarizeBacktest([win,loss]); assert.equal(s.winRatePct,50); assert.equal(s.maxDrawdownR,1.05);
  assert.equal(scoreBandStats([win,loss]).find(b=>b.band==='8+')?.experimental,true);
});
test('walk forward keeps time order', () => {
  const rows=Array.from({length:10},(_,i)=>({createdAtMs:i}));
  const split=walkForwardSplit(rows); assert.equal(split.train.length,7); assert.equal(split.test[0].createdAtMs,7);
});
