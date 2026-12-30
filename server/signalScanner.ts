import { analyzeClosedCandles } from '../shared/marketAnalyzer.ts';
import {
  buildTradingViewWidgetSymbol,
  type CatalogMarket,
  MARKET_CATALOG,
} from '../shared/marketCatalog.ts';
import { formatHalifaxDateTime } from '../shared/time.ts';
import type {
  Candle,
  MarketSignalSummary,
  SignalsBoardPayload,
} from '../shared/types.ts';
import {
  getCurrentFeedsSnapshot,
  pushAppNotification,
} from './marketData.ts';

const BAR_MS = 15 * 60 * 1000;
const PRIORITY_REFRESH_MS = 60 * 1000;
const ROTATION_STEP_MS = 20 * 1000;
const ROTATION_BATCH_SIZE = 5;
const SIGNAL_NOTIFY_DEDUPE_MS = 30 * 60 * 1000;

const PRIORITY_SYMBOLS = new Set([
  'EUR/USD',
  'XAU/USD',
  'GBP/USD',
  'USD/JPY',
  'USD/CAD',
  'BTC/USD',
  'ETH/USD',
  'SPY',
  'QQQ',
  'AAPL',
  'NVDA',
]);

const YF_SYMBOL_MAP: Record<string, { ticker: string; proxyNote?: string }> = {
  'EUR/USD': { ticker: 'EURUSD=X' },
  'GBP/USD': { ticker: 'GBPUSD=X' },
  'USD/JPY': { ticker: 'USDJPY=X' },
  'USD/CAD': { ticker: 'USDCAD=X' },
  'AUD/USD': { ticker: 'AUDUSD=X' },
  'USD/CHF': { ticker: 'USDCHF=X' },
  'NZD/USD': { ticker: 'NZDUSD=X' },
  'EUR/GBP': { ticker: 'EURGBP=X' },
  'EUR/JPY': { ticker: 'EURJPY=X' },
  'GBP/JPY': { ticker: 'GBPJPY=X' },
  'XAU/USD': { ticker: 'GC=F', proxyNote: 'Gold futures proxy (GC=F) · verify spot on TradingView' },
  'XAG/USD': { ticker: 'SI=F', proxyNote: 'Silver futures proxy (SI=F) · verify spot on TradingView' },
  'BTC/USD': { ticker: 'BTC-USD' },
  'ETH/USD': { ticker: 'ETH-USD' },
  'SOL/USD': { ticker: 'SOL-USD' },
  'XRP/USD': { ticker: 'XRP-USD' },
  'BNB/USD': { ticker: 'BNB-USD' },
  'ADA/USD': { ticker: 'ADA-USD' },
};

function mapCatalogToLiveTicker(symbol: string): { ticker: string; proxyNote?: string } {
  const upper = symbol.trim().toUpperCase();
  if (YF_SYMBOL_MAP[upper]) return YF_SYMBOL_MAP[upper];
  return { ticker: upper };
}

interface YahooChartResponse {
  chart?: {
    result?: Array<{
      meta?: {
        regularMarketPrice?: number;
        regularMarketTime?: number;
        symbol?: string;
      };
      timestamp?: number[];
      indicators?: {
        quote?: Array<{
          open?: Array<number | null>;
          high?: Array<number | null>;
          low?: Array<number | null>;
          close?: Array<number | null>;
        }>;
      };
    }> | null;
    error?: { description?: string } | null;
  };
}

export function getNextQuarterHourIso(nowMs = Date.now()): string {
  const next = (Math.floor(nowMs / BAR_MS) + 1) * BAR_MS;
  return new Date(next).toISOString();
}

export function buildEntryTimingWindow(params: {
  verdict: 'BUY' | 'SELL' | 'HOLD' | 'NO TRADE';
  nowMs: number;
  newsBlocked: boolean;
  nearestEventTimeIso?: string | null;
}): { entryWindowLabel: string; entryTimeIso: string; nextCheckIso: string } {
  const nextCloseIso = getNextQuarterHourIso(params.nowMs);
  const nextCloseShort = formatHalifaxDateTime(nextCloseIso);

  if (params.newsBlocked && params.nearestEventTimeIso) {
    const evtMs = Date.parse(params.nearestEventTimeIso);
    const safeAfterMs = !Number.isNaN(evtMs) ? evtMs + 30 * 60 * 1000 : params.nowMs + 30 * 60 * 1000;
    const safeIso = new Date(safeAfterMs).toISOString();
    return {
      entryWindowLabel: `Pause — wait until ${formatHalifaxDateTime(safeIso)} (after news window)`,
      entryTimeIso: safeIso,
      nextCheckIso: safeIso,
    };
  }

  if (params.verdict === 'BUY' || params.verdict === 'SELL') {
    return {
      entryWindowLabel: `Window open now · confirm by next 15M close (${nextCloseShort})`,
      entryTimeIso: new Date(params.nowMs).toISOString(),
      nextCheckIso: nextCloseIso,
    };
  }

  if (params.verdict === 'HOLD') {
    return {
      entryWindowLabel: `Wait — re-check at next 15M close (${nextCloseShort})`,
      entryTimeIso: nextCloseIso,
      nextCheckIso: nextCloseIso,
    };
  }

  return {
    entryWindowLabel: `Stay out — next check ${nextCloseShort}`,
    entryTimeIso: nextCloseIso,
    nextCheckIso: nextCloseIso,
  };
}

function parseYahooCandles(data: YahooChartResponse, nowMs: number): {
  candles: Candle[];
  spotPrice: number | null;
} {
  const result = data.chart?.result?.[0];
  if (!result || !Array.isArray(result.timestamp) || !result.indicators?.quote?.[0]) {
    throw new Error(data.chart?.error?.description || 'Empty live candle response.');
  }

  const ts = result.timestamp;
  const q = result.indicators.quote[0];
  const opens = q.open ?? [];
  const highs = q.high ?? [];
  const lows = q.low ?? [];
  const closes = q.close ?? [];

  const candles: Candle[] = [];
  for (let i = 0; i < ts.length; i += 1) {
    const tSec = ts[i];
    const o = opens[i];
    const h = highs[i];
    const l = lows[i];
    const c = closes[i];
    if (
      typeof tSec !== 'number' ||
      typeof o !== 'number' ||
      typeof h !== 'number' ||
      typeof l !== 'number' ||
      typeof c !== 'number' ||
      !Number.isFinite(o) ||
      !Number.isFinite(h) ||
      !Number.isFinite(l) ||
      !Number.isFinite(c)
    ) {
      continue;
    }
    const openMs = tSec * 1000;
    const closeMs = openMs + BAR_MS;
    candles.push({
      time: openMs,
      closeTime: closeMs,
      open: o,
      high: h,
      low: l,
      close: c,
      // Strictly closed candles only
      closed: closeMs <= nowMs - 2_000,
    });
  }

  const spot =
    typeof result.meta?.regularMarketPrice === 'number' &&
    Number.isFinite(result.meta.regularMarketPrice)
      ? result.meta.regularMarketPrice
      : candles.at(-1)?.close ?? null;

  return { candles, spotPrice: spot };
}

async function fetchYahoo15m(ticker: string, timeoutMs = 9_000): Promise<YahooChartResponse> {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?interval=15m&range=5d`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        'User-Agent': 'Mozilla/5.0 ATLAS-Signal-Dashboard/3.0',
      },
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}: live quote feed error`);
    }
    return (await res.json()) as YahooChartResponse;
  } finally {
    clearTimeout(timer);
  }
}

const signalMap = new Map<string, MarketSignalSummary>();
const previousVerdicts = new Map<string, MarketSignalSummary['verdict']>();
let seededPriority = false;
let lastScanIso: string | null = null;
let liveUsdcadRate: number | null = null;
let liveUsdcadUpdatedIso: string | null = null;
let rotationCursor = 0;

type SignalsListener = () => void;
const signalsListeners = new Set<SignalsListener>();

export function subscribeSignalsUpdates(listener: SignalsListener): () => void {
  signalsListeners.add(listener);
  return () => {
    signalsListeners.delete(listener);
  };
}

function emitSignalsUpdate(): void {
  for (const fn of signalsListeners) {
    try {
      fn();
    } catch {
      // Ignore individual listener errors
    }
  }
}

function applyNewsOverride(
  symbol: string,
  baseVerdict: 'BUY' | 'SELL' | 'HOLD' | 'NO TRADE',
  baseReason: string,
  nowMs: number,
): {
  verdict: 'BUY' | 'SELL' | 'HOLD' | 'NO TRADE';
  verdictReason: string;
  newsBlocked: boolean;
  entryWindowLabel: string;
  entryTimeIso: string;
  nextCheckIso: string;
} {
  const feeds = getCurrentFeedsSnapshot();
  let blocked = false;
  let nearestEvent = null;

  if (symbol === 'EUR/USD' && feeds.eurUsdNewsBlocked) {
    blocked = true;
    nearestEvent = feeds.eurUsdNearestEvent;
  } else if (symbol === 'XAU/USD' && feeds.goldNewsBlocked) {
    blocked = true;
    nearestEvent = feeds.goldNearestEvent;
  }

  const verdict = blocked ? 'NO TRADE' : baseVerdict;
  const verdictReason = blocked
    ? `HIGH ${nearestEvent?.currency ?? 'USD'} news (${nearestEvent?.title ?? 'event'}) within 30 minutes — do not trade.`
    : baseReason;

  const timing = buildEntryTimingWindow({
    verdict,
    nowMs,
    newsBlocked: blocked,
    nearestEventTimeIso: nearestEvent?.time ?? null,
  });

  return {
    verdict,
    verdictReason,
    newsBlocked: blocked,
    ...timing,
  };
}

async function scanMarket(market: CatalogMarket, allowNotify: boolean): Promise<MarketSignalSummary> {
  const nowMs = Date.now();
  const { ticker, proxyNote } = mapCatalogToLiveTicker(market.symbol);
  const tvWidgetSymbol = buildTradingViewWidgetSymbol(market.symbol);

  try {
    const raw = await fetchYahoo15m(ticker);
    const { candles, spotPrice } = parseYahooCandles(raw, nowMs);

    if (market.symbol === 'USD/CAD' && spotPrice !== null && spotPrice > 0.5 && spotPrice < 3) {
      liveUsdcadRate = Number(spotPrice.toFixed(5));
      liveUsdcadUpdatedIso = new Date(nowMs).toISOString();
    }

    const analysis = analyzeClosedCandles({
      symbol: market.symbol,
      name: market.name,
      category: market.category,
      interval: '15min',
      digits: market.digits,
      tvUrl: market.tvUrl,
      candles,
      nowMs,
    });

    if (!analysis) {
      throw new Error('Not enough closed 15M candles yet.');
    }

    const evaluated = applyNewsOverride(
      market.symbol,
      analysis.verdict,
      analysis.verdictReason,
      nowMs,
    );

    const summary: MarketSignalSummary = {
      symbol: market.symbol,
      name: market.name,
      category: market.category,
      interval: '15min',
      digits: market.digits,
      verdict: evaluated.verdict,
      verdictReason: evaluated.verdictReason,
      entryWindowLabel: evaluated.entryWindowLabel,
      entryTimeIso: evaluated.entryTimeIso,
      nextCheckIso: evaluated.nextCheckIso,
      newsBlocked: evaluated.newsBlocked,
      dataProxyNote: proxyNote,
      trend: analysis.trend,
      lastClose: analysis.lastClose,
      periodChangePct: analysis.periodChangePct,
      rsi14: analysis.rsi14,
      atr14: analysis.atr14,
      ema20: analysis.ema20,
      ema50: analysis.ema50,
      support: analysis.support,
      resistance: analysis.resistance,
      updatedAtIso: new Date(nowMs).toISOString(),
      tvUrl: market.tvUrl,
      tvWidgetSymbol,
      autoTracked: market.autoTracked,
    };

    const prev = previousVerdicts.get(market.symbol);
    previousVerdicts.set(market.symbol, summary.verdict);
    signalMap.set(market.symbol, summary);

    // Notify on verdict changes after initial boot seed (never spam unchanged states)
    if (allowNotify && prev && prev !== summary.verdict) {
      const priceStr = summary.lastClose !== undefined ? summary.lastClose.toFixed(summary.digits) : '';
      pushAppNotification({
        symbol: summary.symbol,
        type: summary.verdict === 'PENDING' ? 'NO TRADE' : summary.verdict,
        title: `${summary.symbol}: ${summary.verdict} Signal`,
        message: `${summary.verdict}${priceStr ? ` @ ${priceStr}` : ''} · ${summary.entryWindowLabel} · ${summary.verdictReason}`,
        price: summary.lastClose,
        digits: summary.digits,
        dedupeKey: `sig|${summary.symbol}|${summary.verdict}`,
        dedupeMs: SIGNAL_NOTIFY_DEDUPE_MS,
      });
    }

    return summary;
  } catch (err) {
    const existing = signalMap.get(market.symbol);
    if (existing && existing.verdict !== 'PENDING') {
      return existing;
    }
    const fallback: MarketSignalSummary = {
      symbol: market.symbol,
      name: market.name,
      category: market.category,
      interval: '15min',
      digits: market.digits,
      verdict: 'PENDING',
      verdictReason: err instanceof Error ? err.message : 'Waiting for live candles.',
      tvUrl: market.tvUrl,
      tvWidgetSymbol,
      autoTracked: market.autoTracked,
      error: err instanceof Error ? err.message : 'Live candle fetch failed.',
    };
    signalMap.set(market.symbol, fallback);
    return fallback;
  }
}

async function runWithConcurrency(markets: CatalogMarket[], limit: number, allowNotify: boolean): Promise<void> {
  let idx = 0;
  const workers = Array.from({ length: Math.min(limit, markets.length) }, async () => {
    while (idx < markets.length) {
      const current = markets[idx];
      idx += 1;
      await scanMarket(current, allowNotify);
    }
  });
  await Promise.all(workers);
}

let inFlightPriority: Promise<void> | null = null;
let priorityTimer: NodeJS.Timeout | null = null;
let rotationTimer: NodeJS.Timeout | null = null;

export async function refreshPrioritySignals(): Promise<void> {
  if (inFlightPriority) return inFlightPriority;
  inFlightPriority = (async () => {
    try {
      const priorityMarkets = MARKET_CATALOG.filter((m) => PRIORITY_SYMBOLS.has(m.symbol));
      await runWithConcurrency(priorityMarkets, 3, seededPriority);
      seededPriority = true;
      lastScanIso = new Date().toISOString();
      emitSignalsUpdate();
    } finally {
      inFlightPriority = null;
    }
  })();
  return inFlightPriority;
}

async function scanNextRotationBatch(): Promise<void> {
  const rest = MARKET_CATALOG.filter((m) => !PRIORITY_SYMBOLS.has(m.symbol));
  if (rest.length === 0) return;

  const batch: CatalogMarket[] = [];
  for (let i = 0; i < Math.min(ROTATION_BATCH_SIZE, rest.length); i += 1) {
    batch.push(rest[(rotationCursor + i) % rest.length]);
  }
  rotationCursor = (rotationCursor + batch.length) % rest.length;

  await runWithConcurrency(batch, 2, true);
  lastScanIso = new Date().toISOString();
  emitSignalsUpdate();
}

export function startSignalScanner(): void {
  if (priorityTimer) return;

  void refreshPrioritySignals();
  // Seed first non-priority batch gently shortly after boot
  const bootBatch = setTimeout(() => {
    void scanNextRotationBatch();
  }, 4_000);
  bootBatch.unref?.();

  priorityTimer = setInterval(() => {
    void refreshPrioritySignals();
  }, PRIORITY_REFRESH_MS);
  priorityTimer.unref?.();

  rotationTimer = setInterval(() => {
    void scanNextRotationBatch();
  }, ROTATION_STEP_MS);
  rotationTimer.unref?.();
}

export function stopSignalScanner(): void {
  if (priorityTimer) clearInterval(priorityTimer);
  if (rotationTimer) clearInterval(rotationTimer);
  priorityTimer = null;
  rotationTimer = null;
}

export function getLiveUsdcadRate(): { rate: number | null; updatedIso: string | null } {
  return { rate: liveUsdcadRate, updatedIso: liveUsdcadUpdatedIso };
}

export function getSignalsBoardSnapshot(): SignalsBoardPayload {
  const nowMs = Date.now();
  const signals: MarketSignalSummary[] = MARKET_CATALOG.map((m) => {
    const existing = signalMap.get(m.symbol);
    if (!existing) {
      return {
        symbol: m.symbol,
        name: m.name,
        category: m.category,
        interval: '15min',
        digits: m.digits,
        verdict: 'PENDING',
        verdictReason: 'Queued for live 15M candle scan…',
        tvUrl: m.tvUrl,
        tvWidgetSymbol: buildTradingViewWidgetSymbol(m.symbol),
        autoTracked: m.autoTracked,
      };
    }
    if (existing.verdict === 'PENDING') return existing;

    // Re-evaluate live news blackout in real time on every read
    const reEval = applyNewsOverride(m.symbol, existing.verdict === 'NO TRADE' && existing.newsBlocked ? 'HOLD' : existing.verdict, existing.verdictReason, nowMs);
    if (existing.newsBlocked && !reEval.newsBlocked) {
      return {
        ...existing,
        newsBlocked: false,
        verdictReason: 'News blackout cleared — waiting for next 15M close scan.',
        entryWindowLabel: reEval.entryWindowLabel,
        entryTimeIso: reEval.entryTimeIso,
        nextCheckIso: reEval.nextCheckIso,
      };
    }
    if (reEval.newsBlocked && !existing.newsBlocked) {
      return {
        ...existing,
        verdict: 'NO TRADE',
        newsBlocked: true,
        verdictReason: reEval.verdictReason,
        entryWindowLabel: reEval.entryWindowLabel,
        entryTimeIso: reEval.entryTimeIso,
        nextCheckIso: reEval.nextCheckIso,
      };
    }
    return existing;
  });

  const scannedCount = signals.filter((s) => s.verdict !== 'PENDING').length;

  return {
    nowIso: new Date(nowMs).toISOString(),
    lastScanIso,
    scannedCount,
    totalCount: MARKET_CATALOG.length,
    usdcadRate: liveUsdcadRate,
    usdcadUpdatedIso: liveUsdcadUpdatedIso,
    sourceNote: 'Live closed 15M candles + Biquote high-impact news filter (verify on TradingView & broker)',
    signals,
  };
}

export async function checkLiveQuotesConnection(): Promise<{
  ok: boolean;
  httpStatus: number | null;
  latencyMs: number;
  message: string;
}> {
  const start = Date.now();
  try {
    const raw = await fetchYahoo15m('EURUSD=X', 8_000);
    const { candles, spotPrice } = parseYahooCandles(raw, Date.now());
    return {
      ok: candles.length >= 20,
      httpStatus: 200,
      latencyMs: Date.now() - start,
      message: `Connected. EUR/USD ${spotPrice?.toFixed(5) ?? 'n/a'} (${candles.filter((c) => c.closed).length} closed 15M bars).`,
    };
  } catch (err) {
    return {
      ok: false,
      httpStatus: null,
      latencyMs: Date.now() - start,
      message: err instanceof Error ? err.message : 'Live candle check failed.',
    };
  }
}
