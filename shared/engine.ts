import { getNyFxTradingDayKey, isAsianSessionNy } from './time.ts';
import type {
  ActiveSignal,
  BiasDirection,
  Candle,
  ChecklistItem,
  DecisionState,
  EconomicEvent,
  FvgZone,
  LiquidityLevel,
  MarketSnapshotPayload,
  RiskCalculation,
  RiskConfig,
  RiskUsageState,
  SignalEvaluation,
  StructureShiftInfo,
  SweepInfo,
  SwingPoint,
  SymbolSpec,
  TimeframeBias,
} from './types.ts';

export const ATLAS_RULE_VERSION = 'v1.0.0';
export const EURUSD_PIP_SIZE = 0.0001;
export const DEFAULT_STALE_MINUTES = 12;
export const CALENDAR_STALE_MINUTES = 60;
export const USDCAD_STALE_MINUTES = 120;
export const NEWS_BLACKOUT_MINUTES = 30;
export const MIN_SWEEP_PIPS = 1.0;
export const MAX_RECLAIM_CANDLES = 3;
export const MAX_SHIFT_CANDLES = 12;
export const MIN_FVG_PIPS = 2.0;
export const MAX_ENTRY_SLIPPAGE_PIPS = 1.0;
export const STOP_BUFFER_PIPS = 2.0;
export const MIN_RR_RATIO = 2.0;
export const SIGNAL_EXPIRY_CANDLES = 12;
export const MAX_COST_SHARE_OF_STOP = 0.10; // 10%
export const PRICE_LABEL = 'Indicative, check your broker' as const;

export const EURUSD_SYMBOL_SPEC: SymbolSpec = {
  symbol: 'EURUSD',
  digits: 5,
  point: 0.00001,
  pipSize: EURUSD_PIP_SIZE,
  volumeMin: null,
  volumeStep: null,
  volumeMax: 100,
};

export const DEFAULT_RISK_CONFIG: RiskConfig = {
  accountBalanceCad: 10000,
  riskPct: 0.5,
  assumedSpreadPips: null,
  commissionPips: null,
  maxTradesPerDay: 2,
  maxConsecutiveLosses: 2,
  maxDailyLossPct: 1.0,
  maxWeeklyLossPct: 3.0,
  volumeMin: null,
  volumeStep: null,
};

/**
 * Checks whether the user has explicitly entered all 4 required broker parameters.
 */
export function areBrokerInputsComplete(config: {
  assumedSpreadPips: number | null;
  commissionPips: number | null;
  volumeMin: number | null;
  volumeStep: number | null;
}): boolean {
  return (
    typeof config.assumedSpreadPips === 'number' &&
    Number.isFinite(config.assumedSpreadPips) &&
    config.assumedSpreadPips >= 0 &&
    typeof config.commissionPips === 'number' &&
    Number.isFinite(config.commissionPips) &&
    config.commissionPips >= 0 &&
    typeof config.volumeMin === 'number' &&
    Number.isFinite(config.volumeMin) &&
    config.volumeMin > 0 &&
    typeof config.volumeStep === 'number' &&
    Number.isFinite(config.volumeStep) &&
    config.volumeStep > 0
  );
}

export const DEFAULT_RISK_USAGE: RiskUsageState = {
  tradesToday: 0,
  consecutiveLosses: 0,
  dailyLossPct: 0,
  weeklyLossPct: 0,
};

/** Exact pip conversion rounded to 0.01 pip precision to avoid float drift. */
export function priceDiffToPips(diff: number, pipSize = EURUSD_PIP_SIZE): number {
  return Math.round((diff / pipSize) * 100) / 100;
}

export function roundPrice(price: number, digits = 5): number {
  const factor = Math.pow(10, digits);
  return Math.round(price * factor) / factor;
}

/** Returns strictly closed candles sorted ascending by time. */
export function getClosedCandles(candles: Candle[]): Candle[] {
  return candles
    .filter((c) => c.closed === true)
    .slice()
    .sort((a, b) => a.time - b.time);
}

/**
 * Aggregates strictly closed 5M candles into completed UTC-aligned buckets
 * (e.g. 15M = 900_000ms, 1H = 3_600_000ms, 4H = 14_400_000ms).
 * Never emits an incomplete bucket whose closeTime > nowMs.
 */
export function aggregate5MCandles(
  candles5M: Candle[],
  periodMs: number,
  nowMs: number,
): Candle[] {
  const closed = getClosedCandles(candles5M);
  const buckets = new Map<number, Candle[]>();
  const expectedBars = Math.max(1, Math.round(periodMs / (5 * 60 * 1000)));

  for (const c of closed) {
    const bucketStart = Math.floor(c.time / periodMs) * periodMs;
    const group = buckets.get(bucketStart) ?? [];
    group.push(c);
    buckets.set(bucketStart, group);
  }

  const aggregated: Candle[] = [];
  const sortedStarts = Array.from(buckets.keys()).sort((a, b) => a - b);

  for (const start of sortedStarts) {
    const group = buckets.get(start) ?? [];
    if (group.length === 0) continue;
    const closeTime = start + periodMs;
    if (closeTime > nowMs) continue;
    // Require at least half the expected 5M bars so weekend/gap stubs do not distort swings
    if (expectedBars > 1 && group.length < Math.ceil(expectedBars * 0.5)) continue;

    aggregated.push({
      time: start,
      closeTime,
      open: group[0].open,
      high: Math.max(...group.map((g) => g.high)),
      low: Math.min(...group.map((g) => g.low)),
      close: group[group.length - 1].close,
      closed: true,
    });
  }

  return aggregated;
}

/**
 * Detects swing highs and lows using closed candles only.
 * A swing high/low must strictly exceed the 2 candles on EACH side.
 */
export function detectSwings(candles: Candle[]): {
  highs: SwingPoint[];
  lows: SwingPoint[];
} {
  const closed = getClosedCandles(candles);
  const highs: SwingPoint[] = [];
  const lows: SwingPoint[] = [];

  for (let i = 2; i < closed.length - 2; i += 1) {
    const c = closed[i];
    const isSwingHigh =
      c.high > closed[i - 2].high &&
      c.high > closed[i - 1].high &&
      c.high > closed[i + 1].high &&
      c.high > closed[i + 2].high;

    const isSwingLow =
      c.low < closed[i - 2].low &&
      c.low < closed[i - 1].low &&
      c.low < closed[i + 1].low &&
      c.low < closed[i + 2].low;

    if (isSwingHigh) {
      highs.push({
        index: i,
        time: c.time,
        closeTime: c.closeTime,
        price: c.high,
        type: 'high',
      });
    }
    if (isSwingLow) {
      lows.push({
        index: i,
        time: c.time,
        closeTime: c.closeTime,
        price: c.low,
        type: 'low',
      });
    }
  }

  return { highs, lows };
}

/**
 * BUY bias: latest two swing highs are higher AND latest two swing lows are higher.
 * SELL bias: latest two swing highs are lower AND latest two swing lows are lower.
 */
export function evaluateTimeframeBias(
  timeframe: '1H' | '4H',
  candles: Candle[],
): TimeframeBias {
  const { highs, lows } = detectSwings(candles);
  const lastHighs = highs.slice(-2);
  const lastLows = lows.slice(-2);

  if (lastHighs.length < 2 || lastLows.length < 2) {
    return {
      timeframe,
      direction: 'NEUTRAL',
      lastHighs,
      lastLows,
      reason: `Insufficient confirmed ${timeframe} swing points (need 2 highs and 2 lows).`,
    };
  }

  const hh = lastHighs[1].price > lastHighs[0].price;
  const hl = lastLows[1].price > lastLows[0].price;
  const lh = lastHighs[1].price < lastHighs[0].price;
  const ll = lastLows[1].price < lastLows[0].price;

  if (hh && hl) {
    return {
      timeframe,
      direction: 'BUY',
      lastHighs,
      lastLows,
      reason: `Higher high (${lastHighs[1].price.toFixed(5)} > ${lastHighs[0].price.toFixed(5)}) and higher low (${lastLows[1].price.toFixed(5)} > ${lastLows[0].price.toFixed(5)}).`,
    };
  }

  if (lh && ll) {
    return {
      timeframe,
      direction: 'SELL',
      lastHighs,
      lastLows,
      reason: `Lower high (${lastHighs[1].price.toFixed(5)} < ${lastHighs[0].price.toFixed(5)}) and lower low (${lastLows[1].price.toFixed(5)} < ${lastLows[0].price.toFixed(5)}).`,
    };
  }

  return {
    timeframe,
    direction: 'NEUTRAL',
    lastHighs,
    lastLows,
    reason: `Mixed ${timeframe} swing structure (${hh ? 'HH' : lh ? 'LH' : 'EQH'} / ${hl ? 'HL' : ll ? 'LL' : 'EQL'}).`,
  };
}

/**
 * Computes liquidity levels using closed candles:
 * - Previous Day High / Low (FX day ends 5:00 PM America/New_York)
 * - Asian Range High / Low (7:00 PM to 2:00 AM America/New_York)
 * - Latest confirmed 15M swing high / low
 */
export function computeLiquidityLevels(
  candles15M: Candle[],
  candles5M: Candle[],
  nowMs: number,
): LiquidityLevel[] {
  const levels: LiquidityLevel[] = [];
  const closed15M = getClosedCandles(candles15M);
  const closed5M = getClosedCandles(candles5M);
  const sourceForSessions = closed15M.length >= 10 ? closed15M : closed5M;

  const currentDayKey = getNyFxTradingDayKey(nowMs);
  const dayBuckets = new Map<string, Candle[]>();
  for (const c of sourceForSessions) {
    const key = getNyFxTradingDayKey(c.time);
    const bucket = dayBuckets.get(key) ?? [];
    bucket.push(c);
    dayBuckets.set(key, bucket);
  }

  const prevDayKeys = Array.from(dayBuckets.keys())
    .filter((k) => k < currentDayKey)
    .sort();
  if (prevDayKeys.length > 0) {
    const prevKey = prevDayKeys[prevDayKeys.length - 1];
    const prevCandles = dayBuckets.get(prevKey) ?? [];
    if (prevCandles.length > 0) {
      let pdh = prevCandles[0];
      let pdl = prevCandles[0];
      for (const c of prevCandles) {
        if (c.high > pdh.high) pdh = c;
        if (c.low < pdl.low) pdl = c;
      }
      levels.push({
        kind: 'PDL',
        label: 'Previous Day Low',
        price: pdl.low,
        side: 'sell_side',
        time: pdl.time,
      });
      levels.push({
        kind: 'PDH',
        label: 'Previous Day High',
        price: pdh.high,
        side: 'buy_side',
        time: pdh.time,
      });
    }
  }

  // Asian range for the current FX trading day (7 PM to 2 AM NY)
  const asianCandidates = (dayBuckets.get(currentDayKey) ?? []).filter((c) =>
    isAsianSessionNy(c.time),
  );
  if (asianCandidates.length > 0) {
    let asianHigh = asianCandidates[0];
    let asianLow = asianCandidates[0];
    for (const c of asianCandidates) {
      if (c.high > asianHigh.high) asianHigh = c;
      if (c.low < asianLow.low) asianLow = c;
    }
    levels.push({
      kind: 'ASIAN_LOW',
      label: 'Asian Range Low',
      price: asianLow.low,
      side: 'sell_side',
      time: asianLow.time,
    });
    levels.push({
      kind: 'ASIAN_HIGH',
      label: 'Asian Range High',
      price: asianHigh.high,
      side: 'buy_side',
      time: asianHigh.time,
    });
  }

  // Latest confirmed 15M swing high and low
  const swings15M = detectSwings(closed15M);
  if (swings15M.lows.length > 0) {
    const latestLow = swings15M.lows[swings15M.lows.length - 1];
    levels.push({
      kind: 'SWING_15M_LOW',
      label: '15M Swing Low',
      price: latestLow.price,
      side: 'sell_side',
      time: latestLow.time,
    });
  }
  if (swings15M.highs.length > 0) {
    const latestHigh = swings15M.highs[swings15M.highs.length - 1];
    levels.push({
      kind: 'SWING_15M_HIGH',
      label: '15M Swing High',
      price: latestHigh.price,
      side: 'buy_side',
      time: latestHigh.time,
    });
  }

  return levels;
}

/**
 * Finds the most recent valid liquidity sweep and reclaim within 3 closed 5M candles.
 * Sweep depth must be >= 1.0 pip beyond the liquidity level.
 */
export function findLiquiditySweep(
  candles5M: Candle[],
  direction: 'BUY' | 'SELL',
  liquidityLevels: LiquidityLevel[],
  pipSize = EURUSD_PIP_SIZE,
): SweepInfo | null {
  const closed = getClosedCandles(candles5M);
  const relevantSide = direction === 'BUY' ? 'sell_side' : 'buy_side';
  const levels = liquidityLevels.filter((l) => l.side === relevantSide);

  if (levels.length === 0 || closed.length < 5) return null;

  // Scan recent window from newest reclaim back so we select the latest confirmed sweep
  const minScanStart = Math.max(0, closed.length - 40);

  for (let sweepIdx = closed.length - 1; sweepIdx >= minScanStart; sweepIdx -= 1) {
    const sweepCandle = closed[sweepIdx];

    for (const level of levels) {
      // Only consider levels that formed before or at least 2 candles before the sweep
      if (level.time >= sweepCandle.time) continue;

      const depthPips =
        direction === 'BUY'
          ? priceDiffToPips(level.price - sweepCandle.low, pipSize)
          : priceDiffToPips(sweepCandle.high - level.price, pipSize);

      if (depthPips < MIN_SWEEP_PIPS) continue;

      // Anchor on the first candle that started this excursion beyond the level
      if (sweepIdx > 0) {
        const prev = closed[sweepIdx - 1];
        const prevAlreadyBeyond =
          direction === 'BUY'
            ? priceDiffToPips(level.price - prev.low, pipSize) >= MIN_SWEEP_PIPS && prev.close <= level.price
            : priceDiffToPips(prev.high - level.price, pipSize) >= MIN_SWEEP_PIPS && prev.close >= level.price;
        if (prevAlreadyBeyond) continue;
      }

      // Track the deepest extreme from sweep candle up to reclaim candle (within 3 candles)
      const maxReclaimIdx = Math.min(closed.length - 1, sweepIdx + MAX_RECLAIM_CANDLES - 1);
      let extremePrice = direction === 'BUY' ? sweepCandle.low : sweepCandle.high;

      for (let rIdx = sweepIdx; rIdx <= maxReclaimIdx; rIdx += 1) {
        const candidate = closed[rIdx];
        if (direction === 'BUY' && candidate.low < extremePrice) {
          extremePrice = candidate.low;
        }
        if (direction === 'SELL' && candidate.high > extremePrice) {
          extremePrice = candidate.high;
        }

        const reclaimed =
          direction === 'BUY'
            ? candidate.close > level.price
            : candidate.close < level.price;

        if (reclaimed) {
          const finalDepth =
            direction === 'BUY'
              ? priceDiffToPips(level.price - extremePrice, pipSize)
              : priceDiffToPips(extremePrice - level.price, pipSize);

          return {
            direction,
            liquidity: level,
            sweepIndex: sweepIdx,
            sweepTime: sweepCandle.time,
            sweepPrice: extremePrice,
            sweepDepthPips: finalDepth,
            reclaimIndex: rIdx,
            reclaimTime: candidate.time,
            reclaimClose: candidate.close,
            candlesToReclaim: rIdx - sweepIdx + 1,
          };
        }
      }
    }
  }

  return null;
}

/**
 * Checks for a 5M close beyond the latest swing high/low prior to the sweep,
 * occurring within 12 closed candles of the reclaim.
 */
export function findStructureShift(
  candles5M: Candle[],
  sweep: SweepInfo,
): StructureShiftInfo | null {
  const closed = getClosedCandles(candles5M);
  const swings = detectSwings(closed);
  const targetSwings = sweep.direction === 'BUY' ? swings.highs : swings.lows;

  // Latest confirmed swing BEFORE the sweep candle
  const priorSwings = targetSwings.filter((s) => s.index < sweep.sweepIndex);
  if (priorSwings.length === 0) return null;

  const refSwing = priorSwings[priorSwings.length - 1];
  const maxShiftIdx = Math.min(closed.length - 1, sweep.reclaimIndex + MAX_SHIFT_CANDLES);

  for (let i = sweep.reclaimIndex; i <= maxShiftIdx; i += 1) {
    const c = closed[i];
    const broke =
      sweep.direction === 'BUY'
        ? c.close > refSwing.price
        : c.close < refSwing.price;

    if (broke) {
      return {
        direction: sweep.direction,
        brokenSwingPrice: refSwing.price,
        brokenSwingTime: refSwing.time,
        shiftIndex: i,
        shiftTime: c.time,
        shiftClose: c.close,
        candlesAfterReclaim: i - sweep.reclaimIndex,
      };
    }
  }

  return null;
}

/**
 * Detects a Fair Value Gap (FVG) of 2+ pips from the displacement leg around the shift.
 * BUY: candle[i].low - candle[i-2].high >= 2.0 pips
 * SELL: candle[i-2].low - candle[i].high >= 2.0 pips
 */
export function findFairValueGap(
  candles5M: Candle[],
  direction: 'BUY' | 'SELL',
  startSearchIndex: number,
  pipSize = EURUSD_PIP_SIZE,
): FvgZone | null {
  const closed = getClosedCandles(candles5M);
  const begin = Math.max(2, startSearchIndex);

  for (let i = begin; i < closed.length; i += 1) {
    const c1 = closed[i - 2];
    const c3 = closed[i];

    if (direction === 'BUY') {
      const gapPips = priceDiffToPips(c3.low - c1.high, pipSize);
      if (gapPips >= MIN_FVG_PIPS) {
        return {
          direction: 'BUY',
          startIndex: i - 2,
          endIndex: i,
          startTime: c1.time,
          endTime: c3.time,
          lower: c1.high,
          upper: c3.low,
          midpoint: roundPrice((c1.high + c3.low) / 2, 5),
          sizePips: gapPips,
        };
      }
    } else {
      const gapPips = priceDiffToPips(c1.low - c3.high, pipSize);
      if (gapPips >= MIN_FVG_PIPS) {
        return {
          direction: 'SELL',
          startIndex: i - 2,
          endIndex: i,
          startTime: c1.time,
          endTime: c3.time,
          lower: c3.high,
          upper: c1.low,
          midpoint: roundPrice((c1.low + c3.high) / 2, 5),
          sizePips: gapPips,
        };
      }
    }
  }

  return null;
}

/**
 * Checks high-impact EUR or USD news within ±30 minutes of current time.
 */
export function findNearbyHighImpactNews(
  events: EconomicEvent[],
  nowMs: number,
  windowMinutes = NEWS_BLACKOUT_MINUTES,
): EconomicEvent | null {
  let closest: { event: EconomicEvent; deltaMs: number } | null = null;
  const maxDeltaMs = windowMinutes * 60 * 1000;

  for (const event of events) {
    if (event.impact !== 'HIGH') continue;
    if (event.currency !== 'EUR' && event.currency !== 'USD') continue;
    const eventMs = new Date(event.time).getTime();
    if (Number.isNaN(eventMs)) continue;
    const deltaMs = Math.abs(eventMs - nowMs);
    if (deltaMs <= maxDeltaMs) {
      if (!closest || deltaMs < closest.deltaMs) {
        closest = { event, deltaMs };
      }
    }
  }

  return closest?.event ?? null;
}

/**
 * CAD Lot Calculation (strictly rounded DOWN to broker volume step):
 * Lots = CAD risk / (stop pips including costs * 10 * USDCAD)
 */
export function calculateCadRisk(params: {
  accountBalanceCad: number;
  riskPct: number;
  stopDistancePips: number;
  spreadPips: number;
  commissionPips: number;
  usdcadRate: number;
  volumeMin: number;
  volumeStep: number;
}): RiskCalculation {
  const {
    accountBalanceCad,
    riskPct,
    stopDistancePips,
    spreadPips,
    commissionPips,
    usdcadRate,
    volumeMin,
    volumeStep,
  } = params;

  const safeBalance = Math.max(0, accountBalanceCad);
  const safeRiskPct = Math.max(0, riskPct);
  const safeStop = Math.max(0, stopDistancePips);
  const safeSpread = Math.max(0, spreadPips);
  const safeComm = Math.max(0, commissionPips);
  const safeUsdcad = Math.max(0.0001, usdcadRate);
  const safeStep = volumeStep > 0 ? volumeStep : 0.01;
  const safeMin = volumeMin > 0 ? volumeMin : 0.01;

  const cadRisk = Math.round(safeBalance * (safeRiskPct / 100) * 100) / 100;
  const costPips = Math.round((safeSpread + safeComm) * 100) / 100;
  const costPctOfStop = safeStop > 0 ? Math.round((costPips / safeStop) * 10000) / 100 : 100;
  const stopPipsWithCosts = Math.round((safeStop + costPips) * 100) / 100;
  const pipValuePerLotCad = 10 * safeUsdcad;

  const denominator = stopPipsWithCosts * pipValuePerLotCad;
  const rawLots = denominator > 0 ? cadRisk / denominator : 0;

  // Round strictly DOWN to broker volumeStep (tiny epsilon handles IEEE-754 e.g. 0.2999999999)
  const stepDecimals = (() => {
    const str = String(safeStep);
    return str.includes('.') ? str.split('.')[1].length : 0;
  })();
  const flooredSteps = Math.floor(rawLots / safeStep + 1e-9);
  const lots = Number((flooredSteps * safeStep).toFixed(stepDecimals));

  if (safeStop <= 0) {
    return {
      cadRisk,
      stopDistancePips: safeStop,
      spreadPips: safeSpread,
      commissionPips: safeComm,
      costPips,
      costPctOfStop,
      stopPipsWithCosts,
      usdcadRate: safeUsdcad,
      pipValuePerLotCad,
      rawLots,
      lots: 0,
      volumeMin: safeMin,
      volumeStep: safeStep,
      skip: true,
      skipReason: 'Enter a positive stop distance in pips.',
    };
  }

  if (lots < safeMin) {
    return {
      cadRisk,
      stopDistancePips: safeStop,
      spreadPips: safeSpread,
      commissionPips: safeComm,
      costPips,
      costPctOfStop,
      stopPipsWithCosts,
      usdcadRate: safeUsdcad,
      pipValuePerLotCad,
      rawLots,
      lots: 0,
      volumeMin: safeMin,
      volumeStep: safeStep,
      skip: true,
      skipReason: `Rounded lot (${rawLots.toFixed(4)} raw) is below minimum broker lot (${safeMin}). Skip trade.`,
    };
  }

  return {
    cadRisk,
    stopDistancePips: safeStop,
    spreadPips: safeSpread,
    commissionPips: safeComm,
    costPips,
    costPctOfStop,
    stopPipsWithCosts,
    usdcadRate: safeUsdcad,
    pipValuePerLotCad,
    rawLots,
    lots,
    volumeMin: safeMin,
    volumeStep: safeStep,
    skip: false,
  };
}

/**
 * Main deterministic signal evaluator. Uses closed candles only.
 */
export function evaluateMarketSnapshot(
  snapshot: MarketSnapshotPayload,
  riskConfig: RiskConfig = DEFAULT_RISK_CONFIG,
  riskUsage: RiskUsageState = DEFAULT_RISK_USAGE,
): SignalEvaluation {
  const nowMs = new Date(snapshot.nowIso).getTime();
  const pipSize = snapshot.symbolSpec.pipSize || EURUSD_PIP_SIZE;
  const closed5M = getClosedCandles(snapshot.candles['5M'] ?? []);
  const closed15M = getClosedCandles(snapshot.candles['15M'] ?? []);
  const closed1H = getClosedCandles(snapshot.candles['1H'] ?? []);
  const closed4H = getClosedCandles(snapshot.candles['4H'] ?? []);

  const lastCandle = closed5M.length > 0 ? closed5M[closed5M.length - 1] : null;
  const lastDataMs = snapshot.lastUpdatedIso
    ? new Date(snapshot.lastUpdatedIso).getTime()
    : lastCandle?.closeTime ?? null;
  const dataAgeMinutes =
    lastDataMs !== null && !Number.isNaN(lastDataMs)
      ? Math.max(0, Math.round(((nowMs - lastDataMs) / 60000) * 10) / 10)
      : null;

  const calendarLastMs = snapshot.calendarLastUpdatedIso
    ? new Date(snapshot.calendarLastUpdatedIso).getTime()
    : null;
  const calendarAgeMinutes =
    calendarLastMs !== null && !Number.isNaN(calendarLastMs)
      ? Math.max(0, Math.round(((nowMs - calendarLastMs) / 60000) * 10) / 10)
      : null;
  const calendarStale =
    !snapshot.calendarHealthy ||
    calendarLastMs === null ||
    Number.isNaN(calendarLastMs) ||
    (calendarAgeMinutes !== null && calendarAgeMinutes > CALENDAR_STALE_MINUTES);

  const usdcadLastMs = snapshot.usdcadLastUpdatedIso
    ? new Date(snapshot.usdcadLastUpdatedIso).getTime()
    : null;
  const usdcadAgeMinutes =
    usdcadLastMs !== null && !Number.isNaN(usdcadLastMs)
      ? Math.max(0, Math.round(((nowMs - usdcadLastMs) / 60000) * 10) / 10)
      : null;
  const usdcadUnavailable =
    snapshot.usdcadRate === null ||
    !Number.isFinite(snapshot.usdcadRate) ||
    snapshot.usdcadRate <= 0 ||
    (usdcadAgeMinutes !== null && usdcadAgeMinutes > USDCAD_STALE_MINUTES);

  const pricesMissing =
    !snapshot.feedHealthy ||
    closed5M.length < 10 ||
    closed15M.length < 5 ||
    closed1H.length < 5 ||
    closed4H.length < 5 ||
    lastDataMs === null ||
    Number.isNaN(lastDataMs);

  const pricesStale = dataAgeMinutes !== null && dataAgeMinutes > DEFAULT_STALE_MINUTES;

  const dataStatus: 'OK' | 'STALE' | 'UNAVAILABLE' =
    pricesMissing || calendarStale || usdcadUnavailable
      ? 'UNAVAILABLE'
      : pricesStale
        ? 'STALE'
        : 'OK';

  const effectiveSpread = riskConfig.assumedSpreadPips ?? snapshot.spreadPips;
  const effectiveComm = riskConfig.commissionPips ?? snapshot.commissionPips;
  const effectiveVolMin = riskConfig.volumeMin ?? snapshot.symbolSpec.volumeMin;
  const effectiveVolStep = riskConfig.volumeStep ?? snapshot.symbolSpec.volumeStep;
  const brokerInputsComplete = areBrokerInputsComplete({
    assumedSpreadPips: effectiveSpread,
    commissionPips: effectiveComm,
    volumeMin: effectiveVolMin,
    volumeStep: effectiveVolStep,
  });

  const bias1H = evaluateTimeframeBias('1H', closed1H);
  const bias4H = evaluateTimeframeBias('4H', closed4H);
  const liquidityLevels = computeLiquidityLevels(closed15M, closed5M, nowMs);
  const nearestHighImpactEvent = findNearbyHighImpactNews(snapshot.events, nowMs);
  const newsBlocked = nearestHighImpactEvent !== null;

  const rejectionReasons: string[] = [];
  const checklist: ChecklistItem[] = [];

  // 1. Data freshness (prices + USD/CAD + economic calendar)
  if (dataStatus === 'UNAVAILABLE') {
    const issues: string[] = [];
    if (pricesMissing) {
      issues.push(snapshot.pricesError || 'EUR/USD 5M candles unavailable');
    }
    if (usdcadUnavailable) {
      issues.push(snapshot.usdcadError || 'USD/CAD hourly rate unavailable or stale');
    }
    if (calendarStale) {
      issues.push(snapshot.calendarError || 'Economic calendar unavailable or stale');
    }
    const uniqueIssues = Array.from(new Set(issues));
    rejectionReasons.push(`DATA UNAVAILABLE — ${uniqueIssues.join(' · ')}`);
    checklist.push({
      id: 'data',
      label: 'Data freshness (prices & calendar)',
      status: 'FAILED',
      detail: uniqueIssues.join(' · '),
    });
  } else if (dataStatus === 'STALE') {
    rejectionReasons.push(`Data is stale (${dataAgeMinutes} min old; max ${DEFAULT_STALE_MINUTES} min).`);
    checklist.push({
      id: 'data',
      label: 'Data freshness (prices & calendar)',
      status: 'FAILED',
      detail: `Last 5M candle ${dataAgeMinutes} min ago (stale threshold ${DEFAULT_STALE_MINUTES} min).`,
    });
  } else {
    checklist.push({
      id: 'data',
      label: 'Data freshness (prices & calendar)',
      status: 'PASSED',
      detail: `Closed 5M candles current (${dataAgeMinutes ?? 0}m ago) · Calendar current (${calendarAgeMinutes ?? 0}m ago) · USD/CAD ${snapshot.usdcadRate?.toFixed(4)}.`,
    });
  }

  // 1b. Broker cost & lot rules entered by user
  if (!brokerInputsComplete) {
    rejectionReasons.push(
      'Enter your broker spread, commission, minimum lot, and lot step in the Size tab to enable signals.',
    );
    checklist.push({
      id: 'broker',
      label: 'Broker spread, fees & lot rules entered',
      status: 'WAITING',
      detail: 'Missing one or more required inputs: spread (pips), commission (pips), min lot, lot step.',
    });
  } else {
    checklist.push({
      id: 'broker',
      label: 'Broker spread, fees & lot rules entered',
      status: 'PASSED',
      detail: `Spread ${effectiveSpread!.toFixed(1)}p · Comm ${effectiveComm!.toFixed(1)}p · Min ${effectiveVolMin} · Step ${effectiveVolStep}.`,
    });
  }

  // 2. News blackout
  if (newsBlocked && nearestHighImpactEvent) {
    rejectionReasons.push(
      `High-impact ${nearestHighImpactEvent.currency} news within 30 min: ${nearestHighImpactEvent.title}.`,
    );
    checklist.push({
      id: 'news',
      label: 'News blackout (30 min)',
      status: 'FAILED',
      detail: `${nearestHighImpactEvent.currency} ${nearestHighImpactEvent.title} within 30 minutes.`,
    });
  } else {
    checklist.push({
      id: 'news',
      label: 'News blackout (30 min)',
      status: 'PASSED',
      detail: 'No high-impact EUR/USD event within 30 minutes.',
    });
  }

  // 3. Account & daily/weekly limits
  const limitBreaches: string[] = [];
  if (riskUsage.tradesToday >= riskConfig.maxTradesPerDay) {
    limitBreaches.push(`Max daily trades reached (${riskUsage.tradesToday}/${riskConfig.maxTradesPerDay})`);
  }
  if (riskUsage.consecutiveLosses >= riskConfig.maxConsecutiveLosses) {
    limitBreaches.push(`Loss streak stop (${riskUsage.consecutiveLosses}/${riskConfig.maxConsecutiveLosses} in a row)`);
  }
  if (riskUsage.dailyLossPct >= riskConfig.maxDailyLossPct) {
    limitBreaches.push(`Daily loss cap hit (${riskUsage.dailyLossPct.toFixed(2)}% / ${riskConfig.maxDailyLossPct}%)`);
  }
  if (riskUsage.weeklyLossPct >= riskConfig.maxWeeklyLossPct) {
    limitBreaches.push(`Weekly loss cap hit (${riskUsage.weeklyLossPct.toFixed(2)}% / ${riskConfig.maxWeeklyLossPct}%)`);
  }
  if (limitBreaches.length > 0) {
    rejectionReasons.push(...limitBreaches);
    checklist.push({
      id: 'limits',
      label: 'Daily & weekly risk limits',
      status: 'FAILED',
      detail: limitBreaches.join('; '),
    });
  } else {
    checklist.push({
      id: 'limits',
      label: 'Daily & weekly risk limits',
      status: 'PASSED',
      detail: `${riskUsage.tradesToday}/${riskConfig.maxTradesPerDay} trades today · ${riskUsage.dailyLossPct.toFixed(2)}%/${riskConfig.maxDailyLossPct}% daily · ${riskUsage.weeklyLossPct.toFixed(2)}%/${riskConfig.maxWeeklyLossPct}% weekly.`,
    });
  }

  // 4. Higher timeframe bias alignment (1H & 4H)
  let alignedDirection: BiasDirection = 'NEUTRAL';
  if (bias1H.direction === 'BUY' && bias4H.direction === 'BUY') {
    alignedDirection = 'BUY';
    checklist.push({
      id: 'bias',
      label: '1H & 4H swing bias',
      status: 'PASSED',
      detail: 'Both 1H and 4H show higher highs and higher lows (BUY bias).',
    });
  } else if (bias1H.direction === 'SELL' && bias4H.direction === 'SELL') {
    alignedDirection = 'SELL';
    checklist.push({
      id: 'bias',
      label: '1H & 4H swing bias',
      status: 'PASSED',
      detail: 'Both 1H and 4H show lower highs and lower lows (SELL bias).',
    });
  } else {
    rejectionReasons.push(
      `1H (${bias1H.direction}) and 4H (${bias4H.direction}) bias not aligned.`,
    );
    checklist.push({
      id: 'bias',
      label: '1H & 4H swing bias',
      status: 'WAITING',
      detail: `1H is ${bias1H.direction}, 4H is ${bias4H.direction}. Both must agree.`,
    });
  }

  // When data is unavailable, return early and hide all signal details
  if (dataStatus === 'UNAVAILABLE') {
    return {
      ruleVersion: ATLAS_RULE_VERSION,
      dataStatus,
      dataSource: snapshot.dataSource,
      priceLabel: PRICE_LABEL,
      lastDataTime: snapshot.lastUpdatedIso,
      dataAgeMinutes,
      decision: 'WAIT',
      noTradeToday: true,
      brokerInputsComplete,
      headlineReason: 'DATA UNAVAILABLE',
      rejectionReasons,
      activeSignal: null,
      checklist: [
        ...checklist,
        {
          id: 'liquidity',
          label: 'Liquidity level identified',
          status: 'WAITING',
          detail: 'Waiting for valid market data.',
        },
        {
          id: 'sweep',
          label: 'Liquidity sweep & 3-candle reclaim',
          status: 'WAITING',
          detail: 'Waiting for valid market data.',
        },
        {
          id: 'shift',
          label: '5M structure shift (12 candles)',
          status: 'WAITING',
          detail: 'Waiting for valid market data.',
        },
        {
          id: 'fvg',
          label: 'Fair value gap (2+ pips)',
          status: 'WAITING',
          detail: 'Waiting for valid market data.',
        },
        {
          id: 'entry',
          label: 'Entry window & expiry',
          status: 'WAITING',
          detail: 'Waiting for valid market data.',
        },
        {
          id: 'costs',
          label: 'Spread + commission ≤ 10% stop',
          status: 'WAITING',
          detail: 'Waiting for valid market data.',
        },
        {
          id: 'target',
          label: 'Opposing liquidity target ≥ 2R',
          status: 'WAITING',
          detail: 'Waiting for valid market data.',
        },
      ],
      bias1H,
      bias4H,
      liquidityLevels: [],
      spreadPips: effectiveSpread,
      commissionPips: effectiveComm,
      usdcadRate: snapshot.usdcadRate,
      riskUsage,
      defaultRisk: null,
      newsBlocked,
      nearestHighImpactEvent,
    };
  }

  // If no aligned HTF bias, cannot form a directional setup
  if (alignedDirection === 'NEUTRAL') {
    checklist.push(
      {
        id: 'liquidity',
        label: 'Liquidity level identified',
        status: liquidityLevels.length > 0 ? 'PASSED' : 'WAITING',
        detail:
          liquidityLevels.length > 0
            ? `${liquidityLevels.length} active levels tracked (PDL/PDH, Asian, 15M swing).`
            : 'No closed-candle liquidity levels available.',
      },
      {
        id: 'sweep',
        label: 'Liquidity sweep & 3-candle reclaim',
        status: 'WAITING',
        detail: 'Waiting for aligned 1H & 4H bias.',
      },
      {
        id: 'shift',
        label: '5M structure shift (12 candles)',
        status: 'WAITING',
        detail: 'Waiting for sweep reclaim.',
      },
      {
        id: 'fvg',
        label: 'Fair value gap (2+ pips)',
        status: 'WAITING',
        detail: 'Waiting for structure shift.',
      },
      {
        id: 'entry',
        label: 'Entry window & expiry',
        status: 'WAITING',
        detail: 'No active entry setup.',
      },
      {
        id: 'costs',
        label: 'Spread + commission ≤ 10% stop',
        status: 'WAITING',
        detail:
          effectiveSpread !== null && effectiveComm !== null
            ? `Current costs: ${(effectiveSpread + effectiveComm).toFixed(1)} pips (awaiting stop distance).`
            : 'Enter spread and commission in Size tab.',
      },
      {
        id: 'target',
        label: 'Opposing liquidity target ≥ 2R',
        status: 'WAITING',
        detail: 'Awaiting valid entry and stop.',
      },
    );

    return {
      ruleVersion: ATLAS_RULE_VERSION,
      dataStatus,
      dataSource: snapshot.dataSource,
      priceLabel: PRICE_LABEL,
      lastDataTime: snapshot.lastUpdatedIso ?? (lastCandle ? new Date(lastCandle.closeTime).toISOString() : null),
      dataAgeMinutes,
      decision: 'WAIT',
      noTradeToday: true,
      brokerInputsComplete,
      headlineReason: rejectionReasons[0] ?? 'No trade today',
      rejectionReasons,
      activeSignal: null,
      checklist,
      bias1H,
      bias4H,
      liquidityLevels,
      spreadPips: effectiveSpread,
      commissionPips: effectiveComm,
      usdcadRate: snapshot.usdcadRate,
      riskUsage,
      defaultRisk: null,
      newsBlocked,
      nearestHighImpactEvent,
    };
  }

  // 5. Liquidity pool availability
  const sideNeeded = alignedDirection === 'BUY' ? 'sell_side' : 'buy_side';
  const candidateLiquidity = liquidityLevels.filter((l) => l.side === sideNeeded);
  if (candidateLiquidity.length > 0) {
    checklist.push({
      id: 'liquidity',
      label: 'Liquidity level identified',
      status: 'PASSED',
      detail: candidateLiquidity.map((l) => `${l.label} (${l.price.toFixed(5)})`).join(' · '),
    });
  } else {
    rejectionReasons.push(`No ${alignedDirection === 'BUY' ? 'low' : 'high'} liquidity levels available.`);
    checklist.push({
      id: 'liquidity',
      label: 'Liquidity level identified',
      status: 'FAILED',
      detail: 'Missing required PDL/PDH, Asian, or 15M swing level.',
    });
  }

  // 6. Sweep (1+ pip beyond level, 5M close back inside within 3 candles)
  const sweep = findLiquiditySweep(closed5M, alignedDirection, liquidityLevels, pipSize);
  if (sweep) {
    checklist.push({
      id: 'sweep',
      label: 'Liquidity sweep & 3-candle reclaim',
      status: 'PASSED',
      detail: `${sweep.liquidity.label} (${sweep.liquidity.price.toFixed(5)}) swept by ${sweep.sweepDepthPips.toFixed(1)} pips, reclaimed in ${sweep.candlesToReclaim} candle(s).`,
    });
  } else {
    rejectionReasons.push('No valid liquidity sweep with 3-candle reclaim.');
    checklist.push({
      id: 'sweep',
      label: 'Liquidity sweep & 3-candle reclaim',
      status: 'WAITING',
      detail: 'Waiting for 1+ pip sweep and close back inside within 3 closed 5M candles.',
    });
  }

  // 7. Structure Shift (within 12 candles of reclaim)
  const shift = sweep ? findStructureShift(closed5M, sweep) : null;
  if (shift) {
    checklist.push({
      id: 'shift',
      label: '5M structure shift (12 candles)',
      status: 'PASSED',
      detail: `Closed ${alignedDirection === 'BUY' ? 'above' : 'below'} ${shift.brokenSwingPrice.toFixed(5)} (${shift.candlesAfterReclaim} candles after reclaim).`,
    });
  } else {
    if (sweep) {
      rejectionReasons.push('No 5M structure shift within 12 candles after sweep reclaim.');
    }
    checklist.push({
      id: 'shift',
      label: '5M structure shift (12 candles)',
      status: 'WAITING',
      detail: 'Waiting for closed 5M break of latest prior swing.',
    });
  }

  // 8. Fair Value Gap (2+ pips)
  const fvg =
    sweep && shift
      ? findFairValueGap(closed5M, alignedDirection, Math.max(2, sweep.reclaimIndex + 1), pipSize)
      : null;
  if (fvg) {
    checklist.push({
      id: 'fvg',
      label: 'Fair value gap (2+ pips)',
      status: 'PASSED',
      detail: `${fvg.sizePips.toFixed(1)}-pip FVG (${fvg.lower.toFixed(5)} – ${fvg.upper.toFixed(5)}), midpoint ${fvg.midpoint.toFixed(5)}.`,
    });
  } else {
    if (shift) {
      rejectionReasons.push('No Fair Value Gap of 2+ pips found after structure shift.');
    }
    checklist.push({
      id: 'fvg',
      label: 'Fair value gap (2+ pips)',
      status: 'WAITING',
      detail: 'Waiting for 3-candle imbalance ≥ 2.0 pips.',
    });
  }

  // Early exit if technical trigger isn't complete yet
  if (!sweep || !shift || !fvg || !lastCandle) {
    checklist.push(
      {
        id: 'entry',
        label: 'Entry window & expiry',
        status: 'WAITING',
        detail: 'Awaiting valid FVG midpoint.',
      },
      {
        id: 'costs',
        label: 'Spread + commission ≤ 10% stop',
        status: 'WAITING',
        detail:
          effectiveSpread !== null && effectiveComm !== null
            ? `Current costs: ${(effectiveSpread + effectiveComm).toFixed(1)} pips (awaiting stop distance).`
            : 'Enter spread and commission in Size tab.',
      },
      {
        id: 'target',
        label: 'Opposing liquidity target ≥ 2R',
        status: 'WAITING',
        detail: 'Awaiting valid entry and stop.',
      },
    );

    return {
      ruleVersion: ATLAS_RULE_VERSION,
      dataStatus,
      dataSource: snapshot.dataSource,
      priceLabel: PRICE_LABEL,
      lastDataTime: snapshot.lastUpdatedIso ?? (lastCandle ? new Date(lastCandle.closeTime).toISOString() : null),
      dataAgeMinutes,
      decision: 'WAIT',
      noTradeToday: true,
      brokerInputsComplete,
      headlineReason: rejectionReasons[0] ?? 'No trade today',
      rejectionReasons,
      activeSignal: null,
      checklist,
      bias1H,
      bias4H,
      liquidityLevels,
      spreadPips: effectiveSpread,
      commissionPips: effectiveComm,
      usdcadRate: snapshot.usdcadRate,
      riskUsage,
      defaultRisk: null,
      newsBlocked,
      nearestHighImpactEvent,
    };
  }

  // Compute Entry, Stop, Opposing Liquidity Target
  const entry = fvg.midpoint;
  const stop =
    alignedDirection === 'BUY'
      ? roundPrice(sweep.sweepPrice - STOP_BUFFER_PIPS * pipSize, 5)
      : roundPrice(sweep.sweepPrice + STOP_BUFFER_PIPS * pipSize, 5);

  const stopDistancePips =
    alignedDirection === 'BUY'
      ? priceDiffToPips(entry - stop, pipSize)
      : priceDiffToPips(stop - entry, pipSize);

  const opposingSide = alignedDirection === 'BUY' ? 'buy_side' : 'sell_side';
  const opposingCandidates = liquidityLevels
    .filter((l) => l.side === opposingSide)
    .filter((l) => (alignedDirection === 'BUY' ? l.price > entry : l.price < entry))
    .sort((a, b) =>
      alignedDirection === 'BUY' ? a.price - b.price : b.price - a.price,
    );

  let chosenTarget: LiquidityLevel | null = null;
  let chosenRr = 0;
  let chosenRewardPips = 0;

  for (const opp of opposingCandidates) {
    const rewardPips =
      alignedDirection === 'BUY'
        ? priceDiffToPips(opp.price - entry, pipSize)
        : priceDiffToPips(entry - opp.price, pipSize);
    const rr = stopDistancePips > 0 ? rewardPips / stopDistancePips : 0;
    if (rr >= MIN_RR_RATIO) {
      chosenTarget = opp;
      chosenRr = Math.round(rr * 100) / 100;
      chosenRewardPips = rewardPips;
      break;
    }
  }

  // If nearest opposing doesn't meet 2R, report the best available one for visibility
  const bestOpp = opposingCandidates[0] ?? null;
  const fallbackReward =
    bestOpp
      ? alignedDirection === 'BUY'
        ? priceDiffToPips(bestOpp.price - entry, pipSize)
        : priceDiffToPips(entry - bestOpp.price, pipSize)
      : 0;
  const fallbackRr =
    stopDistancePips > 0 ? Math.round((fallbackReward / stopDistancePips) * 100) / 100 : 0;

  // 9. Entry Window & Expiry check
  const candlesSinceFvg = Math.max(0, closed5M.length - 1 - fvg.endIndex);
  const candlesRemaining = Math.max(0, SIGNAL_EXPIRY_CANDLES - candlesSinceFvg);
  const currentPrice = lastCandle.close;
  const entryDistancePips =
    alignedDirection === 'BUY'
      ? priceDiffToPips(currentPrice - entry, pipSize)
      : priceDiffToPips(entry - currentPrice, pipSize);

  const postFvgCandles = closed5M.slice(fvg.endIndex + 1);
  const hitStopFirst = postFvgCandles.some((c) =>
    alignedDirection === 'BUY' ? c.low <= stop : c.high >= stop,
  );
  const targetPriceForExpiry = chosenTarget?.price ?? bestOpp?.price ?? null;
  const hitTargetFirst =
    targetPriceForExpiry !== null &&
    postFvgCandles.some((c) =>
      alignedDirection === 'BUY'
        ? c.high >= targetPriceForExpiry
        : c.low <= targetPriceForExpiry,
    );

  const entryExpired = candlesSinceFvg >= SIGNAL_EXPIRY_CANDLES;
  const entryMissed = entryDistancePips > MAX_ENTRY_SLIPPAGE_PIPS;

  if (entryExpired) {
    rejectionReasons.push(`Setup expired (${candlesSinceFvg} closed 5M candles since FVG; max ${SIGNAL_EXPIRY_CANDLES}).`);
    checklist.push({
      id: 'entry',
      label: 'Entry window & expiry',
      status: 'FAILED',
      detail: `Expired after ${candlesSinceFvg} candles.`,
    });
  } else if (hitStopFirst) {
    rejectionReasons.push('Stop loss level was reached before entry.');
    checklist.push({
      id: 'entry',
      label: 'Entry window & expiry',
      status: 'FAILED',
      detail: `Stop (${stop.toFixed(5)}) reached before fill.`,
    });
  } else if (hitTargetFirst) {
    rejectionReasons.push('Target was reached before entry (setup missed).');
    checklist.push({
      id: 'entry',
      label: 'Entry window & expiry',
      status: 'FAILED',
      detail: `Target (${targetPriceForExpiry?.toFixed(5)}) reached before fill.`,
    });
  } else if (entryMissed) {
    rejectionReasons.push(
      `Entry missed: price (${currentPrice.toFixed(5)}) is ${entryDistancePips.toFixed(1)} pips worse than midpoint (max ${MAX_ENTRY_SLIPPAGE_PIPS.toFixed(1)} pip).`,
    );
    checklist.push({
      id: 'entry',
      label: 'Entry window & expiry',
      status: 'FAILED',
      detail: `Price ${entryDistancePips.toFixed(1)} pips worse than ${entry.toFixed(5)} midpoint (limit 1.0 pip).`,
    });
  } else {
    checklist.push({
      id: 'entry',
      label: 'Entry window & expiry',
      status: 'PASSED',
      detail: `Midpoint ${entry.toFixed(5)} active (${entryDistancePips <= 0 ? `${Math.abs(entryDistancePips).toFixed(1)} pips better` : `${entryDistancePips.toFixed(1)} pips worse`}) · ${candlesRemaining} candles left.`,
    });
  }

  // 10. Costs check (spread + commission <= 10% of stop distance)
  if (!brokerInputsComplete || effectiveSpread === null || effectiveComm === null || effectiveVolMin === null || effectiveVolStep === null) {
    checklist.push({
      id: 'costs',
      label: 'Spread + commission ≤ 10% stop',
      status: 'WAITING',
      detail: 'Enter broker spread, commission, min lot, and lot step in Size tab.',
    });
  } else {
    const totalCostPips = Math.round((effectiveSpread + effectiveComm) * 100) / 100;
    const costShare = stopDistancePips > 0 ? totalCostPips / stopDistancePips : 1;
    if (stopDistancePips <= 0 || costShare > MAX_COST_SHARE_OF_STOP) {
      rejectionReasons.push(
        `Spread + commission (${totalCostPips.toFixed(1)} pips) exceeds 10% of stop distance (${stopDistancePips.toFixed(1)} pips = ${(costShare * 100).toFixed(1)}%).`,
      );
      checklist.push({
        id: 'costs',
        label: 'Spread + commission ≤ 10% stop',
        status: 'FAILED',
        detail: `${totalCostPips.toFixed(1)} / ${stopDistancePips.toFixed(1)} pips = ${(costShare * 100).toFixed(1)}% (limit 10.0%).`,
      });
    } else {
      checklist.push({
        id: 'costs',
        label: 'Spread + commission ≤ 10% stop',
        status: 'PASSED',
        detail: `${totalCostPips.toFixed(1)} / ${stopDistancePips.toFixed(1)} pips = ${(costShare * 100).toFixed(1)}% (within 10% limit).`,
      });
    }
  }

  // 11. Target R:R >= 2.0R
  if (chosenTarget) {
    checklist.push({
      id: 'target',
      label: 'Opposing liquidity target ≥ 2R',
      status: 'PASSED',
      detail: `${chosenTarget.label} (${chosenTarget.price.toFixed(5)}) offers ${chosenRr.toFixed(2)}R (${chosenRewardPips.toFixed(1)} pips).`,
    });
  } else {
    rejectionReasons.push(
      bestOpp
        ? `Nearest opposing liquidity (${bestOpp.label}) offers only ${fallbackRr.toFixed(2)}R (minimum 2.00R).`
        : 'No opposing liquidity target available in trade direction.',
    );
    checklist.push({
      id: 'target',
      label: 'Opposing liquidity target ≥ 2R',
      status: 'FAILED',
      detail: bestOpp
        ? `Best opposing level (${bestOpp.label}) is ${fallbackRr.toFixed(2)}R (need ≥ 2.00R).`
        : 'No opposing liquidity found.',
    });
  }

  const defaultRisk =
    brokerInputsComplete &&
    effectiveSpread !== null &&
    effectiveComm !== null &&
    effectiveVolMin !== null &&
    effectiveVolStep !== null &&
    snapshot.usdcadRate !== null
      ? calculateCadRisk({
          accountBalanceCad: riskConfig.accountBalanceCad,
          riskPct: riskConfig.riskPct,
          stopDistancePips,
          spreadPips: effectiveSpread,
          commissionPips: effectiveComm,
          usdcadRate: snapshot.usdcadRate,
          volumeMin: effectiveVolMin,
          volumeStep: effectiveVolStep,
        })
      : null;

  if (defaultRisk?.skip) {
    rejectionReasons.push(defaultRisk.skipReason ?? 'Lot size below broker minimum.');
  }

  const hasFailures = rejectionReasons.length > 0;
  const decision: DecisionState = hasFailures ? 'WAIT' : alignedDirection;

  const activeSignal: ActiveSignal | null =
    !hasFailures && chosenTarget
      ? {
          id: `${alignedDirection}-${fvg.endTime}-${ATLAS_RULE_VERSION}`,
          direction: alignedDirection,
          entry,
          stop,
          target: chosenTarget.price,
          targetLabel: chosenTarget.label,
          stopDistancePips,
          rewardPips: chosenRewardPips,
          rrRatio: chosenRr,
          candlesSinceFvg,
          candlesRemaining,
          expiresInMinutes: candlesRemaining * 5,
          entryDistancePips,
          sweep,
          structureShift: shift,
          fvg,
          ruleVersion: ATLAS_RULE_VERSION,
          evaluatedAt: snapshot.nowIso,
        }
      : null;

  return {
    ruleVersion: ATLAS_RULE_VERSION,
    dataStatus,
    dataSource: snapshot.dataSource,
    priceLabel: PRICE_LABEL,
    lastDataTime: snapshot.lastUpdatedIso ?? new Date(lastCandle.closeTime).toISOString(),
    dataAgeMinutes,
    decision,
    noTradeToday: !activeSignal && !newsBlocked && dataStatus === 'OK',
    brokerInputsComplete,
    headlineReason:
      decision === 'WAIT'
        ? rejectionReasons[0] ?? 'No trade today'
        : `${decision} setup aligned — all deterministic rules passed.`,
    rejectionReasons,
    activeSignal,
    checklist,
    bias1H,
    bias4H,
    liquidityLevels,
    spreadPips: effectiveSpread,
    commissionPips: effectiveComm,
    usdcadRate: snapshot.usdcadRate,
    riskUsage,
    defaultRisk,
    newsBlocked,
    nearestHighImpactEvent,
  };
}
