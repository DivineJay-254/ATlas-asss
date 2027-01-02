import assert from 'node:assert/strict';
import test from 'node:test';
import { checkPortfolioRisk, currencyExposure } from '../shared/portfolioRisk.ts';
test('correlated USD exposure is blocked', () => {
  const open=[{symbol:'EUR/USD',direction:'BUY' as const,riskPct:0.5},{symbol:'GBP/USD',direction:'BUY' as const,riskPct:0.5}];
  assert.equal(currencyExposure(open).USD,-1);
  const check=checkPortfolioRisk({symbol:'XAU/USD',direction:'BUY',riskPct:0.5},open,0);
  assert.equal(check.allowed,false);
});
test('daily loss and duplicate symbol block', () => {
  assert.equal(checkPortfolioRisk({symbol:'EUR/USD',direction:'BUY',riskPct:0.5},[],1).allowed,false);
  assert.equal(checkPortfolioRisk({symbol:'EUR/USD',direction:'SELL',riskPct:0.5},[{symbol:'EUR/USD',direction:'BUY',riskPct:0.5}],0).allowed,false);
});
