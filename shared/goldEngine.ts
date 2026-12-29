import {
  CALENDAR_STALE_MINUTES,
  computeLiquidityLevels,
  DEFAULT_RISK_USAGE,
  DEFAULT_STALE_MINUTES,
  detectSwings,
  evaluateTimeframeBias,
  getClosedCandles,
  MAX_COST_SHARE_OF_STOP,
  MAX_RECLAIM_CANDLES,
  MAX_SHIFT_CANDLES,
  MIN_RR_RATIO,
  NEWS_BLACKOUT_MINUTES,
  PRICE_LABEL,
  SIGNAL_EXPIRY_CANDLES,
  USDCAD_STALE_MINUTES,
} from './engine.ts';
import type {
  BiasDirection,
  Candle,
  ChecklistItem,
  DecisionState,
  EconomicEvent,
  FvgZone,
  GoldConfig,
  GoldEvaluation,
  GoldRiskCalculation,
  GoldSignal,
  GoldSnapshotPayload,
  LiquidityLevel,
  RiskUsageState,
  StructureShiftInfo,
  SweepInfo,
} from './types.ts';

export const GOLD_RULE_VERSION = 'xau-v1.0.0-paper';
export const GOLD_DIGITS = 2;

export const DEFAULT_GOLD_CONFIG: GoldConfig = {
  accountBalanceCad: 10000,
  riskPct: 0.5,
  maxTradesPerDay: 2,
  maxConsecutiveLosses: 2,
  maxDailyLossPct: 1.0,
  maxWeeklyLossPct: 3.0,
  // Untested starting ATR(14) thresholds on 5M closed candles (user-editable)
  atrPeriod: 14,
  sweepAtrMult: 0.1,
  fvgAtrMult: 0.2,
  stopAtrMult: 0.25,
  entryToleranceAtrMult: 0.1,
  // Required broker settings — remain null until explicitly entered
  contractSize: null,
  volumeMin: null,
  volumeStep: null,
  spreadUsd: null,
  commissionUsdPerLot: null,
  paperTestOnly: true,
};

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

export function areGoldBrokerInputsComplete(config: {
  contractSize: number | null;
  volumeMin: number | null;
  volumeStep: number | null;
  spreadUsd: number | null;
  commissionUsdPerLot: number | null;
}): boolean {
  return (
    typeof config.contractSize === 'number' &&
    Number.isFinite(config.contractSize) &&
    config.contractSize > 0 &&
    typeof config.volumeMin === 'number' &&
    Number.isFinite(config.volumeMin) &&
    config.volumeMin > 0 &&
    typeof config.volumeStep === 'number' &&
    Number.isFinite(config.volumeStep) &&
    config.volumeStep > 0 &&
    typeof config.spreadUsd === 'number' &&
    Number.isFinite(config.spreadUsd) &&
    config.spreadUsd >= 0 &&
    typeof config.commissionUsdPerLot === 'number' &&
    Number.isFinite(config.commissionUsdPerLot) &&
    config.commissionUsdPerLot >= 0
  );
}

/**
 * Computes Wilder's ATR(period) strictly from closed 5M candles.
 * Requires at least period + 1 closed candles. Returns null if insufficient data.
 */
export function computeAtr(candles: Candle[], period = 14): number | null {
  const closed = getClosedCandles(candles);
  const safePeriod = Math.max(2, Math.floor(period));
  if (closed.length < safePeriod + 1) return null;

  const trueRanges: number[] = [];
  for (let i = 1; i < closed.length; i += 1) {
    const curr = closed[i];
    const prev = closed[i - 1];
    const tr = Math.max(
      curr.high - curr.low,
      Math.abs(curr.high - prev.close),
      Math.abs(curr.low - prev.close),
    );
    trueRanges.push(tr);
  }

  let atr = 0;
  for (let i = 0; i < safePeriod; i += 1) {
    atr += trueRanges[i];
  }
  atr /= safePeriod;

  for (let i = safePeriod; i < trueRanges.length; i += 1) {
    atr = (atr * (safePeriod - 1) + trueRanges[i]) / safePeriod;
  }

  return Number.isFinite(atr) && atr > 0 ? round4(atr) : null;
}

/**
 * Blocks high-impact USD news only within ±30 minutes for XAU/USD.
 */
export function findNearbyHighImpactUsdNews(
  events: EconomicEvent[],
  nowMs: number,
  windowMinutes = NEWS_BLACKOUT_MINUTES,
): EconomicEvent | null {
  let closest: { event: EconomicEvent; deltaMs: number } | null = null;
  const maxDeltaMs = windowMinutes * 60 * 1000;

  for (const event of events) {
    if (event.impact !== 'HIGH') continue;
    if (event.currency !== 'USD') continue;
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
 * Finds the most recent XAU/USD liquidity sweep >= minSweepUsd beyond a level,
 * with a closed 5M reclaim within 3 candles.
 */
export function findGoldLiquiditySweep(
  candles5M: Candle[],
  direction: 'BUY' | 'SELL',
  liquidityLevels: LiquidityLevel[],
  minSweepUsd: number,
): SweepInfo | null {
  const closed = getClosedCandles(candles5M);
  const relevantSide = direction === 'BUY' ? 'sell_side' : 'buy_side';
  const levels = liquidityLevels.filter((l) => l.side === relevantSide);

  if (levels.length === 0 || closed.length < 5 || minSweepUsd <= 0) return null;

  const minScanStart = Math.max(0, closed.length - 40);

  for (let sweepIdx = closed.length - 1; sweepIdx >= minScanStart; sweepIdx -= 1) {
    const sweepCandle = closed[sweepIdx];

    for (const level of levels) {
      if (level.time >= sweepCandle.time) continue;

      const depthUsd =
        direction === 'BUY'
          ? level.price - sweepCandle.low
          : sweepCandle.high - level.price;

      if (depthUsd + 1e-9 < minSweepUsd) continue;

      if (sweepIdx > 0) {
        const prev = closed[sweepIdx - 1];
        const prevAlreadyBeyond =
          direction === 'BUY'
            ? level.price - prev.low + 1e-9 >= minSweepUsd && prev.close <= level.price
            : prev.high - level.price + 1e-9 >= minSweepUsd && prev.close >= level.price;
        if (prevAlreadyBeyond) continue;
      }

      const maxReclaimIdx = Math.min(closed.length - 1, sweepIdx + MAX_RECLAIM_CANDLES - 1);
      let extremePrice = direction === 'BUY' ? sweepCandle.low : sweepCandle.high;

      for (let rIdx = sweepIdx; rIdx <= maxReclaimIdx; rIdx += 1) {
        const candidate = closed[rIdx];
        if (direction === 'BUY' && candidate.low < extremePrice) extremePrice = candidate.low;
        if (direction === 'SELL' && candidate.high > extremePrice) extremePrice = candidate.high;

        const reclaimed =
          direction === 'BUY'
            ? candidate.close > level.price
            : candidate.close < level.price;

        if (reclaimed) {
          const finalDepthUsd =
            direction === 'BUY'
              ? round2(level.price - extremePrice)
              : round2(extremePrice - level.price);

          return {
            direction,
            liquidity: level,
            sweepIndex: sweepIdx,
            sweepTime: sweepCandle.time,
            sweepPrice: extremePrice,
            sweepDepthPips: finalDepthUsd, // Stores USD excursion for XAU/USD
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

function findGoldStructureShift(
  candles5M: Candle[],
  sweep: SweepInfo,
): StructureShiftInfo | null {
  const closed = getClosedCandles(candles5M);
  const swings = detectSwings(closed);
  const targetSwings = sweep.direction === 'BUY' ? swings.highs : swings.lows;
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
 * Finds a Fair Value Gap on closed 5M gold candles where gap size >= minFvgUsd.
 */
export function findGoldFairValueGap(
  candles5M: Candle[],
  direction: 'BUY' | 'SELL',
  startSearchIndex: number,
  minFvgUsd: number,
): FvgZone | null {
  const closed = getClosedCandles(candles5M);
  const begin = Math.max(2, startSearchIndex);

  for (let i = begin; i < closed.length; i += 1) {
    const c1 = closed[i - 2];
    const c3 = closed[i];

    if (direction === 'BUY') {
      const gapUsd = c3.low - c1.high;
      if (gapUsd + 1e-9 >= minFvgUsd) {
        return {
          direction: 'BUY',
          startIndex: i - 2,
          endIndex: i,
          startTime: c1.time,
          endTime: c3.time,
          lower: c1.high,
          upper: c3.low,
          midpoint: round2((c1.high + c3.low) / 2),
          sizePips: round2(gapUsd), // Stores USD gap width for XAU/USD
        };
      }
    } else {
      const gapUsd = c1.low - c3.high;
      if (gapUsd + 1e-9 >= minFvgUsd) {
        return {
          direction: 'SELL',
          startIndex: i - 2,
          endIndex: i,
          startTime: c1.time,
          endTime: c3.time,
          lower: c3.high,
          upper: c1.low,
          midpoint: round2((c1.low + c3.high) / 2),
          sizePips: round2(gapUsd),
        };
      }
    }
  }

  return null;
}

/**
 * XAU/USD lot sizing calculated strictly in USD, converted from CAD risk via USD/CAD:
 * - cadRisk = accountBalanceCad * (riskPct / 100)
 * - usdRisk = cadRisk / usdcadRate
 * - riskUsdPerLot = (stopDistanceUsd + spreadUsd) * contractSize + commissionUsdPerLot
 * - lots = floor(usdRisk / riskUsdPerLot, volumeStep)
 * - If minimum lot risk exceeds usdRisk (or lots < volumeMin), skip = true ("SKIP").
 */
export function calculateGoldRisk(params: {
  accountBalanceCad: number;
  riskPct: number;
  stopDistanceUsd: number;
  spreadUsd: number;
  commissionUsdPerLot: number;
  contractSize: number;
  usdcadRate: number;
  volumeMin: number;
  volumeStep: number;
}): GoldRiskCalculation {
  const {
    accountBalanceCad,
    riskPct,
    stopDistanceUsd,
    spreadUsd,
    commissionUsdPerLot,
    contractSize,
    usdcadRate,
    volumeMin,
    volumeStep,
  } = params;

  const safeBalance = Math.max(0, accountBalanceCad);
  const safeRiskPct = Math.max(0, riskPct);
  const safeStop = Math.max(0, stopDistanceUsd);
  const safeSpread = Math.max(0, spreadUsd);
  const safeCommPerLot = Math.max(0, commissionUsdPerLot);
  const safeContract = Math.max(0.0001, contractSize);
  const safeUsdcad = Math.max(0.0001, usdcadRate);
  const safeMin = volumeMin > 0 ? volumeMin : 0.01;
  const safeStep = volumeStep > 0 ? volumeStep : 0.01;

  const cadRisk = round2(safeBalance * (safeRiskPct / 100));
  const usdRisk = round2(cadRisk / safeUsdcad);

  const commissionUsdPerOz = safeCommPerLot / safeContract;
  const costUsdPerOz = round4(safeSpread + commissionUsdPerOz);
  const costPctOfStop = safeStop > 0 ? round2((costUsdPerOz / safeStop) * 100) : 100;

  const riskUsdPerLot = (safeStop + safeSpread) * safeContract + safeCommPerLot;
  const minLotRiskUsd = round2(riskUsdPerLot * safeMin);

  if (safeStop <= 0) {
    return {
      cadRisk,
      usdRisk,
      usdcadRate: safeUsdcad,
      contractSize: safeContract,
      stopDistanceUsd: safeStop,
      spreadUsd: safeSpread,
      commissionUsdPerLot: safeCommPerLot,
      commissionUsdPerOz: round4(commissionUsdPerOz),
      costUsdPerOz,
      costPctOfStop,
      riskUsdPerLot: round2(riskUsdPerLot),
      minLotRiskUsd,
      rawLots: 0,
      lots: 0,
      volumeMin: safeMin,
      volumeStep: safeStep,
      skip: true,
      skipReason: 'Enter a positive stop distance in USD/oz.',
    };
  }

  const rawLots = riskUsdPerLot > 0 ? usdRisk / riskUsdPerLot : 0;

  const stepDecimals = (() => {
    const str = String(safeStep);
    return str.includes('.') ? str.split('.')[1].length : 0;
  })();
  const flooredSteps = Math.floor(rawLots / safeStep + 1e-9);
  const lots = Number((flooredSteps * safeStep).toFixed(stepDecimals));

  if (lots < safeMin || minLotRiskUsd > usdRisk + 1e-9) {
    return {
      cadRisk,
      usdRisk,
      usdcadRate: safeUsdcad,
      contractSize: safeContract,
      stopDistanceUsd: safeStop,
      spreadUsd: safeSpread,
      commissionUsdPerLot: safeCommPerLot,
      commissionUsdPerOz: round4(commissionUsdPerOz),
      costUsdPerOz,
      costPctOfStop,
      riskUsdPerLot: round2(riskUsdPerLot),
      minLotRiskUsd,
      rawLots,
      lots: 0,
      volumeMin: safeMin,
      volumeStep: safeStep,
      skip: true,
      skipReason: `Minimum lot (${safeMin}) risks $${minLotRiskUsd.toFixed(2)} USD, exceeding allowed $${usdRisk.toFixed(2)} USD ($${cadRisk.toFixed(2)} CAD). SKIP.`,
    };
  }

  return {
    cadRisk,
    usdRisk,
    usdcadRate: safeUsdcad,
    contractSize: safeContract,
    stopDistanceUsd: safeStop,
    spreadUsd: safeSpread,
    commissionUsdPerLot: safeCommPerLot,
    commissionUsdPerOz: round4(commissionUsdPerOz),
    costUsdPerOz,
    costPctOfStop,
    riskUsdPerLot: round2(riskUsdPerLot),
    minLotRiskUsd,
    rawLots,
    lots,
    volumeMin: safeMin,
    volumeStep: safeStep,
    skip: false,
  };
}

/**
 * Deterministic XAU/USD signal evaluator using closed candles & editable ATR(14) thresholds.
 * Shares daily/weekly/streak limits across BOTH EUR/USD and XAU/USD via `riskUsage`.
 */
export function evaluateGoldSnapshot(
  snapshot: GoldSnapshotPayload,
  config: GoldConfig = DEFAULT_GOLD_CONFIG,
  riskUsage: RiskUsageState = DEFAULT_RISK_USAGE,
): GoldEvaluation {
  const nowMs = new Date(snapshot.nowIso).getTime();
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

  const atrPeriod = Math.max(2, Math.floor(config.atrPeriod || 14));
  const atr5M = computeAtr(closed5M, atrPeriod);

  const pricesMissing =
    !snapshot.feedHealthy ||
    closed5M.length < atrPeriod + 1 ||
    closed15M.length < 5 ||
    closed1H.length < 5 ||
    closed4H.length < 5 ||
    atr5M === null ||
    lastDataMs === null ||
    Number.isNaN(lastDataMs);

  const pricesStale = dataAgeMinutes !== null && dataAgeMinutes > DEFAULT_STALE_MINUTES;

  const dataStatus: 'OK' | 'STALE' | 'UNAVAILABLE' =
    pricesMissing || calendarStale || usdcadUnavailable
      ? 'UNAVAILABLE'
      : pricesStale
        ? 'STALE'
        : 'OK';

  const brokerInputsComplete = areGoldBrokerInputsComplete(config);
  const bias1H = evaluateTimeframeBias('1H', closed1H);
  const bias4H = evaluateTimeframeBias('4H', closed4H);
  const liquidityLevels = computeLiquidityLevels(closed15M, closed5M, nowMs);
  const nearestHighImpactEvent = findNearbyHighImpactUsdNews(snapshot.events, nowMs);
  const newsBlocked = nearestHighImpactEvent !== null;

  const rejectionReasons: string[] = [];
  const checklist: ChecklistItem[] = [];

  if (dataStatus === 'UNAVAILABLE') {
    const issues: string[] = [];
    if (pricesMissing) {
      issues.push(snapshot.pricesError || 'XAU/USD 5M candles unavailable');
    }
    if (usdcadUnavailable) {
      issues.push(snapshot.usdcadError || 'USD/CAD hourly rate unavailable or stale');
    }
    if (calendarStale) {
      issues.push(snapshot.calendarError || 'USD economic calendar unavailable or stale');
    }
    const uniqueIssues = Array.from(new Set(issues));
    rejectionReasons.push(`DATA UNAVAILABLE — ${uniqueIssues.join(' · ')}`);
    checklist.push({
      id: 'data',
      label: 'Data freshness (XAU/USD & USD calendar)',
      status: 'FAILED',
      detail: uniqueIssues.join(' · '),
    });
  } else if (dataStatus === 'STALE') {
    rejectionReasons.push(`Data is stale (${dataAgeMinutes} min old; max ${DEFAULT_STALE_MINUTES} min).`);
    checklist.push({
      id: 'data',
      label: 'Data freshness (XAU/USD & USD calendar)',
      status: 'FAILED',
      detail: `Last 5M candle ${dataAgeMinutes} min ago (stale threshold ${DEFAULT_STALE_MINUTES} min).`,
    });
  } else {
    checklist.push({
      id: 'data',
      label: 'Data freshness (XAU/USD & USD calendar)',
      status: 'PASSED',
      detail: `Closed 5M candles current (${dataAgeMinutes ?? 0}m ago) · ATR(${atrPeriod}) = $${atr5M?.toFixed(2)} · USD/CAD ${snapshot.usdcadRate?.toFixed(4)}.`,
    });
  }

  if (!brokerInputsComplete) {
    rejectionReasons.push(
      'Enter your gold broker contract size, min lot, lot step, spread (USD), and commission (USD/lot) in Size.',
    );
    checklist.push({
      id: 'broker',
      label: 'Gold broker specs entered',
      status: 'WAITING',
      detail: 'Missing one or more required inputs: contract size, min lot, lot step, spread, commission.',
    });
  } else {
    checklist.push({
      id: 'broker',
      label: 'Gold broker specs entered',
      status: 'PASSED',
      detail: `${config.contractSize} oz/lot · Spread $${config.spreadUsd!.toFixed(2)} · Comm $${config.commissionUsdPerLot!.toFixed(2)}/lot · Min ${config.volumeMin} · Step ${config.volumeStep}.`,
    });
  }

  if (newsBlocked && nearestHighImpactEvent) {
    rejectionReasons.push(`High-impact USD news within 30 min: ${nearestHighImpactEvent.title}.`);
    checklist.push({
      id: 'news',
      label: 'USD news blackout (30 min)',
      status: 'FAILED',
      detail: `USD ${nearestHighImpactEvent.title} within 30 minutes.`,
    });
  } else {
    checklist.push({
      id: 'news',
      label: 'USD news blackout (30 min)',
      status: 'PASSED',
      detail: 'No high-impact USD event within 30 minutes.',
    });
  }

  // Combined daily & weekly limits across BOTH EUR/USD and XAU/USD
  const limitBreaches: string[] = [];
  if (riskUsage.tradesToday >= config.maxTradesPerDay) {
    limitBreaches.push(`Combined daily trades reached (${riskUsage.tradesToday}/${config.maxTradesPerDay})`);
  }
  if (riskUsage.consecutiveLosses >= config.maxConsecutiveLosses) {
    limitBreaches.push(`Combined loss streak stop (${riskUsage.consecutiveLosses}/${config.maxConsecutiveLosses})`);
  }
  if (riskUsage.dailyLossPct >= config.maxDailyLossPct) {
    limitBreaches.push(`Combined daily loss cap hit (${riskUsage.dailyLossPct.toFixed(2)}% / ${config.maxDailyLossPct}%)`);
  }
  if (riskUsage.weeklyLossPct >= config.maxWeeklyLossPct) {
    limitBreaches.push(`Combined weekly loss cap hit (${riskUsage.weeklyLossPct.toFixed(2)}% / ${config.maxWeeklyLossPct}%)`);
  }
  if (limitBreaches.length > 0) {
    rejectionReasons.push(...limitBreaches);
    checklist.push({
      id: 'limits',
      label: 'Combined EUR/USD + XAU/USD limits',
      status: 'FAILED',
      detail: limitBreaches.join('; '),
    });
  } else {
    checklist.push({
      id: 'limits',
      label: 'Combined EUR/USD + XAU/USD limits',
      status: 'PASSED',
      detail: `${riskUsage.tradesToday}/${config.maxTradesPerDay} trades · ${riskUsage.dailyLossPct.toFixed(2)}%/${config.maxDailyLossPct}% daily · ${riskUsage.weeklyLossPct.toFixed(2)}%/${config.maxWeeklyLossPct}% weekly.`,
    });
  }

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
    rejectionReasons.push(`1H (${bias1H.direction}) and 4H (${bias4H.direction}) bias not aligned.`);
    checklist.push({
      id: 'bias',
      label: '1H & 4H swing bias',
      status: 'WAITING',
      detail: `1H is ${bias1H.direction}, 4H is ${bias4H.direction}. Both must agree.`,
    });
  }

  if (dataStatus === 'UNAVAILABLE' || atr5M === null) {
    return {
      market: 'XAUUSD',
      ruleVersion: GOLD_RULE_VERSION,
      paperTestOnly: config.paperTestOnly,
      dataStatus: 'UNAVAILABLE',
      dataSource: snapshot.dataSource,
      priceLabel: PRICE_LABEL,
      lastDataTime: snapshot.lastUpdatedIso,
      dataAgeMinutes,
      atr5M,
      atrPeriod,
      decision: 'WAIT',
      noTradeToday: true,
      brokerInputsComplete,
      headlineReason: 'DATA UNAVAILABLE',
      rejectionReasons,
      activeSignal: null,
      checklist: [
        ...checklist,
        { id: 'liquidity', label: 'Liquidity level identified', status: 'WAITING', detail: 'Waiting for XAU/USD data.' },
        { id: 'sweep', label: `Sweep ≥ ${config.sweepAtrMult} ATR`, status: 'WAITING', detail: 'Waiting for XAU/USD data.' },
        { id: 'shift', label: '5M structure shift (12 candles)', status: 'WAITING', detail: 'Waiting for XAU/USD data.' },
        { id: 'fvg', label: `Fair value gap ≥ ${config.fvgAtrMult} ATR`, status: 'WAITING', detail: 'Waiting for XAU/USD data.' },
        { id: 'entry', label: 'Entry window & expiry', status: 'WAITING', detail: 'Waiting for XAU/USD data.' },
        { id: 'costs', label: 'Spread + commission ≤ 10% stop', status: 'WAITING', detail: 'Waiting for XAU/USD data.' },
        { id: 'target', label: 'Opposing liquidity target ≥ 2R', status: 'WAITING', detail: 'Waiting for XAU/USD data.' },
      ],
      bias1H,
      bias4H,
      liquidityLevels: [],
      usdcadRate: snapshot.usdcadRate,
      riskUsage,
      defaultRisk: null,
      newsBlocked,
      nearestHighImpactEvent,
    };
  }

  const minSweepUsd = round4(config.sweepAtrMult * atr5M);
  const minFvgUsd = round4(config.fvgAtrMult * atr5M);
  const stopBufferUsd = round4(config.stopAtrMult * atr5M);
  const maxEntrySlippageUsd = round4(config.entryToleranceAtrMult * atr5M);

  if (alignedDirection === 'NEUTRAL') {
    checklist.push(
      {
        id: 'liquidity',
        label: 'Liquidity level identified',
        status: liquidityLevels.length > 0 ? 'PASSED' : 'WAITING',
        detail: `${liquidityLevels.length} active levels tracked (PDL/PDH, Asian, 15M swing).`,
      },
      { id: 'sweep', label: `Sweep ≥ ${config.sweepAtrMult} ATR ($${minSweepUsd.toFixed(2)})`, status: 'WAITING', detail: 'Waiting for aligned 1H & 4H bias.' },
      { id: 'shift', label: '5M structure shift (12 candles)', status: 'WAITING', detail: 'Waiting for sweep reclaim.' },
      { id: 'fvg', label: `Fair value gap ≥ ${config.fvgAtrMult} ATR ($${minFvgUsd.toFixed(2)})`, status: 'WAITING', detail: 'Waiting for structure shift.' },
      { id: 'entry', label: 'Entry window & expiry', status: 'WAITING', detail: 'No active entry setup.' },
      { id: 'costs', label: 'Spread + commission ≤ 10% stop', status: 'WAITING', detail: 'Awaiting valid stop distance.' },
      { id: 'target', label: 'Opposing liquidity target ≥ 2R', status: 'WAITING', detail: 'Awaiting valid entry and stop.' },
    );

    return {
      market: 'XAUUSD',
      ruleVersion: GOLD_RULE_VERSION,
      paperTestOnly: config.paperTestOnly,
      dataStatus,
      dataSource: snapshot.dataSource,
      priceLabel: PRICE_LABEL,
      lastDataTime: snapshot.lastUpdatedIso ?? (lastCandle ? new Date(lastCandle.closeTime).toISOString() : null),
      dataAgeMinutes,
      atr5M,
      atrPeriod,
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
      usdcadRate: snapshot.usdcadRate,
      riskUsage,
      defaultRisk: null,
      newsBlocked,
      nearestHighImpactEvent,
    };
  }

  const sideNeeded = alignedDirection === 'BUY' ? 'sell_side' : 'buy_side';
  const candidateLiquidity = liquidityLevels.filter((l) => l.side === sideNeeded);
  if (candidateLiquidity.length > 0) {
    checklist.push({
      id: 'liquidity',
      label: 'Liquidity level identified',
      status: 'PASSED',
      detail: candidateLiquidity.map((l) => `${l.label} ($${l.price.toFixed(2)})`).join(' · '),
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

  const sweep = findGoldLiquiditySweep(closed5M, alignedDirection, liquidityLevels, minSweepUsd);
  if (sweep) {
    checklist.push({
      id: 'sweep',
      label: `Sweep ≥ ${config.sweepAtrMult} ATR ($${minSweepUsd.toFixed(2)})`,
      status: 'PASSED',
      detail: `${sweep.liquidity.label} ($${sweep.liquidity.price.toFixed(2)}) swept by $${sweep.sweepDepthPips.toFixed(2)}, reclaimed in ${sweep.candlesToReclaim} candle(s).`,
    });
  } else {
    rejectionReasons.push(`No liquidity sweep ≥ ${config.sweepAtrMult} ATR ($${minSweepUsd.toFixed(2)}) with 3-candle reclaim.`);
    checklist.push({
      id: 'sweep',
      label: `Sweep ≥ ${config.sweepAtrMult} ATR ($${minSweepUsd.toFixed(2)})`,
      status: 'WAITING',
      detail: `Waiting for sweep ≥ $${minSweepUsd.toFixed(2)} and close back inside within 3 candles.`,
    });
  }

  const shift = sweep ? findGoldStructureShift(closed5M, sweep) : null;
  if (shift) {
    checklist.push({
      id: 'shift',
      label: '5M structure shift (12 candles)',
      status: 'PASSED',
      detail: `Closed ${alignedDirection === 'BUY' ? 'above' : 'below'} $${shift.brokenSwingPrice.toFixed(2)} (${shift.candlesAfterReclaim} candles after reclaim).`,
    });
  } else {
    if (sweep) rejectionReasons.push('No 5M structure shift within 12 candles after sweep reclaim.');
    checklist.push({
      id: 'shift',
      label: '5M structure shift (12 candles)',
      status: 'WAITING',
      detail: 'Waiting for closed 5M break of latest prior swing.',
    });
  }

  const fvg =
    sweep && shift
      ? findGoldFairValueGap(closed5M, alignedDirection, Math.max(2, sweep.reclaimIndex + 1), minFvgUsd)
      : null;
  if (fvg) {
    checklist.push({
      id: 'fvg',
      label: `Fair value gap ≥ ${config.fvgAtrMult} ATR ($${minFvgUsd.toFixed(2)})`,
      status: 'PASSED',
      detail: `$${fvg.sizePips.toFixed(2)} FVG ($${fvg.lower.toFixed(2)} – $${fvg.upper.toFixed(2)}), midpoint $${fvg.midpoint.toFixed(2)}.`,
    });
  } else {
    if (shift) rejectionReasons.push(`No Fair Value Gap ≥ ${config.fvgAtrMult} ATR ($${minFvgUsd.toFixed(2)}) after shift.`);
    checklist.push({
      id: 'fvg',
      label: `Fair value gap ≥ ${config.fvgAtrMult} ATR ($${minFvgUsd.toFixed(2)})`,
      status: 'WAITING',
      detail: `Waiting for 3-candle imbalance ≥ $${minFvgUsd.toFixed(2)}.`,
    });
  }

  if (!sweep || !shift || !fvg || !lastCandle) {
    checklist.push(
      { id: 'entry', label: 'Entry window & expiry', status: 'WAITING', detail: 'Awaiting valid FVG midpoint.' },
      { id: 'costs', label: 'Spread + commission ≤ 10% stop', status: 'WAITING', detail: 'Awaiting stop distance.' },
      { id: 'target', label: 'Opposing liquidity target ≥ 2R', status: 'WAITING', detail: 'Awaiting entry and stop.' },
    );
    return {
      market: 'XAUUSD',
      ruleVersion: GOLD_RULE_VERSION,
      paperTestOnly: config.paperTestOnly,
      dataStatus,
      dataSource: snapshot.dataSource,
      priceLabel: PRICE_LABEL,
      lastDataTime: snapshot.lastUpdatedIso ?? (lastCandle ? new Date(lastCandle.closeTime).toISOString() : null),
      dataAgeMinutes,
      atr5M,
      atrPeriod,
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
      usdcadRate: snapshot.usdcadRate,
      riskUsage,
      defaultRisk: null,
      newsBlocked,
      nearestHighImpactEvent,
    };
  }

  const entry = fvg.midpoint;
  const stop =
    alignedDirection === 'BUY'
      ? round2(sweep.sweepPrice - stopBufferUsd)
      : round2(sweep.sweepPrice + stopBufferUsd);
  const stopDistanceUsd = round2(
    alignedDirection === 'BUY' ? entry - stop : stop - entry,
  );

  const opposingSide = alignedDirection === 'BUY' ? 'buy_side' : 'sell_side';
  const opposingCandidates = liquidityLevels
    .filter((l) => l.side === opposingSide)
    .filter((l) => (alignedDirection === 'BUY' ? l.price > entry : l.price < entry))
    .sort((a, b) => (alignedDirection === 'BUY' ? a.price - b.price : b.price - a.price));

  let chosenTarget: LiquidityLevel | null = null;
  let chosenRr = 0;
  let chosenRewardUsd = 0;

  for (const opp of opposingCandidates) {
    const rewardUsd = round2(alignedDirection === 'BUY' ? opp.price - entry : entry - opp.price);
    const rr = stopDistanceUsd > 0 ? rewardUsd / stopDistanceUsd : 0;
    if (rr >= MIN_RR_RATIO) {
      chosenTarget = opp;
      chosenRr = round2(rr);
      chosenRewardUsd = rewardUsd;
      break;
    }
  }

  const bestOpp = opposingCandidates[0] ?? null;
  const fallbackReward = bestOpp
    ? round2(alignedDirection === 'BUY' ? bestOpp.price - entry : entry - bestOpp.price)
    : 0;
  const fallbackRr = stopDistanceUsd > 0 ? round2(fallbackReward / stopDistanceUsd) : 0;

  const candlesSinceFvg = Math.max(0, closed5M.length - 1 - fvg.endIndex);
  const candlesRemaining = Math.max(0, SIGNAL_EXPIRY_CANDLES - candlesSinceFvg);
  const currentPrice = lastCandle.close;
  const entryDistanceUsd = round2(
    alignedDirection === 'BUY' ? currentPrice - entry : entry - currentPrice,
  );

  const postFvgCandles = closed5M.slice(fvg.endIndex + 1);
  const hitStopFirst = postFvgCandles.some((c) =>
    alignedDirection === 'BUY' ? c.low <= stop : c.high >= stop,
  );
  const targetPriceForExpiry = chosenTarget?.price ?? bestOpp?.price ?? null;
  const hitTargetFirst =
    targetPriceForExpiry !== null &&
    postFvgCandles.some((c) =>
      alignedDirection === 'BUY' ? c.high >= targetPriceForExpiry : c.low <= targetPriceForExpiry,
    );

  const entryExpired = candlesSinceFvg >= SIGNAL_EXPIRY_CANDLES;
  const entryMissed = entryDistanceUsd > maxEntrySlippageUsd;

  if (entryExpired) {
    rejectionReasons.push(`Setup expired (${candlesSinceFvg} closed 5M candles since FVG; max ${SIGNAL_EXPIRY_CANDLES}).`);
    checklist.push({ id: 'entry', label: 'Entry window & expiry', status: 'FAILED', detail: `Expired after ${candlesSinceFvg} candles.` });
  } else if (hitStopFirst) {
    rejectionReasons.push('Stop loss level was reached before entry.');
    checklist.push({ id: 'entry', label: 'Entry window & expiry', status: 'FAILED', detail: `Stop ($${stop.toFixed(2)}) reached before fill.` });
  } else if (hitTargetFirst) {
    rejectionReasons.push('Target was reached before entry (setup missed).');
    checklist.push({ id: 'entry', label: 'Entry window & expiry', status: 'FAILED', detail: `Target ($${targetPriceForExpiry?.toFixed(2)}) reached before fill.` });
  } else if (entryMissed) {
    rejectionReasons.push(`Entry missed: price ($${currentPrice.toFixed(2)}) is $${entryDistanceUsd.toFixed(2)} worse than midpoint (max $${maxEntrySlippageUsd.toFixed(2)}).`);
    checklist.push({ id: 'entry', label: 'Entry window & expiry', status: 'FAILED', detail: `Price $${entryDistanceUsd.toFixed(2)} worse than $${entry.toFixed(2)} midpoint.` });
  } else {
    checklist.push({
      id: 'entry',
      label: 'Entry window & expiry',
      status: 'PASSED',
      detail: `Midpoint $${entry.toFixed(2)} active · ${candlesRemaining} candles left.`,
    });
  }

  let defaultRisk: GoldRiskCalculation | null = null;
  if (
    !brokerInputsComplete ||
    config.contractSize === null ||
    config.volumeMin === null ||
    config.volumeStep === null ||
    config.spreadUsd === null ||
    config.commissionUsdPerLot === null ||
    snapshot.usdcadRate === null
  ) {
    checklist.push({
      id: 'costs',
      label: 'Spread + commission ≤ 10% stop',
      status: 'WAITING',
      detail: 'Enter gold broker settings in Size tab.',
    });
  } else {
    defaultRisk = calculateGoldRisk({
      accountBalanceCad: config.accountBalanceCad,
      riskPct: config.riskPct,
      stopDistanceUsd,
      spreadUsd: config.spreadUsd,
      commissionUsdPerLot: config.commissionUsdPerLot,
      contractSize: config.contractSize,
      usdcadRate: snapshot.usdcadRate,
      volumeMin: config.volumeMin,
      volumeStep: config.volumeStep,
    });

    const costShare = stopDistanceUsd > 0 ? defaultRisk.costUsdPerOz / stopDistanceUsd : 1;
    if (stopDistanceUsd <= 0 || costShare > MAX_COST_SHARE_OF_STOP) {
      rejectionReasons.push(
        `Spread + commission ($${defaultRisk.costUsdPerOz.toFixed(2)}/oz) exceeds 10% of stop ($${stopDistanceUsd.toFixed(2)} = ${(costShare * 100).toFixed(1)}%).`,
      );
      checklist.push({
        id: 'costs',
        label: 'Spread + commission ≤ 10% stop',
        status: 'FAILED',
        detail: `$${defaultRisk.costUsdPerOz.toFixed(2)} / $${stopDistanceUsd.toFixed(2)} = ${(costShare * 100).toFixed(1)}% (limit 10.0%).`,
      });
    } else {
      checklist.push({
        id: 'costs',
        label: 'Spread + commission ≤ 10% stop',
        status: 'PASSED',
        detail: `$${defaultRisk.costUsdPerOz.toFixed(2)} / $${stopDistanceUsd.toFixed(2)} = ${(costShare * 100).toFixed(1)}% (within 10% limit).`,
      });
    }

    if (defaultRisk.skip) {
      rejectionReasons.push(defaultRisk.skipReason ?? 'Minimum gold lot exceeds allowed risk.');
    }
  }

  if (chosenTarget) {
    checklist.push({
      id: 'target',
      label: 'Opposing liquidity target ≥ 2R',
      status: 'PASSED',
      detail: `${chosenTarget.label} ($${chosenTarget.price.toFixed(2)}) offers ${chosenRr.toFixed(2)}R ($${chosenRewardUsd.toFixed(2)}).`,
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
      detail: bestOpp ? `Best opposing level (${bestOpp.label}) is ${fallbackRr.toFixed(2)}R (need ≥ 2.00R).` : 'No opposing liquidity found.',
    });
  }

  const hasFailures = rejectionReasons.length > 0;
  const decision: DecisionState = hasFailures ? 'WAIT' : alignedDirection;

  const activeSignal: GoldSignal | null =
    !hasFailures && chosenTarget
      ? {
          id: `XAU-${alignedDirection}-${fvg.endTime}-${GOLD_RULE_VERSION}`,
          direction: alignedDirection,
          entry,
          stop,
          target: chosenTarget.price,
          targetLabel: chosenTarget.label,
          stopDistanceUsd,
          rewardUsd: chosenRewardUsd,
          rrRatio: chosenRr,
          atr5M,
          candlesSinceFvg,
          candlesRemaining,
          expiresInMinutes: candlesRemaining * 5,
          entryDistanceUsd,
          sweep,
          structureShift: shift,
          fvg,
          ruleVersion: GOLD_RULE_VERSION,
          paperTestOnly: config.paperTestOnly,
          evaluatedAt: snapshot.nowIso,
        }
      : null;

  return {
    market: 'XAUUSD',
    ruleVersion: GOLD_RULE_VERSION,
    paperTestOnly: config.paperTestOnly,
    dataStatus,
    dataSource: snapshot.dataSource,
    priceLabel: PRICE_LABEL,
    lastDataTime: snapshot.lastUpdatedIso ?? new Date(lastCandle.closeTime).toISOString(),
    dataAgeMinutes,
    atr5M,
    atrPeriod,
    decision,
    noTradeToday: !activeSignal && !newsBlocked && dataStatus === 'OK',
    brokerInputsComplete,
    headlineReason:
      decision === 'WAIT'
        ? rejectionReasons[0] ?? 'No trade today'
        : `${decision} gold setup aligned (${config.paperTestOnly ? 'PAPER TEST ONLY' : 'ALL RULES PASSED'}).`,
    rejectionReasons,
    activeSignal,
    checklist,
    bias1H,
    bias4H,
    liquidityLevels,
    usdcadRate: snapshot.usdcadRate,
    riskUsage,
    defaultRisk,
    newsBlocked,
    nearestHighImpactEvent,
  };
}
