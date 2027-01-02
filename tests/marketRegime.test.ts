import test from 'node:test'; import assert from 'node:assert/strict';
import { detectRegime } from '../shared/marketRegime.ts';
const mk=(fn:(i:number)=>number)=>Array.from({length:80},(_,i)=>{const c=fn(i);return{close:c,high:c+0.1,low:c-0.1};});
test('regime trend up',()=>{assert.equal(detectRegime(mk(i=>100+i*0.2)).regime,'TREND UP');});
test('regime unknown short',()=>{assert.equal(detectRegime(mk(i=>100).slice(0,10)).tradeable,false);});
