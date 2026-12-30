import { detectSwings } from './engine.ts';
import { computeAtr } from './goldEngine.ts';
import type { AnalyzeInterval } from './marketCatalog.ts';
import type { Candle, RateLimitStatus } from './types.ts';

export type MarketTrend = 'UPTREND' | 'DOWNTREND' | 'RANGE';
export type MarketVerdict = 'BUY' | 'SELL' | 'HOLD' | 'NO TRADE';

export interface AnalyzedFvg {
  direction: 'BULLISH' | 'BEARISH';
  lower: number;
  upper: number;
  midpoint: number;
  time: number;
  sizePct: number;
}

export interface MarketAnalysisResult {
  symbol: string;
  name: string;
  category: string;
  interval: AnalyzeInterval;
  digits: number;
  tvUrl: string;
  cached: boolean;
  analyzedAtIso: string;
  lastCandleCloseIso: string;
  candleCount: number;
  lastClose: number;
  periodOpen: number;
  periodChange: number;
  periodChangePct: number;
  periodHigh: number;
  periodLow: number;
  trend: MarketTrend;
  trendReason: string;
  verdict: MarketVerdict;
  verdictReason: string;
  ema20: number | null;
  ema50: number | null;
  ema20Series: Array<number | null>;
  ema50Series: Array<number | null>;
  rsi14: number | null;
  atr14: number | null;
  atrPct: number | null;
  support: number | null;
  resistance: number | null;
  supportDistancePct: number | null;
  resistanceDistancePct: number | null;
  latestFvg: AnalyzedFvg | null;
  summary: string;
  watchlistNotes: string[];
  candles: Candle[];
  rateLimit?: RateLimitStatus;
}

function roundTo(n: number, decimals: number): number {
  const factor = Math.pow(10, decimals);
  return Math.round(n * factor) / factor;
}

export function computeEmaSeries(values: number[], period: number): Array<number | null> {
  const out: Array<number | null> = new Array(values.length).fill(null);
  if (values.length < period || period <= 0) return out;

  let sum = 0;
  for (let i = 0; i < period; i += 1) sum += values[i];
  let prev = sum / period;
  out[period - 1] = prev;

  const k = 2 / (period + 1);
  for (let i = period; i < values.length; i += 1) {
    prev = values[i] * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

export function computeRsi(closes: number[], period = 14): number | null {
  if (closes.length <= period) return null;

  let gainSum = 0;
  let lossSum = 0;
  for (let i = 1; i <= period; i += 1) {
    const diff = closes[i] - closes[i - 1];
    if (diff >= 0) gainSum += diff;
    else lossSum += Math.abs(diff);
  }

  let avgGain = gainSum / period;
  let avgLoss = lossSum / period;

  for (let i = period + 1; i < closes.length; i += 1) {
    const diff = closes[i] - closes[i - 1];
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? Math.abs(diff) : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
  }

  if (avgLoss === 0) return 100;
  const rs = avgGain / avgLoss;
  return roundTo(100 - 100 / (1 + rs), 1);
}

/**
 * Deterministic technical analysis strictly on closed candles.
 * Never invents prices, news, or trade orders.
 */
export function analyzeClosedCandles(params: {
  symbol: string;
  name: string;
  category: string;
  interval: AnalyzeInterval;
  digits: number;
  tvUrl: string;
  candles: Candle[];
  nowMs?: number;
  cached?: boolean;
}): MarketAnalysisResult | null {
  const closed = params.candles.filter((c) => c.closed);
  if (closed.length < 20) return null;

  const { symbol, name, category, interval, digits, tvUrl } = params;
  const nowMs = params.nowMs ?? Date.now();
  const closes = closed.map((c) => c.close);
  const lastCandle = closed[closed.length - 1];
  const lastClose = lastCandle.close;

  const lookback = closed.slice(-Math.min(closed.length, 96));
  const periodOpen = lookback[0].open;
  const periodChange = roundTo(lastClose - periodOpen, digits);
  const periodChangePct = periodOpen > 0 ? roundTo(((lastClose - periodOpen) / periodOpen) * 100, 2) : 0;
  const periodHigh = roundTo(Math.max(...lookback.map((c) => c.high)), digits);
  const periodLow = roundTo(Math.min(...lookback.map((c) => c.low)), digits);

  const ema20All = computeEmaSeries(closes, 20);
  const ema50All = computeEmaSeries(closes, 50);
  const ema20Raw = ema20All[ema20All.length - 1];
  const ema50Raw = ema50All[ema50All.length - 1];
  const ema20 = ema20Raw !== null ? roundTo(ema20Raw, digits) : null;
  const ema50 = ema50Raw !== null ? roundTo(ema50Raw, digits) : null;

  const rsi14 = computeRsi(closes, 14);
  const atrRaw = computeAtr(closed, 14);
  const atr14 = atrRaw !== null ? roundTo(atrRaw, digits) : null;
  const atrPct = atrRaw !== null && lastClose > 0 ? roundTo((atrRaw / lastClose) * 100, 2) : null;

  // Structure from ATLAS's exact 2-bar left/right swing rule
  const { highs: swingHighs, lows: swingLows } = detectSwings(closed);

  let higherHigh = false;
  let higherLow = false;
  let lowerHigh = false;
  let lowerLow = false;

  if (swingHighs.length >= 2) {
    const prev = swingHighs[swingHighs.length - 2].price;
    const curr = swingHighs[swingHighs.length - 1].price;
    higherHigh = curr > prev;
    lowerHigh = curr < prev;
  }
  if (swingLows.length >= 2) {
    const prev = swingLows[swingLows.length - 2].price;
    const curr = swingLows[swingLows.length - 1].price;
    higherLow = curr > prev;
    lowerLow = curr < prev;
  }

  let trend: MarketTrend = 'RANGE';
  let trendReason = 'Mixed swing highs and lows with no clear directional break.';

  const minEmaGap = Math.max((atrRaw ?? 0) * 0.15, lastClose * 0.0005);

  if (higherHigh && higherLow && (ema20 === null || ema50 === null || ema20 >= ema50)) {
    trend = 'UPTREND';
    trendReason = 'Higher swing high and higher swing low confirmed on closed candles.';
  } else if (lowerHigh && lowerLow && (ema20 === null || ema50 === null || ema20 <= ema50)) {
    trend = 'DOWNTREND';
    trendReason = 'Lower swing high and lower swing low confirmed on closed candles.';
  } else if (ema20Raw !== null && ema50Raw !== null && lastClose > ema20Raw && ema20Raw - ema50Raw >= minEmaGap) {
    trend = 'UPTREND';
    trendReason = 'Price trading above EMA 20 and EMA 50 (bullish alignment).';
  } else if (ema20Raw !== null && ema50Raw !== null && lastClose < ema20Raw && ema50Raw - ema20Raw >= minEmaGap) {
    trend = 'DOWNTREND';
    trendReason = 'Price trading below EMA 20 and EMA 50 (bearish alignment).';
  }

  // Nearest swing resistance above and swing support below current close
  const aboveLevels = swingHighs.map((s) => s.price).filter((p) => p > lastClose);
  const belowLevels = swingLows.map((s) => s.price).filter((p) => p < lastClose);
  const resistance = aboveLevels.length > 0 ? roundTo(Math.min(...aboveLevels), digits) : periodHigh > lastClose ? periodHigh : null;
  const support = belowLevels.length > 0 ? roundTo(Math.max(...belowLevels), digits) : periodLow < lastClose ? periodLow : null;

  const resistanceDistancePct =
    resistance !== null && lastClose > 0 ? roundTo(((resistance - lastClose) / lastClose) * 100, 2) : null;
  const supportDistancePct =
    support !== null && lastClose > 0 ? roundTo(((lastClose - support) / lastClose) * 100, 2) : null;

  // Most recent Fair Value Gap (min 0.2 * ATR(14)) in the last 30 closed bars
  const minGap = (atrRaw ?? 0) * 0.2;
  let latestFvg: AnalyzedFvg | null = null;
  const startIdx = Math.max(2, closed.length - 30);
  for (let i = closed.length - 1; i >= startIdx; i -= 1) {
    const c1 = closed[i - 2];
    const c3 = closed[i];
    if (c3.low - c1.high > minGap && c3.low > c1.high) {
      const lower = roundTo(c1.high, digits);
      const upper = roundTo(c3.low, digits);
      latestFvg = {
        direction: 'BULLISH',
        lower,
        upper,
        midpoint: roundTo((lower + upper) / 2, digits),
        time: c3.time,
        sizePct: lastClose > 0 ? roundTo(((upper - lower) / lastClose) * 100, 3) : 0,
      };
      break;
    }
    if (c1.low - c3.high > minGap && c1.low > c3.high) {
      const lower = roundTo(c3.high, digits);
      const upper = roundTo(c1.low, digits);
      latestFvg = {
        direction: 'BEARISH',
        lower,
        upper,
        midpoint: roundTo((lower + upper) / 2, digits),
        time: c3.time,
        sizePct: lastClose > 0 ? roundTo(((upper - lower) / lastClose) * 100, 3) : 0,
      };
      break;
    }
  }

  // Plain-English deterministic summary and checklist notes
  const rsiText =
    rsi14 === null
      ? 'RSI unavailable'
      : rsi14 >= 70
        ? `RSI ${rsi14} (overbought)`
        : rsi14 <= 30
          ? `RSI ${rsi14} (oversold)`
          : `RSI ${rsi14} (neutral)`;

  const trendLabel = trend === 'UPTREND' ? 'bullish uptrend' : trend === 'DOWNTREND' ? 'bearish downtrend' : 'ranging / mixed';
  const summary = `${symbol} (${interval}) is in a ${trendLabel} at ${lastClose.toFixed(digits)} (${periodChangePct >= 0 ? '+' : ''}${periodChangePct.toFixed(2)}% over the last ${lookback.length} bars). ${trendReason} Momentum shows ${rsiText}.`;

  const watchlistNotes: string[] = [];
  if (resistance !== null && resistanceDistancePct !== null) {
    watchlistNotes.push(
      `Nearest resistance / liquidity high sits at ${resistance.toFixed(digits)} (+${resistanceDistancePct.toFixed(2)}% above price).`,
    );
  }
  if (support !== null && supportDistancePct !== null) {
    watchlistNotes.push(
      `Nearest support / liquidity low sits at ${support.toFixed(digits)} (-${supportDistancePct.toFixed(2)}% below price).`,
    );
  }
  if (atr14 !== null && atrPct !== null) {
    watchlistNotes.push(
      `Typical ${interval} volatility (ATR 14) is ${atr14.toFixed(digits)} (${atrPct.toFixed(2)}% of price).`,
    );
  }
  if (latestFvg) {
    watchlistNotes.push(
      `Recent ${latestFvg.direction.toLowerCase()} fair value gap between ${latestFvg.lower.toFixed(digits)} and ${latestFvg.upper.toFixed(digits)} (midpoint ${latestFvg.midpoint.toFixed(digits)}).`,
    );
  }
  if (rsi14 !== null && (rsi14 >= 70 || rsi14 <= 30)) {
    watchlistNotes.push(
      rsi14 >= 70
        ? 'Momentum is stretched upward — watch for pullbacks or liquidity sweeps before chasing.'
        : 'Momentum is stretched downward — watch for sweeps and reclaim closes before chasing.',
    );
  }
  watchlistNotes.push(
    'Read-only analysis on live closed candles. Check spreads, news, and broker pricing before making any decision.',
  );

  const chartSlice = closed.slice(-100);
  const ema20Chart = ema20All.slice(-100).map((v) => (v !== null ? roundTo(v, digits) : null));
  const ema50Chart = ema50All.slice(-100).map((v) => (v !== null ? roundTo(v, digits) : null));

  // Simple, deterministic verdict strictly from closed-candle structure, EMA, RSI, and levels
  let verdict: MarketVerdict = 'NO TRADE';
  let verdictReason = 'Market is ranging with mixed signals — stay out until a clear trend forms.';

  if (trend === 'UPTREND') {
    const isOverbought = rsi14 !== null && rsi14 >= 70;
    const isNearResistance = resistanceDistancePct !== null && resistanceDistancePct < 0.15;
    const isAboveEma20 = ema20 === null || lastClose >= ema20;
    const rsiSupportsBuy = rsi14 === null || (rsi14 >= 45 && rsi14 < 70);

    if (isAboveEma20 && rsiSupportsBuy && !isNearResistance) {
      verdict = 'BUY';
      verdictReason = 'Uptrend confirmed above EMA 20 with room before resistance and healthy momentum.';
    } else if (isOverbought) {
      verdict = 'HOLD';
      verdictReason = `Uptrend is stretched (RSI ${rsi14}) — hold / wait for a pullback before chasing.`;
    } else if (isNearResistance) {
      verdict = 'HOLD';
      verdictReason = `Uptrend is sitting right below resistance (${resistance?.toFixed(digits)}) — wait for a clean break or pullback.`;
    } else {
      verdict = 'HOLD';
      verdictReason = 'Uptrend is intact, but price is pausing below EMA 20 — hold until momentum aligns.';
    }
  } else if (trend === 'DOWNTREND') {
    const isOversold = rsi14 !== null && rsi14 <= 30;
    const isNearSupport = supportDistancePct !== null && supportDistancePct < 0.15;
    const isBelowEma20 = ema20 === null || lastClose <= ema20;
    const rsiSupportsSell = rsi14 === null || (rsi14 > 30 && rsi14 <= 55);

    if (isBelowEma20 && rsiSupportsSell && !isNearSupport) {
      verdict = 'SELL';
      verdictReason = 'Downtrend confirmed below EMA 20 with room before support and steady momentum.';
    } else if (isOversold) {
      verdict = 'HOLD';
      verdictReason = `Downtrend is stretched (RSI ${rsi14}) — hold / wait for a bounce before chasing.`;
    } else if (isNearSupport) {
      verdict = 'HOLD';
      verdictReason = `Downtrend is sitting right on support (${support?.toFixed(digits)}) — wait for a clean break or bounce.`;
    } else {
      verdict = 'HOLD';
      verdictReason = 'Downtrend is intact, but price is bouncing above EMA 20 — hold until momentum aligns.';
    }
  }

  return {
    symbol,
    name,
    category,
    interval,
    digits,
    tvUrl,
    cached: Boolean(params.cached),
    analyzedAtIso: new Date(nowMs).toISOString(),
    lastCandleCloseIso: new Date(lastCandle.closeTime).toISOString(),
    candleCount: closed.length,
    lastClose: roundTo(lastClose, digits),
    periodOpen: roundTo(periodOpen, digits),
    periodChange,
    periodChangePct,
    periodHigh,
    periodLow,
    trend,
    trendReason,
    verdict,
    verdictReason,
    ema20,
    ema50,
    ema20Series: ema20Chart,
    ema50Series: ema50Chart,
    rsi14,
    atr14,
    atrPct,
    support,
    resistance,
    supportDistancePct,
    resistanceDistancePct,
    latestFvg,
    summary,
    watchlistNotes,
    candles: chartSlice,
  };
}
