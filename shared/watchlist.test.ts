import test from 'node:test'; import assert from 'node:assert/strict';
import { rankWatchlist, watchlistSummary } from '../shared/watchlist.ts';
test('watchlist ranks clean first',()=>{const r=rankWatchlist([{symbol:'EUR/USD',bias:'BULLISH',score:80,price:1.1,changePct:0.2},{symbol:'GBP/USD',bias:'BULLISH',score:90,price:1.2,changePct:0.1,stale:true}]);assert.equal(r[0].symbol,'EUR/USD');assert.equal(r[0].verdict,'WATCH BUY');assert.equal(r[1].verdict,'WAIT');});
test('summary counts actionable',()=>{assert.equal(watchlistSummary([{symbol:'XAU/USD',bias:'BEARISH',score:70,price:2000,changePct:-1}]).actionable,1);});
