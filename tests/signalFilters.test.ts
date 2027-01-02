import assert from 'node:assert/strict';
import test from 'node:test';
import { multiTimeframeAgreement, newsBlackout, sessionFilter, spreadFilter } from '../shared/signalFilters.ts';
test('news blackout matches symbol currencies', () => {
  const now=Date.parse('2027-01-02T12:00:00Z');
  const events=[{time:'2027-01-02T12:20:00Z',currency:'USD',impact:'HIGH',title:'CPI'}];
  assert.equal(newsBlackout('EUR/USD',events,now).blocked,true);
  assert.equal(newsBlackout('EUR/GBP',events,now).blocked,false);
});
test('session mtf and spread filters', () => {
  assert.equal(sessionFilter(Date.parse('2027-01-04T12:00:00Z')).liquid,true);
  assert.equal(sessionFilter(Date.parse('2027-01-02T12:00:00Z')).liquid,false);
  assert.equal(multiTimeframeAgreement(['BULLISH','BULLISH','BULLISH','NEUTRAL'],'BUY').aligned,true);
  assert.equal(multiTimeframeAgreement(['BULLISH','BULLISH','BEARISH','BULLISH'],'BUY').aligned,false);
  assert.equal(spreadFilter(1,20).ok,true); assert.equal(spreadFilter(5,20).ok,false);
});
