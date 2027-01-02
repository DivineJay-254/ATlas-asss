import { assessFreshness, crossCheckPrices } from './dataFreshness.ts';
import { multiTimeframeAgreement, newsBlackout, sessionFilter, spreadFilter, type FilterEvent } from './signalFilters.ts';
import { checkPortfolioRisk, type OpenExposure, type PortfolioLimits } from './portfolioRisk.ts';

export interface SignalGateInput {
  symbol: string;
  direction: 'BUY' | 'SELL' | 'HOLD' | 'NO TRADE';
  nowMs: number;
  lastCloseMs: number | null;
  timeframeMinutes?: number;
  feedHealthy?: boolean;
  primaryPrice?: number | null;
  secondaryPrice?: number | null;
  requireSecondSource?: boolean;
  events?: FilterEvent[];
  biases?: string[];
  requireMtf?: boolean;
  spreadPips?: number | null;
  atrPips?: number | null;
  requireSpread?: boolean;
  riskPct?: number;
  open?: OpenExposure[];
  dailyLossPct?: number;
  limits?: PortfolioLimits;
  minScore?: number;
  score?: number | null;
}
export interface GateCheck { id: string; passed: boolean; reason: string; }
export function evaluateSignalGate(input: SignalGateInput) {
  const checks: GateCheck[] = [];
  const add = (id: string, passed: boolean, reason: string) => checks.push({ id, passed, reason });
  if (input.direction !== 'BUY' && input.direction !== 'SELL') {
    add('direction', false, 'No directional signal. Stay out.');
    return { allowed: false, verdict: 'NO TRADE' as const, checks, blockers: checks.map(c => c.reason) };
  }
  const fresh = assessFreshness({ lastCloseMs: input.lastCloseMs, nowMs: input.nowMs, timeframeMinutes: input.timeframeMinutes ?? 15, feedHealthy: input.feedHealthy });
  add('freshness', fresh.allowSignal, fresh.reason);
  if (input.requireSecondSource) {
    const cross = crossCheckPrices(input.primaryPrice ?? null, input.secondaryPrice ?? null);
    add('price-cross-check', cross.ok, cross.reason);
  }
  const news = newsBlackout(input.symbol, input.events ?? [], input.nowMs);
  add('news', !news.blocked, news.reason);
  const session = sessionFilter(input.nowMs);
  add('session', session.liquid, session.reason);
  if (input.requireMtf !== false) {
    const mtf = multiTimeframeAgreement(input.biases ?? [], input.direction);
    add('multi-timeframe', mtf.aligned, mtf.reason);
  }
  if (input.requireSpread) {
    const spread = spreadFilter(input.spreadPips ?? null, input.atrPips ?? null);
    add('spread', spread.ok, spread.reason);
  }
  if (input.minScore !== undefined) {
    const ok = typeof input.score === 'number' && input.score >= input.minScore;
    add('score', ok, ok ? `Score ${input.score} meets ${input.minScore} minimum.` : `Score below ${input.minScore} minimum or missing.`);
  }
  const portfolio = checkPortfolioRisk(
    { symbol: input.symbol, direction: input.direction, riskPct: input.riskPct ?? 0.5 },
    input.open ?? [], input.dailyLossPct ?? 0, input.limits,
  );
  add('portfolio-risk', portfolio.allowed, portfolio.allowed ? 'Portfolio risk caps clear.' : portfolio.reasons.join(' '));
  const blockers = checks.filter(c => !c.passed).map(c => c.reason);
  return { allowed: blockers.length === 0, verdict: blockers.length === 0 ? input.direction : 'NO TRADE' as const, checks, blockers, exposure: portfolio.exposure };
}
