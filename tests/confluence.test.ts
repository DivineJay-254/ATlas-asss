import test from 'node:test'; import assert from 'node:assert/strict';
import { confluenceScore } from '../shared/confluence.ts';
const good={direction:'BUY' as const,trendAligned:true,mtfAligned:true,regimeTradeable:true,regimeAligned:true,sentimentLabel:'BULLISH',newsBlocked:false,sessionLiquid:true,spreadOk:true,freshData:true,score:90};
test('strong confluence buy',()=>{assert.equal(confluenceScore(good).verdict,'BUY');});
test('news blocks confluence',()=>{assert.equal(confluenceScore({...good,newsBlocked:true}).verdict,'NO TRADE');});
test('weak confluence no trade',()=>{assert.equal(confluenceScore({...good,trendAligned:false,mtfAligned:false,score:30}).verdict,'NO TRADE');});
