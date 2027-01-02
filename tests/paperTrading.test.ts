import test from 'node:test'; import assert from 'node:assert/strict';
import { openPaperTrade, markPaperTrade, paperStats } from '../shared/paperTrading.ts';
const base={id:'1',symbol:'XAU/USD',direction:'BUY' as const,entry:100,stop:99,target:102,riskPct:0.5,openedMs:0,expiresMs:10000};
test('paper opens clean and wins',()=>{const r=openPaperTrade(base,[]);assert.equal(r.ok,true);if(r.ok){const m=markPaperTrade(r.trade,{high:102,low:99.5,close:102,timeMs:1000});assert.equal(m.status,'WIN');assert.equal(m.resultR,2);}});
test('paper blocks poor reward and daily loss',()=>{assert.equal(openPaperTrade({...base,target:100.5},[]).ok,false);assert.equal(openPaperTrade(base,[],2).ok,false);});
test('same candle target and stop counts loss',()=>{const r=openPaperTrade(base,[]);if(r.ok)assert.equal(markPaperTrade(r.trade,{high:103,low:98,close:100,timeMs:1000}).status,'LOSS');assert.equal(paperStats([]).trust,'EXPERIMENTAL');});
