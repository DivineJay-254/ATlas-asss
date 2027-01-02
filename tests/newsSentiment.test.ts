import test from 'node:test'; import assert from 'node:assert/strict';
import { newsSentiment, sentimentConflicts } from '../shared/newsSentiment.ts';
const now=Date.UTC(2027,0,4,12);
test('sentiment bullish fresh relevant',()=>{const r=newsSentiment([{title:'USD strong growth beats forecasts',currency:'USD',timeMs:now-1000},{title:'EUR weak',currency:'EUR',timeMs:now}],'XAU/USD',now);assert.equal(r.label,'BULLISH');assert.equal(sentimentConflicts('BUY',r.label),false);});
test('no news honest',()=>{assert.equal(newsSentiment([],'EUR/USD',now).label,'NO NEWS');});
