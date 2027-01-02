export interface OpenExposure { symbol: string; direction: 'BUY'|'SELL'; riskPct: number; }
export interface PortfolioLimits { maxConcurrent: number; maxTotalRiskPct: number; maxCurrencyRiskPct: number; maxDailyLossPct: number; }
export const DEFAULT_PORTFOLIO_LIMITS: PortfolioLimits = { maxConcurrent:3, maxTotalRiskPct:1.5, maxCurrencyRiskPct:1, maxDailyLossPct:1 };
export function currencyExposure(open: OpenExposure[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const p of open) {
    const parts = p.symbol.toUpperCase().replace('_OTC','').split('/');
    if (parts.length !== 2) continue;
    const sign = p.direction === 'BUY' ? 1 : -1;
    out[parts[0]] = (out[parts[0]] ?? 0) + sign * p.riskPct;
    out[parts[1]] = (out[parts[1]] ?? 0) - sign * p.riskPct;
  }
  return out;
}
export function checkPortfolioRisk(candidate: OpenExposure, open: OpenExposure[], dailyLossPct: number, limits = DEFAULT_PORTFOLIO_LIMITS): { allowed:boolean; reasons:string[]; exposure:Record<string,number> } {
  const reasons: string[] = [];
  if (open.length >= limits.maxConcurrent) reasons.push(`Maximum ${limits.maxConcurrent} concurrent signals reached.`);
  const totalRisk = open.reduce((s,p)=>s+p.riskPct,0) + candidate.riskPct;
  if (totalRisk > limits.maxTotalRiskPct) reasons.push(`Total open risk ${totalRisk.toFixed(2)} percent exceeds ${limits.maxTotalRiskPct} percent cap.`);
  if (dailyLossPct >= limits.maxDailyLossPct) reasons.push('Daily loss limit reached. No new signals today.');
  if (open.some(p=>p.symbol.toUpperCase()===candidate.symbol.toUpperCase())) reasons.push('A signal is already open on this symbol.');
  const exposure = currencyExposure([...open, candidate]);
  for (const [currency, value] of Object.entries(exposure)) {
    if (Math.abs(value) > limits.maxCurrencyRiskPct) reasons.push(`${currency} exposure ${value.toFixed(2)} percent exceeds ${limits.maxCurrencyRiskPct} percent cap. Correlated trades blocked.`);
  }
  return { allowed: reasons.length===0, reasons, exposure };
}
