import { detectSwings } from './engine.ts';
import { computeAtr } from './goldEngine.ts';
import { computeEmaSeries, computeRsi } from './marketAnalyzer.ts';
import { formatHalifaxDateTime } from './time.ts';
import type {
  Candle,
  EconomicEvent,
  ProAuditStats,
  ProCycleTiming,
  ProDecision,
  ProGateItem,
  ProIndicators,
  ProResult,
  ProRiskFraming,
  ProSignalRecord,
  ProTimeframeBias,
  ProTimeframeKey,
  ProTimeframeRead,
} from './types.ts';

export const PRO_M15_BAR_MS = 15 * 60 * 1000;
export const PRO_EARLY_ALERT_LEAD_START_MS = 4 * 60 * 1000; // 4 minutes before M15 open (:11, :26, :41, :56)
export const PRO_EARLY_ALERT_LEAD_END_MS = 3 * 60 * 1000; // 3 minutes before M15 open (:12, :27, :42, :57)
export const PRO_OUTCOME_DELAY_MS = 3_000; // 2–5 seconds after candle close (strictly never :00 exact)
export const PRO_ADX_MIN_TREND = 20;
export const PRO_SR_MIN_DISTANCE_PCT = 0.08; // Avoid buying right into ceiling / selling into floor
export const PRO_ATR_DEAD_PCT = 0.008; // Dead/illiquid volatility floor (% of price on M15)
export const PRO_ATR_EXTREME_PCT = 1.8; // Extreme volatility spike cap (% of price on M15)

const TF_BAR_MS: Record<ProTimeframeKey, number> = {
  M5: 5 * 60 * 1000,
  M15: 15 * 60 * 1000,
  M30: 30 * 60 * 1000,
  H1: 60 * 60 * 1000,
};

// Stale thresholds (generous enough for FX/equity sessions while flagging dead feeds)
const TF_MAX_STALE_MS: Record<ProTimeframeKey, number> = {
  M5: 25 * 60 * 1000,
  M15: 45 * 60 * 1000,
  M30: 90 * 60 * 1000,
  H1: 3 * 60 * 60 * 1000,
};

function roundTo(n: number, decimals: number): number {
  const f = Math.pow(10, decimals);
  return Math.round(n * f) / f;
}

/**
 * Explicitly detect broker OTC feeds (_otc, -otc, or trailing OTC token).
 */
export function isOtcSymbol(symbol: string): boolean {
  const trimmed = symbol.trim().toLowerCase();
  return (
    trimmed.endsWith('_otc') ||
    trimmed.endsWith('-otc') ||
    trimmed.includes('_otc') ||
    /\s+otc$/.test(trimmed)
  );
}

/**
 * Flag ultra-short expiries (S3–S30) and unverified win-rate counters as high-risk / non-authoritative.
 */
export function getExpiryRiskWarning(expiryLabel?: string | null): string | null {
  if (!expiryLabel) return null;
  if (/^s([3-9]|[12][0-9]|30)$/i.test(expiryLabel.trim())) {
    return 'Ultra-short expiry (S3–S30) is high-risk noise and non-authoritative — ATLAS PRO requires M15 horizon minimum.';
  }
  return null;
}

export function getPipSizeForSymbol(symbol: string): number | null {
  const upper = symbol.trim().toUpperCase().replace(/_OTC$/i, '');
  if (!upper.includes('/')) return null;
  if (upper.startsWith('XAU/') || upper.startsWith('XAG/') || upper.startsWith('BTC/') || upper.startsWith('ETH/') || upper.startsWith('SOL/') || upper.startsWith('XRP/') || upper.startsWith('BNB/') || upper.startsWith('ADA/')) {
    return null;
  }
  if (upper.endsWith('/JPY')) return 0.01;
  return 0.0001;
}

export function computeMacd(
  closes: number[],
  fastPeriod = 12,
  slowPeriod = 26,
  signalPeriod = 9,
): { line: number | null; signal: number | null; histogram: number | null } {
  if (closes.length < slowPeriod + signalPeriod) {
    return { line: null, signal: null, histogram: null };
  }

  const fastSeries = computeEmaSeries(closes, fastPeriod);
  const slowSeries = computeEmaSeries(closes, slowPeriod);
  const macdValues: number[] = [];

  for (let i = 0; i < closes.length; i += 1) {
    const f = fastSeries[i];
    const s = slowSeries[i];
    if (f !== null && s !== null) {
      macdValues.push(f - s);
    }
  }

  if (macdValues.length < signalPeriod) {
    return { line: null, signal: null, histogram: null };
  }

  const signalSeries = computeEmaSeries(macdValues, signalPeriod);
  const line = macdValues[macdValues.length - 1];
  const signal = signalSeries[signalSeries.length - 1];
  if (signal === null || !Number.isFinite(line) || !Number.isFinite(signal)) {
    return { line: null, signal: null, histogram: null };
  }

  return {
    line: Number(line.toFixed(6)),
    signal: Number(signal.toFixed(6)),
    histogram: Number((line - signal).toFixed(6)),
  };
}

/**
 * Wilder's ADX(14) with +DI and -DI strictly on closed candles.
 */
export function computeAdx(
  candles: Candle[],
  period = 14,
): { adx: number | null; plusDi: number | null; minusDi: number | null } {
  if (candles.length < period * 2 + 1) {
    return { adx: null, plusDi: null, minusDi: null };
  }

  const trList: number[] = [];
  const plusDmList: number[] = [];
  const minusDmList: number[] = [];

  for (let i = 1; i < candles.length; i += 1) {
    const cur = candles[i];
    const prev = candles[i - 1];
    const upMove = cur.high - prev.high;
    const downMove = prev.low - cur.low;

    const plusDm = upMove > downMove && upMove > 0 ? upMove : 0;
    const minusDm = downMove > upMove && downMove > 0 ? downMove : 0;
    const tr = Math.max(
      cur.high - cur.low,
      Math.abs(cur.high - prev.close),
      Math.abs(cur.low - prev.close),
    );

    trList.push(tr);
    plusDmList.push(plusDm);
    minusDmList.push(minusDm);
  }

  let trSmooth = 0;
  let plusSmooth = 0;
  let minusSmooth = 0;
  for (let i = 0; i < period; i += 1) {
    trSmooth += trList[i];
    plusSmooth += plusDmList[i];
    minusSmooth += minusDmList[i];
  }

  const dxList: number[] = [];
  let lastPlusDi = 0;
  let lastMinusDi = 0;

  for (let i = period; i < trList.length; i += 1) {
    if (i > period) {
      trSmooth = trSmooth - trSmooth / period + trList[i];
      plusSmooth = plusSmooth - plusSmooth / period + plusDmList[i];
      minusSmooth = minusSmooth - minusSmooth / period + minusDmList[i];
    }

    const plusDi = trSmooth > 0 ? (100 * plusSmooth) / trSmooth : 0;
    const minusDi = trSmooth > 0 ? (100 * minusSmooth) / trSmooth : 0;
    const diSum = plusDi + minusDi;
    const dx = diSum > 0 ? (100 * Math.abs(plusDi - minusDi)) / diSum : 0;
    dxList.push(dx);
    lastPlusDi = plusDi;
    lastMinusDi = minusDi;
  }

  if (dxList.length < period) {
    return { adx: null, plusDi: null, minusDi: null };
  }

  let adx = 0;
  for (let i = 0; i < period; i += 1) adx += dxList[i];
  adx /= period;

  for (let i = period; i < dxList.length; i += 1) {
    adx = (adx * (period - 1) + dxList[i]) / period;
  }

  return {
    adx: roundTo(adx, 1),
    plusDi: roundTo(lastPlusDi, 1),
    minusDi: roundTo(lastMinusDi, 1),
  };
}

/**
 * Exact 3–4 minute early M15 pre-alert schedule and +3s post-close check time.
 * Example: for target candle 11:30:00 -> early alert fires at 11:26:00 (4m early), check at 11:45:03 (+3s).
 */
export function getNextProCycle(nowMs = Date.now()): ProCycleTiming {
  const nextEntryMs = (Math.floor(nowMs / PRO_M15_BAR_MS) + 1) * PRO_M15_BAR_MS;
  let targetEntryMs = nextEntryMs;
  let earlyAlertMs = targetEntryMs - PRO_EARLY_ALERT_LEAD_START_MS;
  let earlyEndMs = targetEntryMs - PRO_EARLY_ALERT_LEAD_END_MS;

  // If we already passed the 3-min-early window for this upcoming open, show the FOLLOWING cycle
  if (nowMs > earlyEndMs) {
    targetEntryMs += PRO_M15_BAR_MS;
    earlyAlertMs = targetEntryMs - PRO_EARLY_ALERT_LEAD_START_MS;
    earlyEndMs = targetEntryMs - PRO_EARLY_ALERT_LEAD_END_MS;
  }

  const checkMs = targetEntryMs + PRO_M15_BAR_MS + PRO_OUTCOME_DELAY_MS;
  const inEarlyWindow = nowMs >= earlyAlertMs && nowMs <= earlyEndMs;

  return {
    nowIso: new Date(nowMs).toISOString(),
    nextEarlyAlertIso: new Date(earlyAlertMs).toISOString(),
    nextEarlyWindowEndIso: new Date(earlyEndMs).toISOString(),
    nextEntryIso: new Date(targetEntryMs).toISOString(),
    nextCheckIso: new Date(checkMs).toISOString(),
    secondsToEarlyAlert: Math.max(0, Math.round((earlyAlertMs - nowMs) / 1000)),
    secondsToEntry: Math.max(0, Math.round((nextEntryMs - nowMs) / 1000)),
    inEarlyWindow,
  };
}

export function getCycleWindowForEntry(entryOpenMs: number): {
  scheduledEntryIso: string;
  earlyAlertTargetIso: string;
  outcomeCheckIso: string;
} {
  return {
    scheduledEntryIso: new Date(entryOpenMs).toISOString(),
    earlyAlertTargetIso: new Date(entryOpenMs - PRO_EARLY_ALERT_LEAD_START_MS).toISOString(),
    outcomeCheckIso: new Date(entryOpenMs + PRO_M15_BAR_MS + PRO_OUTCOME_DELAY_MS).toISOString(),
  };
}

export function evaluateTimeframeBias(
  timeframe: ProTimeframeKey,
  candles: Candle[],
  digits: number,
  nowMs: number,
  allowStaleBypass = false,
): ProTimeframeRead {
  const closed = candles.filter((c) => c.closed);
  if (closed.length < 30) {
    return {
      timeframe,
      available: false,
      candleCount: closed.length,
      bias: 'UNAVAILABLE',
      lastClose: null,
      lastCandleCloseIso: null,
      stale: true,
      ema20: null,
      ema50: null,
      ema200: null,
      rsi14: null,
      macdHistogram: null,
      adx14: null,
      reason: `Insufficient closed ${timeframe} candles (${closed.length} found; need ≥30).`,
    };
  }

  const last = closed[closed.length - 1];
  const ageMs = nowMs - last.closeTime;
  const stale = !allowStaleBypass && ageMs > TF_MAX_STALE_MS[timeframe];
  const closes = closed.map((c) => c.close);

  const ema20All = computeEmaSeries(closes, 20);
  const ema50All = computeEmaSeries(closes, 50);
  const ema200All = computeEmaSeries(closes, 200);
  const ema20Raw = ema20All[ema20All.length - 1];
  const ema50Raw = ema50All[ema50All.length - 1];
  const ema200Raw = ema200All[ema200All.length - 1];

  const rsi14 = computeRsi(closes, 14);
  const macd = computeMacd(closes);
  const adx = computeAdx(closed, 14);

  const bullScore =
    (ema20Raw !== null && last.close > ema20Raw ? 1 : 0) +
    (ema20Raw !== null && ema50Raw !== null && ema20Raw > ema50Raw ? 1 : 0) +
    (ema200Raw !== null ? (last.close > ema200Raw ? 1 : 0) : 0) +
    (macd.histogram !== null && macd.histogram > 0 ? 1 : 0);

  const bearScore =
    (ema20Raw !== null && last.close < ema20Raw ? 1 : 0) +
    (ema20Raw !== null && ema50Raw !== null && ema20Raw < ema50Raw ? 1 : 0) +
    (ema200Raw !== null ? (last.close < ema200Raw ? 1 : 0) : 0) +
    (macd.histogram !== null && macd.histogram < 0 ? 1 : 0);

  const maxNeeded = ema200Raw !== null ? 3 : 2;
  let bias: ProTimeframeBias = 'NEUTRAL';
  let reason = `Mixed ${timeframe} signals (${bullScore} bull / ${bearScore} bear).`;

  if (bullScore >= maxNeeded && bearScore <= 1) {
    bias = 'BULLISH';
    reason = `Closed ${timeframe} bullish (${bullScore}/${ema200Raw !== null ? 4 : 3} trend+MACD checks).`;
  } else if (bearScore >= maxNeeded && bullScore <= 1) {
    bias = 'BEARISH';
    reason = `Closed ${timeframe} bearish (${bearScore}/${ema200Raw !== null ? 4 : 3} trend+MACD checks).`;
  }

  if (stale) {
    bias = 'UNAVAILABLE';
    reason = `${timeframe} feed stale (${Math.round(ageMs / 60_000)}m old — market may be closed).`;
  }

  return {
    timeframe,
    available: !stale,
    candleCount: closed.length,
    bias,
    lastClose: roundTo(last.close, digits),
    lastCandleCloseIso: new Date(last.closeTime).toISOString(),
    stale,
    ema20: ema20Raw !== null ? roundTo(ema20Raw, digits) : null,
    ema50: ema50Raw !== null ? roundTo(ema50Raw, digits) : null,
    ema200: ema200Raw !== null ? roundTo(ema200Raw, digits) : null,
    rsi14,
    macdHistogram: macd.histogram,
    adx14: adx.adx,
    reason,
  };
}

function buildM15Indicators(closed: Candle[], digits: number): ProIndicators {
  const closes = closed.map((c) => c.close);
  const last = closed[closed.length - 1];
  const lastClose = last.close;

  const ema20All = computeEmaSeries(closes, 20);
  const ema50All = computeEmaSeries(closes, 50);
  const ema200All = computeEmaSeries(closes, 200);
  const ema20 = ema20All.at(-1) ?? null;
  const ema50 = ema50All.at(-1) ?? null;
  const ema200 = ema200All.at(-1) ?? null;

  const rsi14 = computeRsi(closes, 14);
  const macd = computeMacd(closes);
  const atrRaw = computeAtr(closed, 14);
  const atrPct = atrRaw !== null && lastClose > 0 ? roundTo((atrRaw / lastClose) * 100, 3) : null;
  const adx = computeAdx(closed, 14);

  const lookback = closed.slice(-Math.min(closed.length, 96));
  const periodHigh = Math.max(...lookback.map((c) => c.high));
  const periodLow = Math.min(...lookback.map((c) => c.low));
  const { highs: swingHighs, lows: swingLows } = detectSwings(closed);

  const aboveLevels = swingHighs.map((s) => s.price).filter((p) => p > lastClose);
  const belowLevels = swingLows.map((s) => s.price).filter((p) => p < lastClose);
  const resistance = aboveLevels.length > 0 ? Math.min(...aboveLevels) : periodHigh > lastClose ? periodHigh : null;
  const support = belowLevels.length > 0 ? Math.max(...belowLevels) : periodLow < lastClose ? periodLow : null;

  const resistanceDistancePct =
    resistance !== null && lastClose > 0 ? roundTo(((resistance - lastClose) / lastClose) * 100, 3) : null;
  const supportDistancePct =
    support !== null && lastClose > 0 ? roundTo(((lastClose - support) / lastClose) * 100, 3) : null;

  let structureLabel: ProIndicators['structureLabel'] = 'RANGE';
  const prevSwingHigh = swingHighs.at(-1)?.price ?? null;
  const prevSwingLow = swingLows.at(-1)?.price ?? null;
  if (swingHighs.length >= 2 && swingLows.length >= 2) {
    const hh = swingHighs.at(-1)!.price > swingHighs.at(-2)!.price;
    const hl = swingLows.at(-1)!.price > swingLows.at(-2)!.price;
    const lh = swingHighs.at(-1)!.price < swingHighs.at(-2)!.price;
    const ll = swingLows.at(-1)!.price < swingLows.at(-2)!.price;
    if (prevSwingHigh !== null && lastClose > prevSwingHigh) structureLabel = 'BREAKOUT_UP';
    else if (prevSwingLow !== null && lastClose < prevSwingLow) structureLabel = 'BREAKOUT_DOWN';
    else if (hh && hl) structureLabel = 'HIGHER_HL';
    else if (lh && ll) structureLabel = 'LOWER_LH';
  }

  return {
    lastClose: roundTo(lastClose, digits),
    ema20: ema20 !== null ? roundTo(ema20, digits) : null,
    ema50: ema50 !== null ? roundTo(ema50, digits) : null,
    ema200: ema200 !== null ? roundTo(ema200, digits) : null,
    rsi14,
    macdLine: macd.line,
    macdSignal: macd.signal,
    macdHistogram: macd.histogram,
    atr14: atrRaw !== null ? roundTo(atrRaw, digits) : null,
    atrPct,
    adx14: adx.adx,
    plusDi: adx.plusDi,
    minusDi: adx.minusDi,
    support: support !== null ? roundTo(support, digits) : null,
    resistance: resistance !== null ? roundTo(resistance, digits) : null,
    supportDistancePct,
    resistanceDistancePct,
    structureLabel,
  };
}

export interface EvaluateProInput {
  id: string;
  symbol: string;
  displayName: string;
  category: string;
  digits: number;
  candlesByTf: Record<ProTimeframeKey, Candle[]>;
  newsBlocked: boolean;
  nearestEvent: EconomicEvent | null;
  dataProxyNote?: string;
  nowMs?: number;
  scheduledEntryMs?: number;
  auditSource?: 'AUTO_PREALERT' | 'MANUAL_CHECK';
  allowStaleBypass?: boolean; // Used strictly in unit tests with fixed candles
}

/**
 * Pure deterministic ATLAS PRO evaluator implementing the permanent decision hierarchy:
 *  - BUY only when every required gate passes (bullish)
 *  - SELL only when every required gate passes (bearish)
 *  - NO TRADE TODAY when market conditions, volatility, news blackout, or OTC feed are unsuitable
 *  - WAIT when confirmation is insufficient, data is missing/stale, or mid-candle
 */
export function evaluateProSignal(input: EvaluateProInput): ProSignalRecord {
  const nowMs = input.nowMs ?? Date.now();
  const otc = isOtcSymbol(input.symbol);
  const pipSize = getPipSizeForSymbol(input.symbol);
  const isFx = pipSize !== null;

  const entryMs =
    input.scheduledEntryMs ?? (Math.floor(nowMs / PRO_M15_BAR_MS) + 1) * PRO_M15_BAR_MS;
  const windowTimes = getCycleWindowForEntry(entryMs);

  const m5 = evaluateTimeframeBias('M5', input.candlesByTf.M5 ?? [], input.digits, nowMs, input.allowStaleBypass);
  const m15 = evaluateTimeframeBias('M15', input.candlesByTf.M15 ?? [], input.digits, nowMs, input.allowStaleBypass);
  const m30 = evaluateTimeframeBias('M30', input.candlesByTf.M30 ?? [], input.digits, nowMs, input.allowStaleBypass);
  const h1 = evaluateTimeframeBias('H1', input.candlesByTf.H1 ?? [], input.digits, nowMs, input.allowStaleBypass);
  const mtf = [m5, m15, m30, h1];

  const m15Closed = (input.candlesByTf.M15 ?? []).filter((c) => c.closed);
  const indicators = m15Closed.length >= 30 ? buildM15Indicators(m15Closed, input.digits) : null;

  const warnings: string[] = [
    'Signals-only intelligence: no auto-execution, no affiliate hype, no Martingale recovery.',
    'Ultra-short expiries (S3–S30) and unverified win-rate counters are high-risk and non-authoritative.',
  ];
  if (otc) {
    warnings.unshift(
      'Broker OTC feed (_otc) detected — synthetic pricing, not a live interbank market. Treated as non-authoritative.',
    );
  }
  if (input.dataProxyNote) {
    warnings.push(input.dataProxyNote);
  }

  // Determine candidate direction from MTF alignment
  const bullCount = mtf.filter((t) => t.bias === 'BULLISH').length;
  const bearCount = mtf.filter((t) => t.bias === 'BEARISH').length;
  const unavailableCount = mtf.filter((t) => t.bias === 'UNAVAILABLE').length;
  const availableCount = 4 - unavailableCount;

  let mtfAlignmentLabel = 'UNAVAILABLE';
  let candidateDir: 'BUY' | 'SELL' | null = null;
  if (unavailableCount === 0) {
    if (bullCount === 4) {
      mtfAlignmentLabel = '4/4 BULLISH';
      candidateDir = 'BUY';
    } else if (bearCount === 4) {
      mtfAlignmentLabel = '4/4 BEARISH';
      candidateDir = 'SELL';
    } else if (bullCount >= 3 && bearCount === 0) {
      mtfAlignmentLabel = `${bullCount}/4 BULLISH (1 NEUTRAL)`;
      candidateDir = null;
    } else if (bearCount >= 3 && bullCount === 0) {
      mtfAlignmentLabel = `${bearCount}/4 BEARISH (1 NEUTRAL)`;
      candidateDir = null;
    } else {
      mtfAlignmentLabel = `MIXED (${bullCount}B / ${bearCount}S)`;
    }
  } else {
    mtfAlignmentLabel = `INCOMPLETE (${availableCount}/4 TFs live)`;
  }

  const gates: ProGateItem[] = [];

  // Gate 1: Data Freshness & Market Integrity
  if (otc) {
    gates.push({
      id: 'data_integrity',
      label: 'Market Integrity & Freshness',
      status: 'FAIL',
      required: true,
      detail: 'Broker OTC symbol (_otc) blocked — synthetic feed is non-authoritative.',
    });
  } else if (unavailableCount > 0 || !indicators) {
    const missing = mtf.filter((t) => !t.available).map((t) => t.timeframe).join(', ');
    gates.push({
      id: 'data_integrity',
      label: 'Market Integrity & Freshness',
      status: 'WAIT',
      required: true,
      detail: `Missing/stale closed candle data on: ${missing || 'M15'}. Defaulting to WAIT.`,
    });
  } else {
    gates.push({
      id: 'data_integrity',
      label: 'Market Integrity & Freshness',
      status: 'PASS',
      required: true,
      detail: 'Live non-OTC feed. M5, M15, M30, and H1 closed candles verified fresh.',
    });
  }

  // Gate 2: Multi-Timeframe Alignment (M5 / M15 / M30 / H1)
  if (unavailableCount > 0) {
    gates.push({
      id: 'mtf_alignment',
      label: 'MTF Alignment (M5/M15/M30/H1)',
      status: 'WAIT',
      required: true,
      detail: `${mtfAlignmentLabel} — waiting for all 4 timeframes to load fresh closed bars.`,
    });
  } else if (candidateDir === 'BUY' || candidateDir === 'SELL') {
    gates.push({
      id: 'mtf_alignment',
      label: 'MTF Alignment (M5/M15/M30/H1)',
      status: 'PASS',
      required: true,
      detail: `${mtfAlignmentLabel} — full directional agreement across M5, M15, M30, and H1.`,
    });
  } else {
    gates.push({
      id: 'mtf_alignment',
      label: 'MTF Alignment (M5/M15/M30/H1)',
      status: 'WAIT',
      required: true,
      detail: `${mtfAlignmentLabel} — all 4 timeframes must align before directional entry.`,
    });
  }

  // Gate 3: Trend & EMA 20/50/200
  if (!indicators || indicators.ema20 === null || indicators.ema50 === null) {
    gates.push({
      id: 'ema_trend',
      label: 'Trend (EMA 20 / 50 / 200)',
      status: 'WAIT',
      required: true,
      detail: 'EMA 20/50 not ready on M15 closed candles.',
    });
  } else {
    const has200 = indicators.ema200 !== null;
    const bullEma =
      indicators.lastClose > indicators.ema20 &&
      indicators.ema20 > indicators.ema50 &&
      (!has200 || indicators.ema50 > indicators.ema200!);
    const bearEma =
      indicators.lastClose < indicators.ema20 &&
      indicators.ema20 < indicators.ema50 &&
      (!has200 || indicators.ema50 < indicators.ema200!);
    if ((candidateDir === 'BUY' && bullEma) || (candidateDir === 'SELL' && bearEma)) {
      gates.push({
        id: 'ema_trend',
        label: 'Trend (EMA 20 / 50 / 200)',
        status: 'PASS',
        required: true,
        detail: `M15 EMA stack ${candidateDir === 'BUY' ? 'bullish' : 'bearish'} (20: ${indicators.ema20.toFixed(input.digits)}, 50: ${indicators.ema50.toFixed(input.digits)}${has200 ? `, 200: ${indicators.ema200!.toFixed(input.digits)}` : ''}).`,
      });
    } else if (bullEma || bearEma) {
      gates.push({
        id: 'ema_trend',
        label: 'Trend (EMA 20 / 50 / 200)',
        status: 'WAIT',
        required: true,
        detail: `M15 EMAs lean ${bullEma ? 'bullish' : 'bearish'}, awaiting MTF confirmation.`,
      });
    } else {
      gates.push({
        id: 'ema_trend',
        label: 'Trend (EMA 20 / 50 / 200)',
        status: 'FAIL',
        required: true,
        detail: `EMAs tangled or flat (20: ${indicators.ema20.toFixed(input.digits)}, 50: ${indicators.ema50.toFixed(input.digits)}${has200 ? `, 200: ${indicators.ema200!.toFixed(input.digits)}` : ', 200 pending'}).`,
      });
    }
  }

  // Gate 4: Momentum (RSI 14 + MACD 12/26/9)
  if (!indicators || indicators.rsi14 === null || indicators.macdHistogram === null) {
    gates.push({
      id: 'momentum',
      label: 'Momentum (RSI 14 + MACD)',
      status: 'WAIT',
      required: true,
      detail: 'RSI(14) or MACD(12,26,9) pending more closed M15 bars.',
    });
  } else {
    const bullMom = indicators.rsi14 >= 50 && indicators.rsi14 < 70 && indicators.macdHistogram > 0;
    const bearMom = indicators.rsi14 <= 50 && indicators.rsi14 > 30 && indicators.macdHistogram < 0;
    if ((candidateDir === 'BUY' && bullMom) || (candidateDir === 'SELL' && bearMom)) {
      gates.push({
        id: 'momentum',
        label: 'Momentum (RSI 14 + MACD)',
        status: 'PASS',
        required: true,
        detail: `RSI ${indicators.rsi14} + MACD hist ${indicators.macdHistogram >= 0 ? '+' : ''}${indicators.macdHistogram.toFixed(5)} confirm ${candidateDir}.`,
      });
    } else if (indicators.rsi14 >= 70 || indicators.rsi14 <= 30) {
      gates.push({
        id: 'momentum',
        label: 'Momentum (RSI 14 + MACD)',
        status: 'FAIL',
        required: true,
        detail: `RSI ${indicators.rsi14} is ${indicators.rsi14 >= 70 ? 'overbought' : 'oversold'} — avoid chasing stretched price.`,
      });
    } else {
      gates.push({
        id: 'momentum',
        label: 'Momentum (RSI 14 + MACD)',
        status: 'WAIT',
        required: true,
        detail: `RSI ${indicators.rsi14} / MACD hist ${indicators.macdHistogram.toFixed(5)} do not cleanly confirm direction.`,
      });
    }
  }

  // Gate 5: Volatility (ATR 14) & Trend Strength (ADX 14)
  let badVolatility = false;
  if (!indicators || indicators.atrPct === null || indicators.adx14 === null) {
    gates.push({
      id: 'volatility_adx',
      label: 'Volatility (ATR) & Strength (ADX)',
      status: 'WAIT',
      required: true,
      detail: 'ATR(14) or ADX(14) awaiting sufficient closed M15 history.',
    });
  } else if (indicators.atrPct < PRO_ATR_DEAD_PCT) {
    badVolatility = true;
    gates.push({
      id: 'volatility_adx',
      label: 'Volatility (ATR) & Strength (ADX)',
      status: 'FAIL',
      required: true,
      detail: `ATR ${indicators.atrPct.toFixed(3)}% is dead/flat — spread drag risk is too high.`,
    });
  } else if (indicators.atrPct > PRO_ATR_EXTREME_PCT) {
    badVolatility = true;
    gates.push({
      id: 'volatility_adx',
      label: 'Volatility (ATR) & Strength (ADX)',
      status: 'FAIL',
      required: true,
      detail: `ATR ${indicators.atrPct.toFixed(3)}% is abnormally elevated — whipsaw risk.`,
    });
  } else if (indicators.adx14 < PRO_ADX_MIN_TREND) {
    gates.push({
      id: 'volatility_adx',
      label: 'Volatility (ATR) & Strength (ADX)',
      status: 'WAIT',
      required: true,
      detail: `ADX ${indicators.adx14} < ${PRO_ADX_MIN_TREND} (weak/ranging tape) · ATR ${indicators.atrPct.toFixed(3)}%.`,
    });
  } else {
    gates.push({
      id: 'volatility_adx',
      label: 'Volatility (ATR) & Strength (ADX)',
      status: 'PASS',
      required: true,
      detail: `Healthy ATR ${indicators.atrPct.toFixed(3)}% and ADX ${indicators.adx14} (≥${PRO_ADX_MIN_TREND}).`,
    });
  }

  // Gate 6: Market Structure & S/R Room
  if (!indicators) {
    gates.push({
      id: 'structure_sr',
      label: 'Market Structure & S/R Room',
      status: 'WAIT',
      required: true,
      detail: 'Market structure unavailable.',
    });
  } else if (candidateDir === 'BUY') {
    const roomOk =
      indicators.resistanceDistancePct === null || indicators.resistanceDistancePct >= PRO_SR_MIN_DISTANCE_PCT;
    if (roomOk && indicators.structureLabel !== 'LOWER_LH' && indicators.structureLabel !== 'BREAKOUT_DOWN') {
      gates.push({
        id: 'structure_sr',
        label: 'Market Structure & S/R Room',
        status: 'PASS',
        required: true,
        detail: `Structure ${indicators.structureLabel.replace('_', ' ')} with ${indicators.resistanceDistancePct?.toFixed(2) ?? 'open'}% room to resistance.`,
      });
    } else {
      gates.push({
        id: 'structure_sr',
        label: 'Market Structure & S/R Room',
        status: 'WAIT',
        required: true,
        detail: `Too close to resistance (${indicators.resistance?.toFixed(input.digits) ?? 'n/a'}, ${indicators.resistanceDistancePct?.toFixed(2) ?? '0'}% room) or structure opposes BUY.`,
      });
    }
  } else if (candidateDir === 'SELL') {
    const roomOk =
      indicators.supportDistancePct === null || indicators.supportDistancePct >= PRO_SR_MIN_DISTANCE_PCT;
    if (roomOk && indicators.structureLabel !== 'HIGHER_HL' && indicators.structureLabel !== 'BREAKOUT_UP') {
      gates.push({
        id: 'structure_sr',
        label: 'Market Structure & S/R Room',
        status: 'PASS',
        required: true,
        detail: `Structure ${indicators.structureLabel.replace('_', ' ')} with ${indicators.supportDistancePct?.toFixed(2) ?? 'open'}% room to support.`,
      });
    } else {
      gates.push({
        id: 'structure_sr',
        label: 'Market Structure & S/R Room',
        status: 'WAIT',
        required: true,
        detail: `Too close to support (${indicators.support?.toFixed(input.digits) ?? 'n/a'}, ${indicators.supportDistancePct?.toFixed(2) ?? '0'}% room) or structure opposes SELL.`,
      });
    }
  } else {
    gates.push({
      id: 'structure_sr',
      label: 'Market Structure & S/R Room',
      status: 'WAIT',
      required: true,
      detail: `Structure: ${indicators.structureLabel.replace('_', ' ')} · S: ${indicators.support?.toFixed(input.digits) ?? '—'} · R: ${indicators.resistance?.toFixed(input.digits) ?? '—'}.`,
    });
  }

  // Gate 7: Economic Calendar Blackout (±30 min HIGH impact)
  if (input.newsBlocked) {
    const evtText = input.nearestEvent
      ? `${input.nearestEvent.currency} ${input.nearestEvent.title} (${formatHalifaxDateTime(input.nearestEvent.time)})`
      : 'HIGH impact release within 30 minutes';
    gates.push({
      id: 'news_blackout',
      label: 'Economic Calendar Blackout',
      status: 'FAIL',
      required: true,
      detail: `BLOCKED — ${evtText}.`,
    });
  } else {
    gates.push({
      id: 'news_blackout',
      label: 'Economic Calendar Blackout',
      status: 'PASS',
      required: true,
      detail: 'No HIGH impact economic event within 30 minutes.',
    });
  }

  // Gate 8: Risk & Horizon Framing (flat 1R, no Martingale, invalidation level)
  let invalidationLevel: number | null = null;
  let invalidationRule = 'No directional entry — wait for a clean M15 close meeting all 8 gates.';
  if (indicators && candidateDir === 'BUY') {
    const atrBuf = (indicators.atr14 ?? 0) * 1.2;
    invalidationLevel = roundTo(
      indicators.support !== null ? Math.min(indicators.support, indicators.lastClose - atrBuf) : indicators.lastClose - atrBuf,
      input.digits,
    );
    invalidationRule = `Cancel BUY if price closes below ${invalidationLevel.toFixed(input.digits)} before entry open (${formatHalifaxDateTime(windowTimes.scheduledEntryIso)}), or if M5 flips bearish.`;
  } else if (indicators && candidateDir === 'SELL') {
    const atrBuf = (indicators.atr14 ?? 0) * 1.2;
    invalidationLevel = roundTo(
      indicators.resistance !== null ? Math.max(indicators.resistance, indicators.lastClose + atrBuf) : indicators.lastClose + atrBuf,
      input.digits,
    );
    invalidationRule = `Cancel SELL if price closes above ${invalidationLevel.toFixed(input.digits)} before entry open (${formatHalifaxDateTime(windowTimes.scheduledEntryIso)}), or if M5 flips bullish.`;
  }

  const riskFraming: ProRiskFraming = {
    positionSizeCapNote: 'Max 0.5% account equity risk per trade (flat 1R). Verify live spread & commission on your broker (e.g. Exness) first.',
    invalidationLevel,
    invalidationRule,
    expiryHorizonLabel: 'M15 candle open → M15 candle close (check +3s after close). Avoid S3–S30 expiries.',
    martingaleWarning: 'Strictly forbidden: never double or chase a loss as a recovery step.',
  };

  gates.push({
    id: 'risk_framing',
    label: 'Risk & Horizon Framing',
    status: otc ? 'FAIL' : 'PASS',
    required: true,
    detail: otc
      ? 'OTC risk unsuitable — position sizing cannot normalize synthetic broker feeds.'
      : 'Flat 0.5% risk cap, invalidation level, and M15 horizon defined (no Martingale).',
  });

  const scorePassed = gates.filter((g) => g.status === 'PASS').length;
  const scoreTotal = gates.length;
  const allPassed = gates.every((g) => g.status === 'PASS');

  // Permanent Decision Hierarchy
  let decision: ProDecision = 'WAIT';
  let strengthLabel: ProSignalRecord['strengthLabel'] = 'WEAK';
  let summaryReason = 'Confirmation incomplete — wait for next M15 close.';

  if (otc) {
    decision = 'NO TRADE TODAY';
    strengthLabel = 'BLOCKED';
    summaryReason = 'Broker OTC feed (_otc) is synthetic and non-authoritative. Trade real live markets only.';
  } else if (input.newsBlocked) {
    decision = 'NO TRADE TODAY';
    strengthLabel = 'BLOCKED';
    summaryReason = `High-impact news blackout (${input.nearestEvent?.currency ?? 'USD'} ${input.nearestEvent?.title ?? 'event'}) within 30 minutes.`;
  } else if (badVolatility) {
    decision = 'NO TRADE TODAY';
    strengthLabel = 'BLOCKED';
    summaryReason =
      indicators && indicators.atrPct !== null && indicators.atrPct < PRO_ATR_DEAD_PCT
        ? `Volatility is dead/flat (ATR ${indicators.atrPct.toFixed(3)}%) — poor spread-to-range conditions.`
        : `Volatility is extreme (ATR ${indicators?.atrPct?.toFixed(3) ?? 'n/a'}%) — unsuitable conditions.`;
  } else if (allPassed && candidateDir === 'BUY') {
    decision = 'BUY';
    strengthLabel = (indicators?.adx14 ?? 0) >= 28 ? 'STRONG' : 'MODERATE';
    summaryReason = `All 8/8 gates passed bullish (${mtfAlignmentLabel}, ADX ${indicators?.adx14}, RSI ${indicators?.rsi14}). Pre-alert ready for ${formatHalifaxDateTime(windowTimes.scheduledEntryIso)} open.`;
  } else if (allPassed && candidateDir === 'SELL') {
    decision = 'SELL';
    strengthLabel = (indicators?.adx14 ?? 0) >= 28 ? 'STRONG' : 'MODERATE';
    summaryReason = `All 8/8 gates passed bearish (${mtfAlignmentLabel}, ADX ${indicators?.adx14}, RSI ${indicators?.rsi14}). Pre-alert ready for ${formatHalifaxDateTime(windowTimes.scheduledEntryIso)} open.`;
  } else {
    decision = 'WAIT';
    strengthLabel = scorePassed >= 6 ? 'MODERATE' : 'WEAK';
    const blockers = gates
      .filter((g) => g.status !== 'PASS')
      .map((g) => g.label)
      .slice(0, 3)
      .join(', ');
    summaryReason = `${scorePassed}/${scoreTotal} gates passed — WAIT. Unmet: ${blockers}.`;
  }

  return {
    id: input.id,
    symbol: input.symbol,
    displayName: input.displayName,
    category: input.category,
    digits: input.digits,
    isFx,
    isOtc: otc,
    marketSourceLabel: otc ? 'BROKER OTC (HIGH RISK)' : 'LIVE MARKET',
    dataProxyNote: input.dataProxyNote,
    timeframe: 'M15',
    stage: 'PENDING',
    decision,
    scorePassed,
    scoreTotal,
    strengthLabel,
    summaryReason,
    indicators,
    mtf,
    mtfAlignmentLabel,
    gates,
    riskFraming,
    warnings,
    createdAtIso: new Date(nowMs).toISOString(),
    earlyAlertTargetIso: windowTimes.earlyAlertTargetIso,
    scheduledEntryIso: windowTimes.scheduledEntryIso,
    outcomeCheckIso: windowTimes.outcomeCheckIso,
    entryPrice: null,
    entryLockedAtIso: null,
    exitPrice: null,
    verifiedAtIso: null,
    result: null,
    movePrice: null,
    movePips: null,
    movePct: null,
    postMortemNote: null,
    auditSource: input.auditSource ?? 'AUTO_PREALERT',
  };
}

/**
 * Strict Stage 3 Outcome Grading:
 *  - SELL: exit < entry => WIN | exit > entry => LOSS | equal => DRAW
 *  - BUY:  exit > entry => WIN | exit < entry => LOSS | equal => DRAW
 */
export function gradeProSignalOutcome(params: {
  decision: 'BUY' | 'SELL';
  symbol: string;
  digits: number;
  entryPrice: number;
  exitPrice: number;
  rsi14AtEntry?: number | null;
  adx14AtEntry?: number | null;
}): {
  result: ProResult;
  movePrice: number;
  movePips: number | null;
  movePct: number;
  postMortemNote: string;
} {
  const { decision, symbol, digits, entryPrice, exitPrice } = params;
  const movePrice = roundTo(exitPrice - entryPrice, digits);
  const pipSize = getPipSizeForSymbol(symbol);
  const movePips = pipSize !== null ? roundTo(movePrice / pipSize, 1) : null;
  const movePct = entryPrice > 0 ? roundTo((movePrice / entryPrice) * 100, 3) : 0;

  let result: ProResult = 'DRAW';
  if (decision === 'BUY') {
    if (exitPrice > entryPrice) result = 'WIN';
    else if (exitPrice < entryPrice) result = 'LOSS';
  } else {
    if (exitPrice < entryPrice) result = 'WIN';
    else if (exitPrice > entryPrice) result = 'LOSS';
  }

  const moveDesc =
    movePips !== null
      ? `${movePips >= 0 ? '+' : ''}${movePips.toFixed(1)} pips (${movePct >= 0 ? '+' : ''}${movePct.toFixed(3)}%)`
      : `${movePct >= 0 ? '+' : ''}${movePct.toFixed(3)}%`;

  let postMortemNote: string;
  if (result === 'WIN') {
    postMortemNote = `${decision} followed MTF momentum through M15 close (${moveDesc}). Flat 1R disciplined win; no recovery sizing used.`;
  } else if (result === 'LOSS') {
    const adxHint =
      typeof params.adx14AtEntry === 'number' && params.adx14AtEntry < 25
        ? ` Moderate trend strength (ADX ${params.adx14AtEntry}) left room for reversal.`
        : '';
    postMortemNote = `Price reversed against ${decision} during the M15 window (${moveDesc}).${adxHint} Recorded permanently — do NOT Martingale.`;
  } else {
    postMortemNote = `Candle closed flat at entry price (${entryPrice.toFixed(digits)} → ${exitPrice.toFixed(digits)}). Graded DRAW (excluded from win-rate denominator).`;
  }

  return {
    result,
    movePrice,
    movePips,
    movePct,
    postMortemNote,
  };
}

/**
 * Cumulative immutable audit stats in flat 1R units (never counts Martingale recoveries).
 * All WAIT / NO TRADE TODAY / PENDING / LOCKED / LOSS records remain preserved.
 */
export function computeAuditStats(records: ProSignalRecord[]): ProAuditStats {
  let wins = 0;
  let losses = 0;
  let draws = 0;
  let pendingCount = 0;
  let lockedCount = 0;
  let waitCount = 0;
  let noTradeCount = 0;

  // Sort oldest -> newest strictly for accurate equity curve & max drawdown
  const chronological = records
    .slice()
    .sort((a, b) => Date.parse(a.createdAtIso) - Date.parse(b.createdAtIso));

  let equityR = 0;
  let peakR = 0;
  let maxDrawdownR = 0;

  for (const r of chronological) {
    if (r.decision === 'WAIT') {
      waitCount += 1;
      continue;
    }
    if (r.decision === 'NO TRADE TODAY') {
      noTradeCount += 1;
      continue;
    }
    if (r.stage === 'PENDING') {
      pendingCount += 1;
      continue;
    }
    if (r.stage === 'LOCKED') {
      lockedCount += 1;
      continue;
    }
    if (r.result === 'WIN') {
      wins += 1;
      equityR += 1;
    } else if (r.result === 'LOSS') {
      losses += 1;
      equityR -= 1;
    } else if (r.result === 'DRAW') {
      draws += 1;
    }
    if (equityR > peakR) peakR = equityR;
    const dd = peakR - equityR;
    if (dd > maxDrawdownR) maxDrawdownR = dd;
  }

  const resolvedCount = wins + losses;
  const winRatePct = resolvedCount > 0 ? roundTo((wins / resolvedCount) * 100, 1) : null;
  const currentDrawdownR = Math.max(0, peakR - equityR);

  return {
    totalRecords: records.length,
    wins,
    losses,
    draws,
    pendingCount,
    lockedCount,
    waitCount,
    noTradeCount,
    resolvedCount,
    winRatePct,
    netR: equityR,
    maxDrawdownR,
    currentDrawdownR,
    modelNote: 'Flat 1R per verified directional signal · Zero Martingale · All WAIT/NO TRADE/LOSS records kept.',
  };
}

/**
 * Exact formatted Alert string matching the ATLAS PRO specification.
 */
export function formatProAlertText(rec: ProSignalRecord): string {
  const gateLines = rec.gates.map((g) => {
    const icon = g.status === 'PASS' ? '✓' : g.status === 'FAIL' ? '✗' : '⏳';
    return `  ${icon} ${g.label}: ${g.detail}`;
  });
  return [
    `ATLAS PRO ALERT (${rec.stage})`,
    `Asset/Market: ${rec.symbol} (${rec.marketSourceLabel})`,
    `Timeframe: ${rec.timeframe} · MTF: ${rec.mtfAlignmentLabel}`,
    `Decision: ${rec.decision} (${rec.scorePassed}/${rec.scoreTotal} gates · ${rec.strengthLabel})`,
    `Gate Checklist:`,
    ...gateLines,
    `Entry Time: ${formatHalifaxDateTime(rec.scheduledEntryIso)}`,
    `Check Time: ${formatHalifaxDateTime(rec.outcomeCheckIso)} (+3s after close)`,
    `Invalidation: ${rec.riskFraming.invalidationRule}`,
    `Status: ${rec.stage}`,
  ].join('\n');
}

/**
 * Exact formatted Verification string matching the ATLAS PRO specification.
 */
export function formatProVerificationText(
  rec: ProSignalRecord,
  stats: ProAuditStats,
): string {
  const badge =
    rec.result === 'WIN' ? 'WIN ✅' : rec.result === 'LOSS' ? 'LOSS ❌' : rec.result === 'DRAW' ? 'DRAW ➖' : rec.stage;
  const moveStr =
    rec.movePips !== null
      ? `${rec.movePips >= 0 ? '+' : ''}${rec.movePips.toFixed(1)} pips (${rec.movePct?.toFixed(3) ?? '0'}%)`
      : `${rec.movePct?.toFixed(3) ?? '0'}%`;
  return [
    `ATLAS PRO VERIFICATION`,
    `Asset: ${rec.symbol} (${rec.timeframe} ${rec.decision})`,
    `Result: ${badge}`,
    `Entry → Exit: ${rec.entryPrice?.toFixed(rec.digits) ?? '—'} → ${rec.exitPrice?.toFixed(rec.digits) ?? '—'}`,
    `Move: ${moveStr}`,
    `Post-Mortem Note: ${rec.postMortemNote ?? 'Pending close verification.'}`,
    `Running Record: ${stats.wins}W / ${stats.losses}L / ${stats.draws}D (${stats.winRatePct !== null ? `${stats.winRatePct}%` : 'n/a'}) · Max DD: ${stats.maxDrawdownR}R`,
  ].join('\n');
}

export function getTfBarMs(tf: ProTimeframeKey): number {
  return TF_BAR_MS[tf];
}
