import assert from 'node:assert/strict';
import test from 'node:test';
import { assessFreshness, crossCheckPrices } from '../shared/dataFreshness.ts';
test('stale data suppresses signals', () => {
  const now=Date.parse('2027-01-02T12:00:00Z');
  assert.equal(assessFreshness({lastCloseMs:now-10*60000,nowMs:now,timeframeMinutes:15}).allowSignal,true);
  assert.equal(assessFreshness({lastCloseMs:now-60*60000,nowMs:now,timeframeMinutes:15}).status,'STALE');
  assert.equal(assessFreshness({lastCloseMs:null,nowMs:now,timeframeMinutes:15}).allowSignal,false);
});
test('second source must agree', () => {
  assert.equal(crossCheckPrices(100,100.05).ok,true);
  assert.equal(crossCheckPrices(100,101).ok,false);
  assert.equal(crossCheckPrices(100,null).ok,false);
});
