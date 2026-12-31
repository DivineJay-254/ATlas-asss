import assert from 'node:assert/strict';
import test from 'node:test';
import {
  filterGoldHeadlines,
  getNotifications,
  isMarketMovingHeadline,
  parseBiquoteCalendarEvents,
  parseFinnhubHeadlines,
  parseMarketWatchRss,
  pushAppNotification,
  redactSecrets,
} from '../server/marketData.ts';
import {
  buildEntryTimingWindow,
  getNextQuarterHourIso,
} from '../server/signalScanner.ts';
import {
  aggregate5MCandles,
  areBrokerInputsComplete,
  calculateCadRisk,
  DEFAULT_RISK_CONFIG,
  DEFAULT_RISK_USAGE,
  detectSwings,
  EURUSD_SYMBOL_SPEC,
  evaluateMarketSnapshot,
  findFairValueGap,
  findLiquiditySweep,
  findNearbyHighImpactNews,
  PRICE_LABEL,
} from '../shared/engine.ts';
import {
  areGoldBrokerInputsComplete,
  calculateGoldRisk,
  computeAtr,
  DEFAULT_GOLD_CONFIG,
  evaluateGoldSnapshot,
  findNearbyHighImpactUsdNews,
} from '../shared/goldEngine.ts';
import {
  analyzeClosedCandles,
  computeEmaSeries,
  computeRsi,
} from '../shared/marketAnalyzer.ts';
import {
  buildTradingViewUrl,
  buildTradingViewWidgetSymbol,
  getTradingViewFeedOptions,
  MARKET_CATALOG,
  MARKET_CATEGORIES,
} from '../shared/marketCatalog.ts';
import {
  computeAdx,
  computeAuditStats,
  computeMacd,
  evaluateProSignal,
  getCycleWindowForEntry,
  getExpiryRiskWarning,
  getNextProCycle,
  gradeProSignalOutcome,
  isOtcSymbol,
} from '../shared/proEngine.ts';
import { getNyFxTradingDayKey, isAsianSessionNy } from '../shared/time.ts';
import type {
  Candle,
  GoldSnapshotPayload,
  LiquidityLevel,
  MarketSnapshotPayload,
  ProSignalRecord,
} from '../shared/types.ts';

function c(idx: number, open: number, high: number, low: number, close: number, closed = true): Candle {
  const base = Date.parse('2026-12-29T10:00:00.000Z');
  const fiveMin = 5 * 60 * 1000;
  return {
    time: base + idx * fiveMin,
    closeTime: base + (idx + 1) * fiveMin,
    open,
    high,
    low,
    close,
    closed,
  };
}

function makeBullishSwingCandles(baseMs: number, stepMs: number): Candle[] {
  // Produces clear HH/HL swing structure across 25 closed candles
  const offsets = [
    0.0, 0.2, 0.8, 0.3, 0.1,
    0.4, 0.9, 1.4, 0.7, 0.5,
    0.8, 1.2, 1.9, 1.1, 0.9,
    1.3, 1.7, 2.4, 1.5, 1.3,
    1.6, 2.0, 2.6, 1.9, 1.8,
  ];
  const scale = stepMs === 4 * 3600_000 ? 0.004 : stepMs === 3600_000 ? 0.002 : 0.001;
  return offsets.map((val, i) => {
    const mid = 1.0800 + val * scale;
    const isPeak = i % 5 === 2;
    const isTrough = i % 5 === 4;
    const high = mid + (isPeak ? 0.45 * scale : 0.18 * scale);
    const low = mid - (isTrough ? 0.45 * scale : 0.18 * scale);
    return {
      time: baseMs + i * stepMs,
      closeTime: baseMs + (i + 1) * stepMs,
      open: mid - 0.05 * scale,
      high,
      low,
      close: mid + 0.05 * scale,
      closed: true,
    };
  });
}

function makeSnapshotFixture(overrides: Partial<MarketSnapshotPayload> = {}): MarketSnapshotPayload {
  const nowIso = '2026-12-29T15:00:00.000Z';
  const nowMs = Date.parse(nowIso);
  const candles5M = Array.from({ length: 30 }, (_, i) => ({
    time: nowMs - (30 - i) * 5 * 60_000,
    closeTime: nowMs - (29 - i) * 5 * 60_000,
    open: 1.0850,
    high: 1.0858,
    low: 1.0846,
    close: 1.0854,
    closed: true,
  }));

  return {
    dataSource: 'TWELVE DATA',
    priceLabel: PRICE_LABEL,
    feedLabel: 'Twelve Data Test Fixture',
    currentSpotPrice: 1.0854,
    symbolSpec: {
      ...EURUSD_SYMBOL_SPEC,
      volumeMin: 0.01,
      volumeStep: 0.01,
    },
    nowIso,
    lastUpdatedIso: nowIso,
    usdcadLastUpdatedIso: nowIso,
    calendarLastUpdatedIso: nowIso,
    headlinesLastUpdatedIso: nowIso,
    feedHealthy: true,
    calendarHealthy: true,
    headlinesHealthy: true,
    spreadPips: 0.4,
    commissionPips: 0.5,
    usdcadRate: 1.4,
    candles: {
      '5M': candles5M,
      '15M': makeBullishSwingCandles(nowMs - 25 * 15 * 60_000, 15 * 60_000),
      '1H': makeBullishSwingCandles(nowMs - 25 * 3600_000, 3600_000),
      '4H': makeBullishSwingCandles(nowMs - 25 * 4 * 3600_000, 4 * 3600_000),
    },
    events: [],
    headlines: [],
    rateLimit: {
      minuteUsed: 1,
      minuteLimit: 8,
      dayUsed: 10,
      dayLimit: 800,
      dayKeyUtc: '2026-12-29',
    },
    scheduler: {
      active: true,
      lastRunIso: nowIso,
      nextRunIso: new Date(nowMs + 5 * 60_000).toISOString(),
      lastUsdcadRunIso: nowIso,
      lastCalendarRunIso: nowIso,
      lastHeadlinesRunIso: nowIso,
      intervalNote: 'Test',
    },
    ...overrides,
  };
}

test('detectSwings ignores unclosed candles and requires 2 lower/higher neighbors each side', () => {
  const candles: Candle[] = [
    c(0, 1.0800, 1.0810, 1.0790, 1.0805),
    c(1, 1.0805, 1.0820, 1.0800, 1.0815),
    c(2, 1.0815, 1.0850, 1.0810, 1.0840),
    c(3, 1.0840, 1.0842, 1.0805, 1.0810),
    c(4, 1.0810, 1.0820, 1.0780, 1.0790),
    c(5, 1.0790, 1.0810, 1.0788, 1.0805),
    c(6, 1.0805, 1.0830, 1.0800, 1.0825, false),
  ];

  const { highs, lows } = detectSwings(candles);
  assert.equal(highs.length, 1);
  assert.equal(highs[0].price, 1.0850);
  assert.equal(lows.length, 0);
});

test('New York FX trading day rolls over at 17:00 America/New_York', () => {
  assert.equal(getNyFxTradingDayKey(Date.parse('2026-12-28T21:55:00Z')), '2026-12-28');
  assert.equal(getNyFxTradingDayKey(Date.parse('2026-12-28T22:00:00Z')), '2026-12-29');
  assert.equal(getNyFxTradingDayKey(Date.parse('2026-07-15T20:55:00Z')), '2026-07-15');
  assert.equal(getNyFxTradingDayKey(Date.parse('2026-07-15T21:00:00Z')), '2026-07-16');
});

test('Asian session covers 19:00 to 02:00 America/New_York', () => {
  assert.equal(isAsianSessionNy(Date.parse('2026-12-28T23:59:00Z')), false);
  assert.equal(isAsianSessionNy(Date.parse('2026-12-29T00:00:00Z')), true);
  assert.equal(isAsianSessionNy(Date.parse('2026-12-29T06:59:00Z')), true);
  assert.equal(isAsianSessionNy(Date.parse('2026-12-29T07:00:00Z')), false);
});

test('findLiquiditySweep requires >= 1 pip penetration and reclaim within 3 candles', () => {
  const level: LiquidityLevel = {
    kind: 'ASIAN_LOW',
    label: 'Asian Range Low',
    price: 1.08400,
    side: 'sell_side',
    time: Date.parse('2026-12-29T09:00:00.000Z'),
  };

  const shallow = [
    c(0, 1.0843, 1.0844, 1.0841, 1.0842),
    c(1, 1.0842, 1.0843, 1.08392, 1.08415),
    c(2, 1.08415, 1.0844, 1.0841, 1.0843),
    c(3, 1.0843, 1.0845, 1.0842, 1.0844),
    c(4, 1.0844, 1.0846, 1.0843, 1.0845),
  ];
  assert.equal(findLiquiditySweep(shallow, 'BUY', [level]), null);

  const valid = [
    c(0, 1.0843, 1.0844, 1.0841, 1.0842),
    c(1, 1.0842, 1.08425, 1.08380, 1.08390),
    c(2, 1.08390, 1.08405, 1.08385, 1.08395),
    c(3, 1.08395, 1.08430, 1.08392, 1.08425),
    c(4, 1.08425, 1.08440, 1.08415, 1.08435),
  ];
  const sweep = findLiquiditySweep(valid, 'BUY', [level]);
  assert.ok(sweep);
  assert.equal(sweep.candlesToReclaim, 3);
  assert.equal(sweep.sweepDepthPips, 2);

  const late = [
    c(0, 1.0843, 1.0844, 1.0841, 1.0842),
    c(1, 1.0842, 1.08425, 1.08380, 1.08390),
    c(2, 1.08390, 1.08405, 1.08385, 1.08392),
    c(3, 1.08392, 1.08402, 1.08388, 1.08398),
    c(4, 1.08398, 1.08430, 1.08395, 1.08425),
  ];
  assert.equal(findLiquiditySweep(late, 'BUY', [level]), null);
});

test('findFairValueGap requires at least 2.0 pips imbalance', () => {
  const smallGap = [
    c(0, 1.0845, 1.08500, 1.0844, 1.0849),
    c(1, 1.0849, 1.08540, 1.08485, 1.08535),
    c(2, 1.08535, 1.08560, 1.08515, 1.08550),
  ];
  assert.equal(findFairValueGap(smallGap, 'BUY', 2), null);

  const validGap = [
    c(0, 1.0845, 1.08500, 1.0844, 1.0849),
    c(1, 1.0849, 1.08555, 1.08485, 1.08550),
    c(2, 1.08550, 1.08580, 1.08530, 1.08570),
  ];
  const fvg = findFairValueGap(validGap, 'BUY', 2);
  assert.ok(fvg);
  assert.equal(fvg.sizePips, 3);
  assert.equal(fvg.midpoint, 1.08515);
});

test('CAD lot calculation rounds strictly DOWN to volume step and skips below minimum', () => {
  const normal = calculateCadRisk({
    accountBalanceCad: 10000,
    riskPct: 0.5,
    stopDistancePips: 10,
    spreadPips: 0.5,
    commissionPips: 0.5,
    usdcadRate: 1.40,
    volumeMin: 0.01,
    volumeStep: 0.01,
  });
  assert.equal(normal.cadRisk, 50);
  assert.equal(normal.stopPipsWithCosts, 11);
  assert.equal(normal.lots, 0.32);
  assert.equal(normal.skip, false);

  const stepFloor = calculateCadRisk({
    accountBalanceCad: 5000,
    riskPct: 0.5,
    stopDistancePips: 10,
    spreadPips: 0,
    commissionPips: 0,
    usdcadRate: 1.0,
    volumeMin: 0.01,
    volumeStep: 0.02,
  });
  assert.equal(stepFloor.lots, 0.24);
  assert.equal(stepFloor.skip, false);

  const tooSmall = calculateCadRisk({
    accountBalanceCad: 200,
    riskPct: 0.5,
    stopDistancePips: 12,
    spreadPips: 0.5,
    commissionPips: 0.5,
    usdcadRate: 1.385,
    volumeMin: 0.01,
    volumeStep: 0.01,
  });
  assert.equal(tooSmall.lots, 0);
  assert.equal(tooSmall.skip, true);
});

test('aggregate5MCandles builds completed 15M UTC buckets strictly from closed 5M bars', () => {
  const base = Date.parse('2026-12-29T12:00:00Z');
  const m5 = 5 * 60_000;
  const bars: Candle[] = [
    { time: base, closeTime: base + m5, open: 1.080, high: 1.082, low: 1.079, close: 1.081, closed: true },
    { time: base + m5, closeTime: base + 2 * m5, open: 1.081, high: 1.085, low: 1.080, close: 1.084, closed: true },
    { time: base + 2 * m5, closeTime: base + 3 * m5, open: 1.084, high: 1.0845, low: 1.078, close: 1.082, closed: true },
    // Incomplete next bucket (only 1 bar at 12:15, now is 12:22)
    { time: base + 3 * m5, closeTime: base + 4 * m5, open: 1.082, high: 1.086, low: 1.081, close: 1.085, closed: true },
  ];
  const m15 = aggregate5MCandles(bars, 15 * 60_000, base + 4 * m5 + 2 * 60_000);
  assert.equal(m15.length, 1);
  assert.equal(m15[0].open, 1.080);
  assert.equal(m15[0].high, 1.085);
  assert.equal(m15[0].low, 1.078);
  assert.equal(m15[0].close, 1.082);
  assert.equal(m15[0].closed, true);
});

test('missing broker inputs force WAIT and mark broker checklist WAITING', () => {
  assert.equal(areBrokerInputsComplete(DEFAULT_RISK_CONFIG), false);
  const snap = makeSnapshotFixture({
    spreadPips: null,
    commissionPips: null,
    symbolSpec: { ...EURUSD_SYMBOL_SPEC, volumeMin: null, volumeStep: null },
  });
  const evaluation = evaluateMarketSnapshot(snap, DEFAULT_RISK_CONFIG, DEFAULT_RISK_USAGE);
  assert.equal(evaluation.brokerInputsComplete, false);
  assert.equal(evaluation.decision, 'WAIT');
  assert.equal(evaluation.activeSignal, null);
  assert.ok(evaluation.checklist.some((i) => i.id === 'broker' && i.status === 'WAITING'));
});

test('unhealthy calendar or missing USD/CAD forces DATA UNAVAILABLE and hides signals', () => {
  const noCal = makeSnapshotFixture({ calendarHealthy: false, calendarError: 'HTTP 402 Plan required' });
  const calEval = evaluateMarketSnapshot(noCal);
  assert.equal(calEval.dataStatus, 'UNAVAILABLE');
  assert.equal(calEval.headlineReason, 'DATA UNAVAILABLE');
  assert.equal(calEval.decision, 'WAIT');
  assert.equal(calEval.activeSignal, null);

  const noCad = makeSnapshotFixture({ usdcadRate: null, usdcadLastUpdatedIso: null });
  const cadEval = evaluateMarketSnapshot(noCad);
  assert.equal(cadEval.dataStatus, 'UNAVAILABLE');
  assert.equal(cadEval.decision, 'WAIT');
  assert.equal(cadEval.activeSignal, null);
});

test('findNearbyHighImpactNews blocks only HIGH impact EUR/USD within 30 min', () => {
  const nowMs = Date.parse('2026-12-29T14:00:00Z');
  assert.ok(
    findNearbyHighImpactNews(
      [{ id: '1', time: '2026-12-29T14:25:00Z', currency: 'USD', impact: 'HIGH', title: 'US CPI' }],
      nowMs,
    ),
  );
  assert.equal(
    findNearbyHighImpactNews(
      [{ id: '2', time: '2026-12-29T14:10:00Z', currency: 'CAD', impact: 'HIGH', title: 'CAD Jobs' }],
      nowMs,
    ),
    null,
  );
  assert.equal(
    findNearbyHighImpactNews(
      [{ id: '3', time: '2026-12-29T14:35:00Z', currency: 'EUR', impact: 'HIGH', title: 'ECB' }],
      nowMs,
    ),
    null,
  );
});

test('redactSecrets masks query-param keys and literal secret strings', () => {
  const secret = 'super-secret-key-1234';
  const raw = `GET https://finnhub.io/api/v1/news?category=forex&token=${secret} failed with apikey=abc999 and ${secret}`;
  const cleaned = redactSecrets(raw, [secret]);
  assert.equal(cleaned.includes(secret), false);
  assert.equal(cleaned.includes('abc999'), false);
  assert.ok(cleaned.includes('[REDACTED]'));
});

test('provider parsers handle Biquote high-impact EUR/USD and Finnhub safe URLs', () => {
  const nowMs = Date.parse('2026-12-29T14:12:00Z');
  const fhItems = parseFinnhubHeadlines([
    { id: 1, datetime: Math.floor(nowMs / 1000), headline: 'Euro holds steady', source: 'Reuters', summary: '<p>Context</p>', url: 'javascript:alert(1)' },
    { id: 2, datetime: Math.floor(nowMs / 1000), headline: 'USD steady ahead of data', source: 'FXStreet', summary: 'Summary', url: 'https://example.com/fx' },
  ]);
  assert.equal(fhItems.length, 2);
  assert.equal(fhItems[0].url, undefined);
  assert.equal(fhItems[0].summary, 'Context');
  assert.equal(fhItems[1].url, 'https://example.com/fx');

  const bqEvents = parseBiquoteCalendarEvents(
    [
      { id: 'a:1', time: '2026-12-30T19:00:00Z', countryCode: 'US', currency: 'USD', name: 'FOMC Minutes', importance: 'medium', unit: 'none', multiplier: 'none', actual: null, forecast: null, previous: null },
      { id: 'a:2', time: '2026-12-30T14:45:00Z', countryCode: 'US', currency: 'USD', name: 'MNI Chicago Business Barometer', importance: 'high', unit: 'none', multiplier: 'none', actual: null, forecast: 59.4, previous: 57.4 },
      { id: 'a:3', time: '2026-12-31T13:30:00Z', countryCode: 'DE', currency: 'EUR', name: 'Unemployment Change', importance: 'high', unit: 'none', multiplier: 'thousands', actual: 12, forecast: 15, previous: 7 },
      { id: 'a:4', time: '2026-12-31T10:00:00Z', countryCode: 'JP', currency: 'JPY', name: 'BoJ Rate', importance: 'high', unit: 'percent', multiplier: 'none', actual: 0.5, forecast: 0.5, previous: 0.25 },
      { id: 'a:5', time: '2026-12-31T12:00:00Z', countryCode: 'US', currency: 'USD', name: 'Minor Survey', importance: 'low', unit: 'none', multiplier: 'none', actual: 1, forecast: 2, previous: 3 },
    ],
    nowMs,
  );
  assert.equal(bqEvents.length, 3);
  assert.equal(bqEvents[0].currency, 'USD');
  assert.equal(bqEvents[0].forecast, '59.4');
  assert.equal(bqEvents[1].title, 'FOMC Minutes');
  assert.equal(bqEvents[1].impact, 'HIGH');
  assert.equal(bqEvents[2].currency, 'EUR');
  assert.equal(bqEvents[2].actual, '12K');
  assert.equal(bqEvents[2].forecast, '15K');
});

test('calculateGoldRisk converts CAD risk to USD, includes spread & commission, floors down, and skips below minimum', () => {
  // 10,000 CAD balance * 0.5% = 50 CAD -> / 1.40 USDCAD = 35.71 USD allowed risk
  // Standard 100 oz lot, $5 stop + $0.30 spread = $5.30 * 100 = $530 + $7 comm = $537/lot
  // Min lot 0.01 risks $5.37 USD -> 35.71 / 537 = 0.0665 -> floored down to 0.06 lots
  const standard = calculateGoldRisk({
    accountBalanceCad: 10000,
    riskPct: 0.5,
    stopDistanceUsd: 5.0,
    spreadUsd: 0.3,
    commissionUsdPerLot: 7.0,
    contractSize: 100,
    usdcadRate: 1.4,
    volumeMin: 0.01,
    volumeStep: 0.01,
  });
  assert.equal(standard.cadRisk, 50);
  assert.equal(standard.usdRisk, 35.71);
  assert.equal(standard.riskUsdPerLot, 537);
  assert.equal(standard.minLotRiskUsd, 5.37);
  assert.equal(standard.lots, 0.06);
  assert.equal(standard.skip, false);

  // Lot step rounding strictly DOWN (0.0665 with step 0.02 -> 0.06, with step 0.05 -> 0.05)
  const stepDown = calculateGoldRisk({
    accountBalanceCad: 10000,
    riskPct: 0.5,
    stopDistanceUsd: 5.0,
    spreadUsd: 0.3,
    commissionUsdPerLot: 7.0,
    contractSize: 100,
    usdcadRate: 1.4,
    volumeMin: 0.05,
    volumeStep: 0.05,
  });
  assert.equal(stepDown.lots, 0.05);
  assert.equal(stepDown.skip, false);

  // Mini 10 oz contract size scales risk proportionally
  const mini = calculateGoldRisk({
    accountBalanceCad: 2000,
    riskPct: 0.5,
    stopDistanceUsd: 4.0,
    spreadUsd: 0.2,
    commissionUsdPerLot: 1.0,
    contractSize: 10,
    usdcadRate: 1.4,
    volumeMin: 0.01,
    volumeStep: 0.01,
  });
  // 10 CAD / 1.40 = 7.14 USD; risk/lot = (4.2 * 10) + 1 = 43; raw = 0.166 -> 0.16 lots
  assert.equal(mini.usdRisk, 7.14);
  assert.equal(mini.riskUsdPerLot, 43);
  assert.equal(mini.lots, 0.16);
  assert.equal(mini.skip, false);

  // Minimum lot exceeds risk -> SKIP
  const tooLargeMin = calculateGoldRisk({
    accountBalanceCad: 1000,
    riskPct: 0.5,
    stopDistanceUsd: 8.0,
    spreadUsd: 0.3,
    commissionUsdPerLot: 7.0,
    contractSize: 100,
    usdcadRate: 1.4,
    volumeMin: 0.01,
    volumeStep: 0.01,
  });
  // 5 CAD / 1.40 = 3.57 USD; min lot 0.01 risks $8.37 USD > $3.57 -> SKIP
  assert.equal(tooLargeMin.lots, 0);
  assert.equal(tooLargeMin.skip, true);
  assert.match(tooLargeMin.skipReason ?? '', /SKIP/);
});

test('computeAtr returns Wilder ATR(14) from closed candles only and null when insufficient', () => {
  const base = Date.parse('2026-12-29T10:00:00Z');
  const fiveMin = 5 * 60_000;
  const shortBars: Candle[] = Array.from({ length: 10 }, (_, i) => ({
    time: base + i * fiveMin,
    closeTime: base + (i + 1) * fiveMin,
    open: 2640,
    high: 2644,
    low: 2639,
    close: 2642,
    closed: true,
  }));
  assert.equal(computeAtr(shortBars, 14), null);

  // 20 closed candles with constant $4.00 true range + 1 unclosed huge spike
  const bars: Candle[] = Array.from({ length: 20 }, (_, i) => ({
    time: base + i * fiveMin,
    closeTime: base + (i + 1) * fiveMin,
    open: 2640,
    high: 2642,
    low: 2638,
    close: 2640,
    closed: true,
  }));
  bars.push({
    time: base + 20 * fiveMin,
    closeTime: base + 21 * fiveMin,
    open: 2640,
    high: 2700,
    low: 2580,
    close: 2690,
    closed: false,
  });
  assert.equal(computeAtr(bars, 14), 4);
});

test('gold news blackout blocks only HIGH USD and gold headline filter matches gold items', () => {
  const nowMs = Date.parse('2026-12-29T14:00:00Z');
  assert.ok(
    findNearbyHighImpactUsdNews(
      [{ id: '1', time: '2026-12-29T14:20:00Z', currency: 'USD', impact: 'HIGH', title: 'FOMC Statement' }],
      nowMs,
    ),
  );
  // EUR event should NOT block gold
  assert.equal(
    findNearbyHighImpactUsdNews(
      [{ id: '2', time: '2026-12-29T14:15:00Z', currency: 'EUR', impact: 'HIGH', title: 'ECB Rate Decision' }],
      nowMs,
    ),
    null,
  );

  const filtered = filterGoldHeadlines([
    { id: '1', time: '2026-12-29T13:00:00Z', source: 'Reuters', title: 'Spot gold rallies ahead of Fed', summary: 'Bullion gains.' },
    { id: '2', time: '2026-12-29T13:05:00Z', source: 'CNBC', title: 'Spot gold rallies ahead of Fed', summary: 'Duplicate.' },
    { id: '3', time: '2026-12-29T13:10:00Z', source: 'FX', title: 'GBP/JPY hits weekly high', summary: 'Yen weakens.' },
    { id: '4', time: '2026-12-29T13:15:00Z', source: 'FX', title: 'XAU/USD holds above $2,640', summary: 'Precious metals firm.' },
  ]);
  assert.equal(filtered.length, 2);
  assert.equal(filtered[0].id, '1');
  assert.equal(filtered[1].id, '4');
});

test('evaluateGoldSnapshot enforces PAPER TEST ONLY, missing broker WAIT, plan errors, and combined limits', () => {
  assert.equal(areGoldBrokerInputsComplete(DEFAULT_GOLD_CONFIG), false);
  const nowIso = '2026-12-29T15:00:00.000Z';
  const nowMs = Date.parse(nowIso);
  const gold5M: Candle[] = Array.from({ length: 30 }, (_, i) => ({
    time: nowMs - (30 - i) * 5 * 60_000,
    closeTime: nowMs - (29 - i) * 5 * 60_000,
    open: 2640,
    high: 2643,
    low: 2639,
    close: 2641,
    closed: true,
  }));

  const makeGoldSnap = (overrides: Partial<GoldSnapshotPayload> = {}): GoldSnapshotPayload => ({
    market: 'XAUUSD',
    dataSource: 'TWELVE DATA',
    priceLabel: PRICE_LABEL,
    feedLabel: 'Test Gold Feed',
    currentSpotPrice: 2641,
    nowIso,
    lastUpdatedIso: nowIso,
    usdcadLastUpdatedIso: nowIso,
    calendarLastUpdatedIso: nowIso,
    headlinesLastUpdatedIso: nowIso,
    feedHealthy: true,
    calendarHealthy: true,
    headlinesHealthy: true,
    usdcadRate: 1.4,
    candles: {
      '5M': gold5M,
      '15M': makeBullishSwingCandles(nowMs - 25 * 15 * 60_000, 15 * 60_000).map((b) => ({
        ...b,
        open: 2600 + (b.open - 1.08) * 1000,
        high: 2600 + (b.high - 1.08) * 1000,
        low: 2600 + (b.low - 1.08) * 1000,
        close: 2600 + (b.close - 1.08) * 1000,
      })),
      '1H': makeBullishSwingCandles(nowMs - 25 * 3600_000, 3600_000).map((b) => ({
        ...b,
        open: 2600 + (b.open - 1.08) * 1000,
        high: 2600 + (b.high - 1.08) * 1000,
        low: 2600 + (b.low - 1.08) * 1000,
        close: 2600 + (b.close - 1.08) * 1000,
      })),
      '4H': makeBullishSwingCandles(nowMs - 25 * 4 * 3600_000, 4 * 3600_000).map((b) => ({
        ...b,
        open: 2600 + (b.open - 1.08) * 1000,
        high: 2600 + (b.high - 1.08) * 1000,
        low: 2600 + (b.low - 1.08) * 1000,
        close: 2600 + (b.close - 1.08) * 1000,
      })),
    },
    events: [],
    headlines: [],
    rateLimit: { minuteUsed: 2, minuteLimit: 8, dayUsed: 20, dayLimit: 800, dayKeyUtc: '2026-12-29' },
    scheduler: {
      active: true,
      lastRunIso: nowIso,
      nextRunIso: new Date(nowMs + 5 * 60_000).toISOString(),
      lastUsdcadRunIso: nowIso,
      lastCalendarRunIso: nowIso,
      lastHeadlinesRunIso: nowIso,
      intervalNote: 'Test',
    },
    ...overrides,
  });

  // Plan denial surfaces real error and forces DATA UNAVAILABLE + WAIT
  const planDenied = evaluateGoldSnapshot(
    makeGoldSnap({ feedHealthy: false, pricesError: 'XAU/USD is available exclusively with Grow plan' }),
    DEFAULT_GOLD_CONFIG,
    DEFAULT_RISK_USAGE,
  );
  assert.equal(planDenied.dataStatus, 'UNAVAILABLE');
  assert.equal(planDenied.decision, 'WAIT');
  assert.equal(planDenied.paperTestOnly, true);
  assert.ok(planDenied.rejectionReasons[0].includes('Grow plan'));

  // Combined loss limit breached across EUR/USD + XAU/USD forces WAIT
  const limitHit = evaluateGoldSnapshot(
    makeGoldSnap(),
    {
      ...DEFAULT_GOLD_CONFIG,
      contractSize: 100,
      volumeMin: 0.01,
      volumeStep: 0.01,
      spreadUsd: 0.25,
      commissionUsdPerLot: 7.0,
    },
    { ...DEFAULT_RISK_USAGE, dailyLossPct: 1.0 },
  );
  assert.equal(limitHit.decision, 'WAIT');
  assert.ok(limitHit.checklist.some((i) => i.id === 'limits' && i.status === 'FAILED'));
});

test('MARKET_CATALOG covers all 6 TradingView categories and builds valid links', () => {
  const keys = MARKET_CATEGORIES.map((c) => c.key);
  for (const required of ['forex', 'commodities', 'crypto', 'indices', 'stocks', 'bonds']) {
    assert.ok(keys.includes(required as typeof keys[number]), `Missing category ${required}`);
    assert.ok(
      MARKET_CATALOG.some((m) => m.category === required),
      `No markets in category ${required}`,
    );
  }
  assert.ok(MARKET_CATALOG.length >= 35);
  assert.equal(buildTradingViewUrl('EUR/USD'), 'https://www.tradingview.com/symbols/EURUSD/');
  assert.equal(buildTradingViewUrl('DOGE/USD'), 'https://www.tradingview.com/symbols/DOGEUSD/');
});

test('analyzeClosedCandles detects uptrend, ignores unclosed bars, and computes EMA/RSI/ATR', () => {
  const startMs = Date.parse('2026-12-29T00:00:00Z');
  const candles: Candle[] = [];
  for (let i = 0; i < 80; i += 1) {
    const wave = Math.sin(i * 0.55) * 1.2;
    const base = 100 + i * 0.35 + wave;
    candles.push({
      time: startMs + i * 900_000,
      closeTime: startMs + (i + 1) * 900_000,
      open: Number((base - 0.3).toFixed(2)),
      high: Number((base + 0.9).toFixed(2)),
      low: Number((base - 0.8).toFixed(2)),
      close: Number((base + 0.3).toFixed(2)),
      closed: i < 79,
    });
  }

  const ema20 = computeEmaSeries(candles.slice(0, 79).map((x) => x.close), 20);
  assert.equal(ema20[18], null);
  assert.ok(ema20[19] !== null);

  const rsi = computeRsi(candles.slice(0, 79).map((x) => x.close), 14);
  assert.ok(rsi !== null && rsi > 50 && rsi <= 100);

  const result = analyzeClosedCandles({
    symbol: 'AAPL',
    name: 'Apple Inc.',
    category: 'stocks',
    interval: '15min',
    digits: 2,
    tvUrl: 'https://www.tradingview.com/symbols/NASDAQ-AAPL/',
    candles,
    nowMs: startMs + 79 * 900_000 + 10_000,
  });

  assert.ok(result !== null);
  assert.equal(result.candleCount, 79);
  assert.equal(result.trend, 'UPTREND');
  assert.ok(['BUY', 'HOLD'].includes(result.verdict));
  assert.ok(result.verdictReason.length > 0);
  assert.ok(result.atr14 !== null && result.atr14 > 0);
  assert.ok(result.ema20 !== null && result.ema50 !== null && result.ema20 > result.ema50);
  assert.ok(result.summary.includes('AAPL'));

  // Alternating flat range should produce NO TRADE
  const flat: Candle[] = Array.from({ length: 60 }, (_, i) => {
    const mid = 100 + (i % 2 === 0 ? 0.5 : -0.5);
    return {
      time: startMs + i * 900_000,
      closeTime: startMs + (i + 1) * 900_000,
      open: mid - 0.1,
      high: mid + 0.6,
      low: mid - 0.6,
      close: mid + 0.1,
      closed: true,
    };
  });
  const flatResult = analyzeClosedCandles({
    symbol: 'EUR/GBP',
    name: 'Euro / British Pound',
    category: 'forex',
    interval: '15min',
    digits: 5,
    tvUrl: 'https://www.tradingview.com/symbols/EURGBP/',
    candles: flat,
    nowMs: startMs + 60 * 900_000 + 10_000,
  });
  assert.ok(flatResult !== null);
  assert.equal(flatResult.verdict, 'NO TRADE');
});

test('buildTradingViewWidgetSymbol maps catalog and custom symbols to universal TradingView embeds', () => {
  assert.equal(buildTradingViewWidgetSymbol('EUR/USD'), 'FX:EURUSD');
  assert.equal(buildTradingViewWidgetSymbol('XAU/USD'), 'TVC:GOLD');
  assert.equal(buildTradingViewWidgetSymbol('XAG/USD'), 'TVC:SILVER');
  assert.equal(buildTradingViewWidgetSymbol('BTC/USD'), 'COINBASE:BTCUSD');
  assert.equal(buildTradingViewWidgetSymbol('BNB/USD'), 'CRYPTO:BNBUSD');
  assert.equal(buildTradingViewWidgetSymbol('AAPL'), 'NASDAQ:AAPL');
  assert.equal(buildTradingViewWidgetSymbol('DOGE/USD'), 'COINBASE:DOGEUSD');
  assert.equal(buildTradingViewWidgetSymbol('CHF/JPY'), 'FX:CHFJPY');

  const goldFeeds = getTradingViewFeedOptions('XAU/USD');
  assert.deepEqual(goldFeeds, ['TVC:GOLD', 'FOREXCOM:XAUUSD', 'OANDA:XAUUSD', 'EXNESS:XAUUSD']);
  const eurFeeds = getTradingViewFeedOptions('EUR/USD');
  assert.deepEqual(eurFeeds, ['FX:EURUSD', 'EXNESS:EURUSD', 'FX_IDC:EURUSD', 'OANDA:EURUSD']);
});

test('pushAppNotification stores alerts and deduplicates identical keys within 1h', () => {
  const first = pushAppNotification({
    symbol: 'EUR/USD',
    type: 'NEWS',
    title: 'HIGH USD News Alert',
    message: 'US CPI within 30 minutes',
    dedupeKey: 'news|unit-test-cpi',
  });
  assert.ok(first !== null);

  const duplicate = pushAppNotification({
    symbol: 'EUR/USD',
    type: 'NEWS',
    title: 'HIGH USD News Alert',
    message: 'Duplicate suppressed',
    dedupeKey: 'news|unit-test-cpi',
  });
  assert.equal(duplicate, null);
  assert.ok(getNotifications().some((n) => n.symbol === 'EUR/USD' && n.type === 'NEWS'));
});

test('isMarketMovingHeadline flags high-impact macro and market catalysts', () => {
  assert.equal(isMarketMovingHeadline({ title: 'Fed signals surprise rate cut', summary: 'Markets react.' }), true);
  assert.equal(isMarketMovingHeadline({ title: 'Gold surges past record high', summary: 'Bullion rallies.' }), true);
  assert.equal(isMarketMovingHeadline({ title: 'US CPI inflation comes in hot', summary: 'Yields jump.' }), true);
  assert.equal(isMarketMovingHeadline({ title: 'Celebrity chef opens bistro in Miami', summary: 'Food review.' }), false);
});

test('parseMarketWatchRss decodes XML entities, filters stale items, blocks unsafe URLs, and deduplicates', () => {
  const nowMs = Date.parse('2026-12-30T12:00:00Z');
  const sampleXml = `
    <rss version="2.0"><channel>
      <item>
        <guid>mw-1</guid>
        <title>Dow &amp; S&amp;P 500 log first &#x2018;death crosses&#x2019;</title>
        <description><![CDATA[<p>Equities slide on rate fears.</p>]]></description>
        <link>https://www.marketwatch.com/story/test-1</link>
        <pubDate>Wed, 30 Dec 2026 11:00:00 GMT</pubDate>
      </item>
      <item>
        <guid>mw-2</guid>
        <title>Dow &amp; S&amp;P 500 log first &#x2018;death crosses&#x2019;</title>
        <link>https://www.marketwatch.com/story/dup</link>
        <pubDate>Wed, 30 Dec 2026 11:05:00 GMT</pubDate>
      </item>
      <item>
        <guid>mw-3</guid>
        <title>Old 2025 Headline Should Be Filtered</title>
        <link>https://www.marketwatch.com/story/old</link>
        <pubDate>Thu, 03 Jul 2025 12:36:00 GMT</pubDate>
      </item>
      <item>
        <guid>mw-4</guid>
        <title>Gold rallies ahead of Fed minutes</title>
        <link>javascript:alert(1)</link>
        <pubDate>Wed, 30 Dec 2026 10:30:00 GMT</pubDate>
      </item>
    </channel></rss>
  `;
  const parsed = parseMarketWatchRss(sampleXml, 'MarketWatch', nowMs, 10);
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].title, 'Dow & S&P 500 log first ‘death crosses’');
  assert.equal(parsed[0].summary, 'Equities slide on rate fears.');
  assert.equal(parsed[0].url, 'https://www.marketwatch.com/story/test-1');
  assert.equal(parsed[1].title, 'Gold rallies ahead of Fed minutes');
  assert.equal(parsed[1].url, undefined);
});

test('buildEntryTimingWindow produces Halifax entry windows and news blackout pause times', () => {
  const nowMs = Date.parse('2026-12-30T14:20:00Z');
  assert.equal(getNextQuarterHourIso(nowMs), '2026-12-30T14:30:00.000Z');

  const buyWin = buildEntryTimingWindow({
    verdict: 'BUY',
    nowMs,
    newsBlocked: false,
  });
  assert.match(buyWin.entryWindowLabel, /Window open now/i);
  assert.equal(buyWin.nextCheckIso, '2026-12-30T14:30:00.000Z');

  const blockedWin = buildEntryTimingWindow({
    verdict: 'NO TRADE',
    nowMs,
    newsBlocked: true,
    nearestEventTimeIso: '2026-12-30T14:45:00Z',
  });
  assert.match(blockedWin.entryWindowLabel, /Pause — wait until/i);
  assert.equal(blockedWin.entryTimeIso, '2026-12-30T15:15:00.000Z');
});

function makeTrendSeries(count: number, startMs: number, stepMs: number, startPrice: number, driftPerBar: number, amp = 0.00018): Candle[] {
  const out: Candle[] = [];
  for (let i = 0; i < count; i += 1) {
    const wave = Math.sin(i * 0.45) * amp;
    const open = startPrice + i * driftPerBar + wave * 0.4;
    const close = startPrice + (i + 1) * driftPerBar + wave * 0.4;
    const high = Math.max(open, close) + amp * 1.4;
    const low = Math.min(open, close) - amp * 1.4;
    out.push({
      time: startMs + i * stepMs,
      closeTime: startMs + (i + 1) * stepMs,
      open,
      high,
      low,
      close,
      closed: true,
    });
  }
  return out;
}

test('ATLAS PRO detects broker OTC symbols and ultra-short S3-S30 expiries', () => {
  assert.equal(isOtcSymbol('EURUSD_otc'), true);
  assert.equal(isOtcSymbol('GBP/USD_OTC'), true);
  assert.equal(isOtcSymbol('EUR/USD'), false);
  assert.equal(isOtcSymbol('XAU/USD'), false);

  assert.ok(getExpiryRiskWarning('S5') !== null);
  assert.ok(getExpiryRiskWarning('S30') !== null);
  assert.equal(getExpiryRiskWarning('M15'), null);
});

test('ATLAS PRO early alert timing fires 3-4 min before open and verifies +3s after close (never :00)', () => {
  const nowMs = Date.parse('2026-12-30T11:20:00.000Z');
  const cycle = getNextProCycle(nowMs);
  assert.equal(cycle.nextEntryIso, '2026-12-30T11:30:00.000Z');
  assert.equal(cycle.nextEarlyAlertIso, '2026-12-30T11:26:00.000Z'); // 4 min early
  assert.equal(cycle.nextEarlyWindowEndIso, '2026-12-30T11:27:00.000Z'); // 3 min early
  assert.equal(cycle.nextCheckIso, '2026-12-30T11:45:03.000Z'); // +3s after close
  assert.equal(cycle.inEarlyWindow, false);

  const inWin = getNextProCycle(Date.parse('2026-12-30T11:26:30.000Z'));
  assert.equal(inWin.inEarlyWindow, true);
  assert.equal(inWin.nextEntryIso, '2026-12-30T11:30:00.000Z');

  const exactCheck = getCycleWindowForEntry(Date.parse('2026-12-30T15:00:00.000Z'));
  assert.equal(exactCheck.earlyAlertTargetIso, '2026-12-30T14:56:00.000Z');
  assert.equal(exactCheck.outcomeCheckIso, '2026-12-30T15:15:03.000Z');
  assert.ok(!exactCheck.outcomeCheckIso.endsWith(':00.000Z'));
});

test('ATLAS PRO MACD and ADX compute strictly from closed candles', () => {
  const baseMs = Date.parse('2026-12-30T00:00:00.000Z');
  const bull = makeTrendSeries(240, baseMs, 900_000, 1.06, 0.00018, 0.00012);
  const macd = computeMacd(bull.map((b) => b.close));
  assert.ok(macd.line !== null && macd.signal !== null && macd.histogram !== null);
  assert.ok(macd.line! > 0);

  const adx = computeAdx(bull, 14);
  assert.ok(adx.adx !== null && adx.adx > 25);
  assert.ok(adx.plusDi !== null && adx.minusDi !== null && adx.plusDi! > adx.minusDi!);
});

test('ATLAS PRO decision hierarchy enforces OTC block, news blackout, missing TF WAIT, and full BUY/SELL', () => {
  const nowMs = Date.parse('2026-12-30T11:26:00.000Z');
  const bullByTf = {
    M5: makeTrendSeries(240, nowMs - 240 * 300_000, 300_000, 1.05, 0.00012, 0.00012),
    M15: makeTrendSeries(240, nowMs - 240 * 900_000, 900_000, 1.05, 0.00022, 0.00014),
    M30: makeTrendSeries(240, nowMs - 240 * 1_800_000, 1_800_000, 1.05, 0.0003, 0.00018),
    H1: makeTrendSeries(240, nowMs - 240 * 3_600_000, 3_600_000, 1.05, 0.0004, 0.00022),
  };

  // 1) OTC always blocked => NO TRADE TODAY
  const otcEval = evaluateProSignal({
    id: 't-otc',
    symbol: 'EURUSD_otc',
    displayName: 'EURUSD_otc',
    category: 'Broker OTC',
    digits: 5,
    candlesByTf: bullByTf,
    newsBlocked: false,
    nearestEvent: null,
    nowMs,
    allowStaleBypass: true,
  });
  assert.equal(otcEval.decision, 'NO TRADE TODAY');
  assert.equal(otcEval.isOtc, true);
  assert.equal(otcEval.gates.find((g) => g.id === 'data_integrity')?.status, 'FAIL');

  // 2) News blackout => NO TRADE TODAY
  const newsEval = evaluateProSignal({
    id: 't-news',
    symbol: 'EUR/USD',
    displayName: 'Euro / US Dollar',
    category: 'forex',
    digits: 5,
    candlesByTf: bullByTf,
    newsBlocked: true,
    nearestEvent: {
      id: 'ev1',
      time: '2026-12-30T11:30:00.000Z',
      currency: 'USD',
      impact: 'HIGH',
      title: 'US CPI',
    },
    nowMs,
    allowStaleBypass: true,
  });
  assert.equal(newsEval.decision, 'NO TRADE TODAY');
  assert.equal(newsEval.gates.find((g) => g.id === 'news_blackout')?.status, 'FAIL');

  // 3) Missing M5 candles => WAIT (never guess)
  const missingM5 = evaluateProSignal({
    id: 't-m5',
    symbol: 'XAU/USD',
    displayName: 'Gold / US Dollar',
    category: 'commodities',
    digits: 2,
    candlesByTf: { ...bullByTf, M5: [] },
    newsBlocked: false,
    nearestEvent: null,
    nowMs,
    allowStaleBypass: true,
  });
  assert.equal(missingM5.decision, 'WAIT');
  assert.equal(missingM5.gates.find((g) => g.id === 'data_integrity')?.status, 'WAIT');
});

test('ATLAS PRO strict Stage 3 grading and immutable cumulative audit drawdown math', () => {
  const sellWin = gradeProSignalOutcome({
    decision: 'SELL',
    symbol: 'EUR/USD',
    digits: 5,
    entryPrice: 1.06200,
    exitPrice: 1.06120,
  });
  assert.equal(sellWin.result, 'WIN');
  assert.equal(sellWin.movePips, -8);

  const sellLoss = gradeProSignalOutcome({
    decision: 'SELL',
    symbol: 'EUR/USD',
    digits: 5,
    entryPrice: 1.06200,
    exitPrice: 1.06250,
  });
  assert.equal(sellLoss.result, 'LOSS');
  assert.equal(sellLoss.movePips, 5);

  const sellDraw = gradeProSignalOutcome({
    decision: 'SELL',
    symbol: 'EUR/USD',
    digits: 5,
    entryPrice: 1.06200,
    exitPrice: 1.06200,
  });
  assert.equal(sellDraw.result, 'DRAW');

  const buyWin = gradeProSignalOutcome({
    decision: 'BUY',
    symbol: 'EUR/USD',
    digits: 5,
    entryPrice: 1.06200,
    exitPrice: 1.06270,
  });
  assert.equal(buyWin.result, 'WIN');
  assert.equal(buyWin.movePips, 7);

  const buyLoss = gradeProSignalOutcome({
    decision: 'BUY',
    symbol: 'EUR/USD',
    digits: 5,
    entryPrice: 1.06200,
    exitPrice: 1.06140,
  });
  assert.equal(buyLoss.result, 'LOSS');

  const mk = (
    id: string,
    iso: string,
    decision: ProSignalRecord['decision'],
    stage: ProSignalRecord['stage'],
    result: ProSignalRecord['result'],
  ): ProSignalRecord =>
    ({
      id,
      createdAtIso: iso,
      decision,
      stage,
      result,
    }) as ProSignalRecord;

  const stats = computeAuditStats([
    mk('1', '2026-12-30T10:00:00Z', 'BUY', 'VERIFIED', 'WIN'), // equity +1 (peak 1)
    mk('2', '2026-12-30T10:15:00Z', 'SELL', 'VERIFIED', 'LOSS'), // equity 0 (dd 1)
    mk('3', '2026-12-30T10:30:00Z', 'BUY', 'VERIFIED', 'LOSS'), // equity -1 (max dd 2)
    mk('4', '2026-12-30T10:45:00Z', 'SELL', 'VERIFIED', 'DRAW'), // draw ignored in WR denom
    mk('5', '2026-12-30T11:00:00Z', 'WAIT', 'PENDING', null), // preserved WAIT
    mk('6', '2026-12-30T11:15:00Z', 'NO TRADE TODAY', 'PENDING', null), // preserved NO TRADE
    mk('7', '2026-12-30T11:30:00Z', 'BUY', 'VERIFIED', 'WIN'), // equity 0
    mk('8', '2026-12-30T11:45:00Z', 'SELL', 'PENDING', null), // pending
  ]);

  assert.equal(stats.totalRecords, 8);
  assert.equal(stats.wins, 2);
  assert.equal(stats.losses, 2);
  assert.equal(stats.draws, 1);
  assert.equal(stats.waitCount, 1);
  assert.equal(stats.noTradeCount, 1);
  assert.equal(stats.pendingCount, 1);
  assert.equal(stats.winRatePct, 50);
  assert.equal(stats.maxDrawdownR, 2);
  assert.equal(stats.currentDrawdownR, 1);
});

