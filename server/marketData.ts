import {
  aggregate5MCandles,
  EURUSD_SYMBOL_SPEC,
  PRICE_LABEL,
} from '../shared/engine.ts';
import type {
  Candle,
  ConnectionCheckResult,
  ConnectionsTestResponse,
  EconomicEvent,
  GoldSnapshotPayload,
  HeadlineItem,
  MarketSnapshotPayload,
  RateLimitStatus,
  SchedulerStatus,
} from '../shared/types.ts';

const FIVE_MIN_MS = 5 * 60 * 1000;
const FIFTEEN_MIN_MS = 15 * 60 * 1000;
const ONE_HOUR_MS = 60 * 60 * 1000;
const FOUR_HOUR_MS = 4 * 60 * 60 * 1000;
const CALENDAR_REFRESH_MS = 30 * 60 * 1000;
const HEADLINES_REFRESH_MS = 15 * 60 * 1000;
const MAX_CANDLE_BUFFER = 5000;
const POST_CLOSE_DELAY_MS = 8_000; // Wait 8s after each 5M UTC close before fetching EUR/USD
const GOLD_STAGGER_MS = 14_000; // Stagger XAU/USD +14s later to smooth minute rate limit usage

// Strictly under Twelve Data free limits (8 req/min, 800 req/day)
export const TWELVEDATA_MINUTE_LIMIT = 7;
export const TWELVEDATA_DAY_LIMIT = 790;

const USER_AGENT = 'ATLAS-Signal-Dashboard/2.0';

function roundTo(n: number, decimals: number): number {
  const factor = Math.pow(10, decimals);
  return Math.round(n * factor) / factor;
}

function round5(n: number): number {
  return roundTo(n, 5);
}

function getUtcDayKey(nowMs: number): string {
  return new Date(nowMs).toISOString().slice(0, 10);
}

/**
 * Strips API key query params and literal secret values from any error text.
 */
export function redactSecrets(input: string, extraSecrets: Array<string | undefined> = []): string {
  let out = input
    .replace(/([?&;\s]|^)((?:apikey|token|api_key)=)[^&\s"'<>]+/gi, '$1$2[REDACTED]')
    .replace(/(Bearer\s+)[A-Za-z0-9._-]+/gi, '$1[REDACTED]');

  for (const secret of extraSecrets) {
    if (secret && secret.trim().length >= 4) {
      out = out.split(secret.trim()).join('[REDACTED]');
    }
  }
  return out;
}

function getSecrets() {
  return {
    twelveDataKey: process.env.TWELVEDATA_KEY?.trim() || '',
    finnhubKey: process.env.FINNHUB_KEY?.trim() || '',
    geminiKey: process.env.GEMINI_API_KEY?.trim() || '',
  };
}

function allSecretValues(): string[] {
  const s = getSecrets();
  return [s.twelveDataKey, s.finnhubKey, s.geminiKey].filter(Boolean);
}

/**
 * Enforces strict Twelve Data rate limits (< 8 req/min and < 800 req/day UTC).
 */
export class TwelveDataRateLimiter {
  private readonly minuteLimit: number;
  private readonly dayLimit: number;
  private minuteTimestamps: number[] = [];
  private dayKeyUtc: string;
  private dayCount = 0;

  constructor(minuteLimit = TWELVEDATA_MINUTE_LIMIT, dayLimit = TWELVEDATA_DAY_LIMIT) {
    this.minuteLimit = minuteLimit;
    this.dayLimit = dayLimit;
    this.dayKeyUtc = getUtcDayKey(Date.now());
  }

  private prune(nowMs: number): void {
    const cutoff = nowMs - 60_000;
    this.minuteTimestamps = this.minuteTimestamps.filter((ts) => ts > cutoff);
    const key = getUtcDayKey(nowMs);
    if (key !== this.dayKeyUtc) {
      this.dayKeyUtc = key;
      this.dayCount = 0;
    }
  }

  canConsume(nowMs = Date.now()): { ok: boolean; reason?: string } {
    this.prune(nowMs);
    if (this.minuteTimestamps.length >= this.minuteLimit) {
      return {
        ok: false,
        reason: `Twelve Data minute budget reached (${this.minuteTimestamps.length}/${this.minuteLimit} req/min; keeping strictly under 8/min).`,
      };
    }
    if (this.dayCount >= this.dayLimit) {
      return {
        ok: false,
        reason: `Twelve Data daily budget reached (${this.dayCount}/${this.dayLimit} req/day; keeping strictly under 800/day).`,
      };
    }
    return { ok: true };
  }

  consume(nowMs = Date.now()): { ok: boolean; reason?: string } {
    const check = this.canConsume(nowMs);
    if (!check.ok) return check;
    this.minuteTimestamps.push(nowMs);
    this.dayCount += 1;
    return { ok: true };
  }

  getStatus(nowMs = Date.now()): RateLimitStatus {
    this.prune(nowMs);
    return {
      minuteUsed: this.minuteTimestamps.length,
      minuteLimit: 8,
      dayUsed: this.dayCount,
      dayLimit: 800,
      dayKeyUtc: this.dayKeyUtc,
    };
  }
}

export const twelveDataLimiter = new TwelveDataRateLimiter();

function safeHttpUrl(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return undefined;
  } catch {
    return undefined;
  }
}

function formatDateYmdUtc(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

function parseUtcTimestamp(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  // Already has timezone info (Z or ±HH:MM)
  if (/[zZ]|[+-]\d{2}:?\d{2}$/.test(trimmed)) {
    const ms = Date.parse(trimmed);
    return Number.isNaN(ms) ? null : ms;
  }
  const iso = `${trimmed.replace(' ', 'T')}Z`;
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? null : ms;
}

interface TwelveDataTimeSeriesResponse {
  status?: string;
  code?: number;
  message?: string;
  meta?: {
    symbol?: string;
    interval?: string;
    timezone?: string;
  };
  values?: Array<{
    datetime?: string;
    open?: string;
    high?: string;
    low?: string;
    close?: string;
  }>;
}

interface TwelveDataExchangeRateResponse {
  status?: string;
  code?: number;
  message?: string;
  symbol?: string;
  rate?: number;
  timestamp?: number;
}

interface BiquoteEventRaw {
  id?: string | number;
  time?: string;
  countryCode?: string;
  currency?: string;
  name?: string;
  importance?: string;
  unit?: string | null;
  multiplier?: string | null;
  actual?: number | string | null;
  forecast?: number | string | null;
  previous?: number | string | null;
}

const BIQUOTE_CALENDAR_URL = 'https://biquote.io/api/calendar';
const BIQUOTE_MIN_INTERVAL_MS = 10 * 60 * 1000;
const CRITICAL_MACRO_PATTERN = /\b(fomc|fed interest rate|ecb interest rate|non-?farm payroll|consumer price index|\bcpi\b|core pce)\b/i;

interface FinnhubNewsItemRaw {
  id?: number | string;
  category?: string;
  datetime?: number;
  headline?: string;
  source?: string;
  summary?: string;
  url?: string;
}

export function parseTwelveDataCandles(
  payload: TwelveDataTimeSeriesResponse,
  nowMs: number,
  decimals = 5,
): Candle[] {
  const values = payload.values;
  if (!Array.isArray(values)) return [];

  const parsed: Candle[] = [];
  for (const row of values) {
    if (!row || typeof row.datetime !== 'string') continue;
    const openMs = parseUtcTimestamp(row.datetime);
    if (openMs === null) continue;

    const o = Number(row.open);
    const h = Number(row.high);
    const l = Number(row.low);
    const c = Number(row.close);
    if (![o, h, l, c].every((n) => Number.isFinite(n) && n > 0)) continue;

    const closeTime = openMs + FIVE_MIN_MS;
    parsed.push({
      time: openMs,
      closeTime,
      open: roundTo(o, decimals),
      high: roundTo(Math.max(h, o, c), decimals),
      low: roundTo(Math.min(l, o, c), decimals),
      close: roundTo(c, decimals),
      closed: closeTime <= nowMs,
    });
  }

  const byTime = new Map<number, Candle>();
  for (const candle of parsed) {
    byTime.set(candle.time, candle);
  }
  return Array.from(byTime.values()).sort((a, b) => a.time - b.time);
}

function formatBiquoteValue(
  val: number | string | null | undefined,
  unit?: string | null,
  multiplier?: string | null,
): string | undefined {
  if (val === null || val === undefined || val === '') return undefined;
  const base = String(val).trim();
  if (!base) return undefined;
  const multRaw = (multiplier ?? '').trim().toLowerCase();
  const multSuffix =
    multRaw === 'thousands'
      ? 'K'
      : multRaw === 'millions'
        ? 'M'
        : multRaw === 'billions'
          ? 'B'
          : '';
  const unitRaw = (unit ?? '').trim().toLowerCase();
  const unitSuffix = unitRaw === 'percent' || unitRaw === '%' ? '%' : '';
  return `${base}${multSuffix}${unitSuffix}`.slice(0, 32);
}

/**
 * Parses Biquote's free keyless economic calendar JSON feed.
 * Keeps High-impact EUR and USD events (plus major central-bank/CPI/NFP/PCE releases
 * marked medium for safety). Includes actual, forecast, and previous values.
 */
export function parseBiquoteCalendarEvents(
  rawList: BiquoteEventRaw[],
  nowMs: number,
): EconomicEvent[] {
  if (!Array.isArray(rawList)) return [];

  const windowStart = nowMs - 24 * ONE_HOUR_MS;
  const windowEnd = nowMs + 7 * 24 * ONE_HOUR_MS;

  const events: EconomicEvent[] = [];
  let idx = 0;

  for (const raw of rawList) {
    if (!raw || typeof raw.name !== 'string' || typeof raw.time !== 'string') continue;

    const importanceRaw = (raw.importance ?? '').trim().toLowerCase();
    const isCritical = importanceRaw === 'medium' && CRITICAL_MACRO_PATTERN.test(raw.name);
    if (importanceRaw !== 'high' && !isCritical) continue;

    const currencyRaw = (raw.currency ?? '').trim().toUpperCase();
    const countryRaw = (raw.countryCode ?? '').trim().toUpperCase();
    const currency: 'EUR' | 'USD' | null =
      currencyRaw === 'EUR' || (!currencyRaw && (countryRaw === 'EU' || countryRaw === 'DE' || countryRaw === 'FR'))
        ? 'EUR'
        : currencyRaw === 'USD' || (!currencyRaw && countryRaw === 'US')
          ? 'USD'
          : null;
    if (!currency) continue;

    const eventMs = parseUtcTimestamp(raw.time);
    if (eventMs === null || eventMs < windowStart || eventMs > windowEnd) continue;

    idx += 1;
    events.push({
      id: `bq-${String(raw.id ?? `${currency}-${eventMs}-${idx}`)}`,
      time: new Date(eventMs).toISOString(),
      currency,
      impact: 'HIGH',
      title: raw.name.trim().slice(0, 180),
      forecast: formatBiquoteValue(raw.forecast, raw.unit, raw.multiplier),
      previous: formatBiquoteValue(raw.previous, raw.unit, raw.multiplier),
      actual: formatBiquoteValue(raw.actual, raw.unit, raw.multiplier),
    });
  }

  return events
    .sort((a, b) => Date.parse(a.time) - Date.parse(b.time))
    .slice(0, 40);
}

export function parseFinnhubHeadlines(
  rawList: FinnhubNewsItemRaw[],
  limit = 12,
): HeadlineItem[] {
  if (!Array.isArray(rawList)) return [];

  const items: HeadlineItem[] = [];
  for (const raw of rawList) {
    if (items.length >= limit) break;
    if (!raw || typeof raw.headline !== 'string') continue;
    const title = raw.headline.trim().slice(0, 240);
    if (!title) continue;

    const tsMs =
      typeof raw.datetime === 'number' && Number.isFinite(raw.datetime)
        ? raw.datetime * 1000
        : Date.now();

    const source =
      typeof raw.source === 'string' && raw.source.trim()
        ? raw.source.trim().slice(0, 80)
        : 'Finnhub';

    const summary =
      typeof raw.summary === 'string' && raw.summary.trim()
        ? raw.summary.replace(/<[^>]+>/g, '').trim().slice(0, 500)
        : title;

    items.push({
      id: `fh-${String(raw.id ?? tsMs)}-${items.length}`,
      time: new Date(tsMs).toISOString(),
      source,
      title,
      summary,
      url: safeHttpUrl(raw.url),
    });
  }

  return items;
}

const GOLD_HEADLINE_PATTERN = /\b(gold|xau|xau\/usd|xauusd|bullion|precious metal|precious metals|comex|spot gold|gold price|gold prices)\b/i;

/**
 * Filters Finnhub headlines strictly to gold-related items.
 */
export function filterGoldHeadlines(items: HeadlineItem[], limit = 12): HeadlineItem[] {
  const seenTitles = new Set<string>();
  const matches: HeadlineItem[] = [];

  for (const item of items) {
    const text = `${item.title} ${item.summary}`;
    if (!GOLD_HEADLINE_PATTERN.test(text)) continue;
    const key = item.title.toLowerCase();
    if (seenTitles.has(key)) continue;
    seenTitles.add(key);
    matches.push(item);
    if (matches.length >= limit) break;
  }

  return matches;
}

async function fetchJsonWithDetails<T>(
  url: string,
  timeoutMs = 10_000,
): Promise<{ status: number; data: T }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'application/json',
      },
    });
    const text = await res.text();
    let parsed: unknown = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = null;
    }

    if (!res.ok) {
      const looksLikeHtml = /^\s*<!doctype|^\s*<html/i.test(text);
      const apiMsg =
        parsed && typeof parsed === 'object'
          ? String(
              (parsed as Record<string, unknown>).message ??
                (parsed as Record<string, unknown>).error ??
                (parsed as Record<string, unknown>)['Error Message'] ??
                res.statusText,
            )
          : looksLikeHtml
            ? res.status === 429
              ? 'Rate limited by upstream feed.'
              : res.statusText || 'Upstream returned an HTML error page.'
            : text.slice(0, 220);
      const err = new Error(
        `HTTP ${res.status}: ${redactSecrets(apiMsg || res.statusText, allSecretValues())}`,
      ) as Error & { httpStatus?: number };
      err.httpStatus = res.status;
      throw err;
    }

    if (parsed === null) {
      const err = new Error(
        `Invalid JSON response (HTTP ${res.status}): ${redactSecrets(text.slice(0, 180), allSecretValues())}`,
      ) as Error & { httpStatus?: number };
      err.httpStatus = res.status;
      throw err;
    }

    return { status: res.status, data: parsed as T };
  } finally {
    clearTimeout(timer);
  }
}

function mergeCandles(existing: Candle[], incoming: Candle[], nowMs: number): Candle[] {
  const map = new Map<number, Candle>();
  for (const c of existing) {
    map.set(c.time, { ...c, closed: c.closeTime <= nowMs });
  }
  for (const c of incoming) {
    map.set(c.time, { ...c, closed: c.closeTime <= nowMs });
  }
  const merged = Array.from(map.values()).sort((a, b) => a.time - b.time);
  return merged.length > MAX_CANDLE_BUFFER ? merged.slice(-MAX_CANDLE_BUFFER) : merged;
}

// Persistent in-memory live state populated strictly by the scheduled server fetches
const state = {
  candles5M: [] as Candle[],
  currentSpotPrice: null as number | null,
  pricesLastUpdatedIso: null as string | null,
  pricesHealthy: false,
  pricesError: undefined as string | undefined,

  goldCandles5M: [] as Candle[],
  goldSpotPrice: null as number | null,
  goldLastUpdatedIso: null as string | null,
  goldHealthy: false,
  goldError: undefined as string | undefined,

  usdcadRate: null as number | null,
  usdcadLastUpdatedIso: null as string | null,
  usdcadError: undefined as string | undefined,

  events: [] as EconomicEvent[],
  calendarLastUpdatedIso: null as string | null,
  calendarHealthy: false,
  calendarError: undefined as string | undefined,
  calendarSource: null as 'BIQUOTE' | null,
  calendarNote: undefined as string | undefined,
  bqLastFetchMs: 0,
  bqCachedRawCount: 0,

  headlines: [] as HeadlineItem[],
  goldHeadlines: [] as HeadlineItem[],
  headlinesLastUpdatedIso: null as string | null,
  headlinesHealthy: false,
  headlinesError: undefined as string | undefined,

  schedulerActive: false,
  lastRunIso: null as string | null,
  nextRunIso: null as string | null,
  lastUsdcadRunIso: null as string | null,
  lastCalendarRunIso: null as string | null,
  lastHeadlinesRunIso: null as string | null,
};

type SnapshotListener = (snapshot: MarketSnapshotPayload) => void;
const listeners = new Set<SnapshotListener>();

export function subscribeSnapshotUpdates(listener: SnapshotListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function emitSnapshotUpdate(): void {
  if (listeners.size === 0) return;
  const snap = getCurrentMarketSnapshot();
  for (const fn of listeners) {
    try {
      fn(snap);
    } catch {
      // Ignore individual listener errors
    }
  }
}

async function fetchEurUsd5M(isInitialBackfill: boolean): Promise<void> {
  const { twelveDataKey } = getSecrets();
  if (!twelveDataKey) {
    state.pricesHealthy = false;
    state.pricesError = 'TWELVEDATA_KEY is not configured in server secrets.';
    return;
  }

  const slot = twelveDataLimiter.consume();
  if (!slot.ok) {
    state.pricesError = slot.reason;
    return;
  }

  const outputsize = isInitialBackfill || state.candles5M.length < 200 ? 5000 : 12;
  const url =
    `https://api.twelvedata.com/time_series` +
    `?symbol=${encodeURIComponent('EUR/USD')}` +
    `&interval=5min` +
    `&outputsize=${outputsize}` +
    `&timezone=UTC` +
    `&apikey=${encodeURIComponent(twelveDataKey)}`;

  try {
    const { data } = await fetchJsonWithDetails<TwelveDataTimeSeriesResponse>(url, 12_000);
    if (data.status === 'error' || (data.code && data.code >= 400)) {
      throw new Error(redactSecrets(data.message || 'Twelve Data returned an error.', allSecretValues()));
    }

    const nowMs = Date.now();
    const parsed = parseTwelveDataCandles(data, nowMs);
    if (parsed.length === 0) {
      throw new Error('Twelve Data returned zero valid EUR/USD 5M candles.');
    }

    state.candles5M = mergeCandles(state.candles5M, parsed, nowMs);
    const closed = state.candles5M.filter((c) => c.closed);
    if (closed.length < 10) {
      state.pricesHealthy = false;
      state.pricesError = `Insufficient closed 5M candles received (${closed.length}).`;
      return;
    }

    const latestClosed = closed[closed.length - 1];
    state.currentSpotPrice = latestClosed.close;
    state.pricesLastUpdatedIso = new Date(latestClosed.closeTime).toISOString();
    state.pricesHealthy = true;
    state.pricesError = undefined;
  } catch (err) {
    const msg = redactSecrets(
      err instanceof Error ? err.message : 'Failed to fetch EUR/USD 5M candles from Twelve Data.',
      allSecretValues(),
    );
    state.pricesError = msg;
    // Keep any prior buffered candles only so timestamps remain visible, but mark unhealthy if none
    if (state.candles5M.length < 10) {
      state.pricesHealthy = false;
    }
    console.warn('[ATLAS][TwelveData 5M]', msg);
  }
}

async function fetchXauUsd5M(isInitialBackfill: boolean): Promise<void> {
  const { twelveDataKey } = getSecrets();
  if (!twelveDataKey) {
    state.goldHealthy = false;
    state.goldError = 'TWELVEDATA_KEY is not configured in server secrets.';
    return;
  }

  const slot = twelveDataLimiter.consume();
  if (!slot.ok) {
    state.goldError = slot.reason;
    return;
  }

  const outputsize = isInitialBackfill || state.goldCandles5M.length < 200 ? 5000 : 12;
  const url =
    `https://api.twelvedata.com/time_series` +
    `?symbol=${encodeURIComponent('XAU/USD')}` +
    `&interval=5min` +
    `&outputsize=${outputsize}` +
    `&timezone=UTC` +
    `&apikey=${encodeURIComponent(twelveDataKey)}`;

  try {
    const { data } = await fetchJsonWithDetails<TwelveDataTimeSeriesResponse>(url, 12_000);
    if (data.status === 'error' || (data.code && data.code >= 400)) {
      throw new Error(
        redactSecrets(
          data.message || 'Twelve Data denied or returned an error for XAU/USD.',
          allSecretValues(),
        ),
      );
    }

    const nowMs = Date.now();
    const parsed = parseTwelveDataCandles(data, nowMs, 2);
    if (parsed.length === 0) {
      throw new Error('Twelve Data returned zero valid XAU/USD 5M candles.');
    }

    state.goldCandles5M = mergeCandles(state.goldCandles5M, parsed, nowMs);
    const closed = state.goldCandles5M.filter((c) => c.closed);
    if (closed.length < 15) {
      state.goldHealthy = false;
      state.goldError = `Insufficient closed XAU/USD 5M candles received (${closed.length}).`;
      return;
    }

    const latestClosed = closed[closed.length - 1];
    state.goldSpotPrice = latestClosed.close;
    state.goldLastUpdatedIso = new Date(latestClosed.closeTime).toISOString();
    state.goldHealthy = true;
    state.goldError = undefined;
  } catch (err) {
    const msg = redactSecrets(
      err instanceof Error ? err.message : 'Failed to fetch XAU/USD 5M candles from Twelve Data.',
      allSecretValues(),
    );
    state.goldHealthy = false;
    state.goldError = msg;
    // Never substitute another price or mask plan errors
    console.warn('[ATLAS][TwelveData XAU/USD]', msg);
  }
}

async function fetchUsdCadHourly(): Promise<void> {
  const { twelveDataKey } = getSecrets();
  state.lastUsdcadRunIso = new Date().toISOString();
  if (!twelveDataKey) {
    state.usdcadRate = null;
    state.usdcadError = 'TWELVEDATA_KEY is not configured in server secrets.';
    return;
  }

  const slot = twelveDataLimiter.consume();
  if (!slot.ok) {
    state.usdcadError = slot.reason;
    return;
  }

  const url =
    `https://api.twelvedata.com/exchange_rate` +
    `?symbol=${encodeURIComponent('USD/CAD')}` +
    `&timezone=UTC` +
    `&apikey=${encodeURIComponent(twelveDataKey)}`;

  try {
    const { data } = await fetchJsonWithDetails<TwelveDataExchangeRateResponse>(url, 10_000);
    if (data.status === 'error' || (data.code && data.code >= 400)) {
      throw new Error(redactSecrets(data.message || 'Twelve Data USD/CAD error.', allSecretValues()));
    }
    if (typeof data.rate !== 'number' || !Number.isFinite(data.rate) || data.rate <= 0) {
      throw new Error('Twelve Data returned an invalid USD/CAD rate.');
    }

    state.usdcadRate = round5(data.rate);
    const tsMs =
      typeof data.timestamp === 'number' && Number.isFinite(data.timestamp)
        ? data.timestamp * 1000
        : Date.now();
    state.usdcadLastUpdatedIso = new Date(tsMs).toISOString();
    state.usdcadError = undefined;
  } catch (err) {
    const msg = redactSecrets(
      err instanceof Error ? err.message : 'Failed to fetch USD/CAD rate from Twelve Data.',
      allSecretValues(),
    );
    state.usdcadError = msg;
    console.warn('[ATLAS][TwelveData USD/CAD]', msg);
  }
}

async function fetchBiquoteCalendar(): Promise<void> {
  const nowMs = Date.now();
  state.lastCalendarRunIso = new Date(nowMs).toISOString();

  if (
    state.calendarSource === 'BIQUOTE' &&
    state.calendarHealthy &&
    nowMs - state.bqLastFetchMs < BIQUOTE_MIN_INTERVAL_MS
  ) {
    state.calendarError = undefined;
    return;
  }

  try {
    const fromDate = formatDateYmdUtc(nowMs - 6 * ONE_HOUR_MS);
    const { data } = await fetchJsonWithDetails<BiquoteEventRaw[]>(
      `${BIQUOTE_CALENDAR_URL}?from=${fromDate}`,
      10_000,
    );
    if (!Array.isArray(data)) {
      throw new Error('Unexpected Biquote calendar JSON format.');
    }

    state.bqLastFetchMs = nowMs;
    state.bqCachedRawCount = data.length;
    state.events = parseBiquoteCalendarEvents(data, nowMs);
    state.calendarLastUpdatedIso = new Date(nowMs).toISOString();
    state.calendarHealthy = true;
    state.calendarSource = 'BIQUOTE';
    state.calendarError = undefined;
    state.calendarNote = undefined;
  } catch (err) {
    const bqMsg = redactSecrets(
      err instanceof Error ? err.message : 'Failed to fetch Biquote calendar.',
      allSecretValues(),
    );
    console.warn('[ATLAS][Biquote Calendar]', bqMsg);
    state.calendarHealthy = false;
    state.calendarSource = null;
    state.calendarNote = undefined;
    state.calendarError = bqMsg;
  }
}

async function fetchFinnhubHeadlines(): Promise<void> {
  const { finnhubKey } = getSecrets();
  const nowMs = Date.now();
  state.lastHeadlinesRunIso = new Date(nowMs).toISOString();
  if (!finnhubKey) {
    state.headlinesHealthy = false;
    state.headlinesError = 'FINNHUB_KEY is not configured in server secrets.';
    return;
  }

  const forexUrl =
    `https://finnhub.io/api/v1/news` +
    `?category=forex&token=${encodeURIComponent(finnhubKey)}`;
  const generalUrl =
    `https://finnhub.io/api/v1/news` +
    `?category=general&token=${encodeURIComponent(finnhubKey)}`;

  try {
    const [forexRes, generalRes] = await Promise.all([
      fetchJsonWithDetails<FinnhubNewsItemRaw[] | Record<string, unknown>>(forexUrl, 10_000),
      fetchJsonWithDetails<FinnhubNewsItemRaw[] | Record<string, unknown>>(generalUrl, 10_000).catch(
        () => null,
      ),
    ]);

    if (!Array.isArray(forexRes.data)) {
      const errMsg =
        typeof forexRes.data === 'object' && forexRes.data !== null
          ? String(forexRes.data.error ?? forexRes.data.message ?? 'Unexpected Finnhub response format.')
          : 'Unexpected Finnhub response format.';
      throw new Error(redactSecrets(errMsg, allSecretValues()));
    }

    const forexItems = parseFinnhubHeadlines(forexRes.data, 12);
    const allForexPool = parseFinnhubHeadlines(forexRes.data, 60);
    const generalPool =
      generalRes && Array.isArray(generalRes.data)
        ? parseFinnhubHeadlines(generalRes.data, 60)
        : [];

    state.headlines = forexItems;
    state.goldHeadlines = filterGoldHeadlines([...allForexPool, ...generalPool], 12);
    state.headlinesLastUpdatedIso = new Date(nowMs).toISOString();
    state.headlinesHealthy = true;
    state.headlinesError = undefined;
  } catch (err) {
    const msg = redactSecrets(
      err instanceof Error ? err.message : 'Failed to fetch Finnhub forex news.',
      allSecretValues(),
    );
    state.headlinesHealthy = false;
    state.headlinesError = msg;
    console.warn('[ATLAS][Finnhub News]', msg);
  }
}

let inFlightRefresh: Promise<void> | null = null;
let fiveMinTimer: NodeJS.Timeout | null = null;
let goldStaggerTimer: NodeJS.Timeout | null = null;
let usdcadTimer: NodeJS.Timeout | null = null;
let calendarTimer: NodeJS.Timeout | null = null;
let headlinesTimer: NodeJS.Timeout | null = null;

function computeNext5MRunMs(nowMs = Date.now()): number {
  const nextBoundary = Math.ceil((nowMs + 1000) / FIVE_MIN_MS) * FIVE_MIN_MS;
  return nextBoundary + POST_CLOSE_DELAY_MS;
}

export async function runScheduledCycle(options: {
  includeBackfill?: boolean;
  includeUsdcad?: boolean;
  includeCalendar?: boolean;
  includeHeadlines?: boolean;
} = {}): Promise<void> {
  if (inFlightRefresh) return inFlightRefresh;

  inFlightRefresh = (async () => {
    try {
      const tasks: Array<Promise<void>> = [
        fetchEurUsd5M(Boolean(options.includeBackfill)),
      ];
      if (options.includeUsdcad) tasks.push(fetchUsdCadHourly());
      if (options.includeCalendar) tasks.push(fetchBiquoteCalendar());
      if (options.includeHeadlines) tasks.push(fetchFinnhubHeadlines());
      await Promise.all(tasks);

      // Fetch XAU/USD right after (same cycle, well under 7 req/min limit)
      await fetchXauUsd5M(Boolean(options.includeBackfill));

      state.lastRunIso = new Date().toISOString();
      emitSnapshotUpdate();
    } finally {
      inFlightRefresh = null;
    }
  })();

  return inFlightRefresh;
}

function scheduleNext5MFetch(): void {
  const nowMs = Date.now();
  const targetMs = computeNext5MRunMs(nowMs);
  state.nextRunIso = new Date(targetMs).toISOString();
  const delay = Math.max(2_000, targetMs - nowMs);

  fiveMinTimer = setTimeout(() => {
    void fetchEurUsd5M(false).then(() => emitSnapshotUpdate());
    goldStaggerTimer = setTimeout(() => {
      void fetchXauUsd5M(false).then(() => {
        state.lastRunIso = new Date().toISOString();
        emitSnapshotUpdate();
      });
    }, GOLD_STAGGER_MS);
    goldStaggerTimer.unref?.();

    if (state.usdcadRate === null) void fetchUsdCadHourly();
    if (!state.calendarHealthy) void fetchBiquoteCalendar();
    if (!state.headlinesHealthy) void fetchFinnhubHeadlines();

    if (state.schedulerActive) scheduleNext5MFetch();
  }, delay);
  fiveMinTimer.unref?.();
}

export function startMarketScheduler(): void {
  if (state.schedulerActive) return;
  state.schedulerActive = true;

  // Initial boot refresh (EUR/USD + XAU/USD + USD/CAD = 3 Twelve Data calls, under 8/min)
  void runScheduledCycle({
    includeBackfill: true,
    includeUsdcad: true,
    includeCalendar: true,
    includeHeadlines: true,
  });

  scheduleNext5MFetch();

  usdcadTimer = setInterval(() => {
    void fetchUsdCadHourly().then(() => emitSnapshotUpdate());
  }, ONE_HOUR_MS);
  usdcadTimer.unref?.();

  calendarTimer = setInterval(() => {
    void fetchBiquoteCalendar().then(() => emitSnapshotUpdate());
  }, CALENDAR_REFRESH_MS);
  calendarTimer.unref?.();

  headlinesTimer = setInterval(() => {
    void fetchFinnhubHeadlines().then(() => emitSnapshotUpdate());
  }, HEADLINES_REFRESH_MS);
  headlinesTimer.unref?.();
}

export function stopMarketScheduler(): void {
  state.schedulerActive = false;
  if (fiveMinTimer) clearTimeout(fiveMinTimer);
  if (goldStaggerTimer) clearTimeout(goldStaggerTimer);
  if (usdcadTimer) clearInterval(usdcadTimer);
  if (calendarTimer) clearInterval(calendarTimer);
  if (headlinesTimer) clearInterval(headlinesTimer);
  fiveMinTimer = null;
  goldStaggerTimer = null;
  usdcadTimer = null;
  calendarTimer = null;
  headlinesTimer = null;
}

export function getSchedulerStatus(): SchedulerStatus {
  return {
    active: state.schedulerActive,
    lastRunIso: state.lastRunIso,
    nextRunIso: state.nextRunIso,
    lastUsdcadRunIso: state.lastUsdcadRunIso,
    lastCalendarRunIso: state.lastCalendarRunIso,
    lastHeadlinesRunIso: state.lastHeadlinesRunIso,
    intervalNote: 'EUR/USD & XAU/USD 5M staggered (~600/day total) · USD/CAD hourly · Calendar 30m · News 15m',
  };
}

/**
 * Returns the latest server-computed snapshot derived strictly from closed 5M candles.
 * Never invents fallback prices, USD/CAD rates, events, or headlines.
 */
export function getCurrentMarketSnapshot(params?: {
  spreadPips?: number | null;
  commissionPips?: number | null;
  volumeMin?: number | null;
  volumeStep?: number | null;
}): MarketSnapshotPayload {
  const nowMs = Date.now();
  const closed5M = state.candles5M
    .map((c) => ({ ...c, closed: c.closeTime <= nowMs }))
    .filter((c) => c.closed);

  // Build 15M, 1H, and 4H strictly from closed 5M candles
  const candles15M = aggregate5MCandles(closed5M, FIFTEEN_MIN_MS, nowMs);
  const candles1H = aggregate5MCandles(closed5M, ONE_HOUR_MS, nowMs);
  const candles4H = aggregate5MCandles(closed5M, FOUR_HOUR_MS, nowMs);

  const spreadPips = params?.spreadPips ?? null;
  const commissionPips = params?.commissionPips ?? null;
  const volumeMin = params?.volumeMin ?? null;
  const volumeStep = params?.volumeStep ?? null;

  return {
    dataSource: 'TWELVE DATA',
    priceLabel: PRICE_LABEL,
    feedLabel: 'Twelve Data (EUR/USD 5M UTC · USD/CAD hourly) · Biquote Calendar · Finnhub News',
    pricesError: state.pricesError,
    usdcadError: state.usdcadError,
    calendarError: state.calendarError,
    calendarSource: state.calendarSource,
    calendarNote: state.calendarNote,
    headlinesError: state.headlinesError,
    currentSpotPrice: state.currentSpotPrice,
    symbolSpec: {
      ...EURUSD_SYMBOL_SPEC,
      volumeMin,
      volumeStep,
    },
    nowIso: new Date(nowMs).toISOString(),
    lastUpdatedIso: state.pricesLastUpdatedIso,
    usdcadLastUpdatedIso: state.usdcadLastUpdatedIso,
    calendarLastUpdatedIso: state.calendarLastUpdatedIso,
    headlinesLastUpdatedIso: state.headlinesLastUpdatedIso,
    feedHealthy: state.pricesHealthy && closed5M.length >= 10,
    calendarHealthy: state.calendarHealthy,
    headlinesHealthy: state.headlinesHealthy,
    spreadPips,
    commissionPips,
    usdcadRate: state.usdcadRate,
    candles: {
      '5M': closed5M.slice(-160),
      '15M': candles15M.slice(-240),
      '1H': candles1H.slice(-240),
      '4H': candles4H.slice(-120),
    },
    events: state.events,
    headlines: state.headlines,
    rateLimit: twelveDataLimiter.getStatus(nowMs),
    scheduler: getSchedulerStatus(),
  };
}

/**
 * Returns the latest server-computed XAU/USD (gold) snapshot built strictly from closed 5M candles.
 * Never substitutes another price if Twelve Data denies XAU/USD.
 */
export function getCurrentGoldSnapshot(): GoldSnapshotPayload {
  const nowMs = Date.now();
  const closed5M = state.goldCandles5M
    .map((c) => ({ ...c, closed: c.closeTime <= nowMs }))
    .filter((c) => c.closed);

  const candles15M = aggregate5MCandles(closed5M, FIFTEEN_MIN_MS, nowMs);
  const candles1H = aggregate5MCandles(closed5M, ONE_HOUR_MS, nowMs);
  const candles4H = aggregate5MCandles(closed5M, FOUR_HOUR_MS, nowMs);

  const usdHighImpactEvents = state.events.filter(
    (e) => e.impact === 'HIGH' && e.currency === 'USD',
  );

  return {
    market: 'XAUUSD',
    dataSource: 'TWELVE DATA',
    priceLabel: PRICE_LABEL,
    feedLabel: 'Twelve Data (XAU/USD 5M UTC · USD/CAD hourly) · Biquote USD Events · Finnhub Gold News',
    pricesError: state.goldError,
    usdcadError: state.usdcadError,
    calendarError: state.calendarError,
    calendarSource: state.calendarSource,
    calendarNote: state.calendarNote,
    headlinesError: state.headlinesError,
    currentSpotPrice: state.goldSpotPrice,
    nowIso: new Date(nowMs).toISOString(),
    lastUpdatedIso: state.goldLastUpdatedIso,
    usdcadLastUpdatedIso: state.usdcadLastUpdatedIso,
    calendarLastUpdatedIso: state.calendarLastUpdatedIso,
    headlinesLastUpdatedIso: state.headlinesLastUpdatedIso,
    feedHealthy: state.goldHealthy && closed5M.length >= 15,
    calendarHealthy: state.calendarHealthy,
    headlinesHealthy: state.headlinesHealthy,
    usdcadRate: state.usdcadRate,
    candles: {
      '5M': closed5M.slice(-160),
      '15M': candles15M.slice(-240),
      '1H': candles1H.slice(-240),
      '4H': candles4H.slice(-120),
    },
    events: usdHighImpactEvents,
    headlines: state.goldHeadlines,
    rateLimit: twelveDataLimiter.getStatus(nowMs),
    scheduler: getSchedulerStatus(),
  };
}

/**
 * Live diagnostic check for each upstream source. Never leaks secrets or fakes pass results.
 */
export async function testAllConnections(): Promise<ConnectionsTestResponse> {
  const checkedAtIso = new Date().toISOString();
  const { twelveDataKey, finnhubKey, geminiKey } = getSecrets();

  const checkTwelveData = async (): Promise<ConnectionCheckResult> => {
    const start = Date.now();
    if (!twelveDataKey) {
      return {
        source: 'twelvedata',
        label: 'Twelve Data (Prices & USD/CAD)',
        ok: false,
        configured: false,
        httpStatus: null,
        latencyMs: null,
        message: 'Missing server secret TWELVEDATA_KEY. Add it in Settings → Secrets.',
        checkedAtIso,
      };
    }

    const slot = twelveDataLimiter.consume();
    if (!slot.ok) {
      return {
        source: 'twelvedata',
        label: 'Twelve Data (Prices & USD/CAD)',
        ok: false,
        configured: true,
        httpStatus: 429,
        latencyMs: null,
        message: slot.reason ?? 'Rate limit budget reached.',
        checkedAtIso,
      };
    }

    try {
      const url =
        `https://api.twelvedata.com/time_series` +
        `?symbol=${encodeURIComponent('EUR/USD')}` +
        `&interval=5min&outputsize=1&timezone=UTC` +
        `&apikey=${encodeURIComponent(twelveDataKey)}`;
      const { status, data } = await fetchJsonWithDetails<TwelveDataTimeSeriesResponse>(url, 10_000);
      if (data.status === 'error' || (data.code && data.code >= 400)) {
        return {
          source: 'twelvedata',
          label: 'Twelve Data (Prices & USD/CAD)',
          ok: false,
          configured: true,
          httpStatus: data.code ?? status,
          latencyMs: Date.now() - start,
          message: redactSecrets(data.message || 'Twelve Data returned an error.', allSecretValues()),
          checkedAtIso,
        };
      }
      const latest = data.values?.[0]?.datetime;
      return {
        source: 'twelvedata',
        label: 'Twelve Data (Prices & USD/CAD)',
        ok: Boolean(latest),
        configured: true,
        httpStatus: status,
        latencyMs: Date.now() - start,
        message: latest
          ? `Connected. Latest 5M candle: ${latest} UTC.`
          : 'Responded HTTP 200 but returned no candle values.',
        checkedAtIso,
      };
    } catch (err) {
      const httpStatus = (err as { httpStatus?: number }).httpStatus ?? null;
      return {
        source: 'twelvedata',
        label: 'Twelve Data (Prices & USD/CAD)',
        ok: false,
        configured: true,
        httpStatus,
        latencyMs: Date.now() - start,
        message: redactSecrets(err instanceof Error ? err.message : 'Connection failed.', allSecretValues()),
        checkedAtIso,
      };
    }
  };

  const checkFinnhub = async (): Promise<ConnectionCheckResult> => {
    const start = Date.now();
    if (!finnhubKey) {
      return {
        source: 'finnhub',
        label: 'Finnhub (Forex Headlines)',
        ok: false,
        configured: false,
        httpStatus: null,
        latencyMs: null,
        message: 'Missing server secret FINNHUB_KEY. Add it in Settings → Secrets.',
        checkedAtIso,
      };
    }
    try {
      const url = `https://finnhub.io/api/v1/news?category=forex&token=${encodeURIComponent(finnhubKey)}`;
      const { status, data } = await fetchJsonWithDetails<FinnhubNewsItemRaw[] | Record<string, unknown>>(url, 10_000);
      if (!Array.isArray(data)) {
        const msg =
          typeof data === 'object' && data !== null
            ? String(data.error ?? data.message ?? 'Unexpected Finnhub response.')
            : 'Unexpected Finnhub response.';
        return {
          source: 'finnhub',
          label: 'Finnhub (Forex Headlines)',
          ok: false,
          configured: true,
          httpStatus: status,
          latencyMs: Date.now() - start,
          message: redactSecrets(msg, allSecretValues()),
          checkedAtIso,
        };
      }
      return {
        source: 'finnhub',
        label: 'Finnhub (Forex Headlines)',
        ok: true,
        configured: true,
        httpStatus: status,
        latencyMs: Date.now() - start,
        message: `Connected. Returned ${data.length} forex news item(s).`,
        checkedAtIso,
      };
    } catch (err) {
      const httpStatus = (err as { httpStatus?: number }).httpStatus ?? null;
      return {
        source: 'finnhub',
        label: 'Finnhub (Forex Headlines)',
        ok: false,
        configured: true,
        httpStatus,
        latencyMs: Date.now() - start,
        message: redactSecrets(err instanceof Error ? err.message : 'Connection failed.', allSecretValues()),
        checkedAtIso,
      };
    }
  };

  const checkGemini = async (): Promise<ConnectionCheckResult> => {
    if (!geminiKey) {
      return {
        source: 'gemini',
        label: 'Gemini (Headline Summary Only)',
        ok: false,
        configured: false,
        httpStatus: null,
        latencyMs: null,
        message: 'Missing server secret GEMINI_API_KEY.',
        checkedAtIso,
      };
    }
    return {
      source: 'gemini',
      label: 'Gemini (Headline Summary Only)',
      ok: true,
      configured: true,
      httpStatus: null,
      latencyMs: null,
      message: 'Server key configured (only used when you tap Summarize news).',
      checkedAtIso,
    };
  };

  const checkTwelveDataXauUsd = async (): Promise<ConnectionCheckResult> => {
    const start = Date.now();
    if (!twelveDataKey) {
      return {
        source: 'twelvedata_xauusd',
        label: 'Twelve Data (XAU/USD Gold)',
        ok: false,
        configured: false,
        httpStatus: null,
        latencyMs: null,
        message: 'Missing server secret TWELVEDATA_KEY. Add it in Settings → Secrets.',
        checkedAtIso,
      };
    }

    const slot = twelveDataLimiter.consume();
    if (!slot.ok) {
      return {
        source: 'twelvedata_xauusd',
        label: 'Twelve Data (XAU/USD Gold)',
        ok: false,
        configured: true,
        httpStatus: 429,
        latencyMs: null,
        message: slot.reason ?? 'Rate limit budget reached.',
        checkedAtIso,
      };
    }

    try {
      const url =
        `https://api.twelvedata.com/time_series` +
        `?symbol=${encodeURIComponent('XAU/USD')}` +
        `&interval=5min&outputsize=1&timezone=UTC` +
        `&apikey=${encodeURIComponent(twelveDataKey)}`;
      const { status, data } = await fetchJsonWithDetails<TwelveDataTimeSeriesResponse>(url, 10_000);
      if (data.status === 'error' || (data.code && data.code >= 400)) {
        return {
          source: 'twelvedata_xauusd',
          label: 'Twelve Data (XAU/USD Gold)',
          ok: false,
          configured: true,
          httpStatus: data.code ?? status,
          latencyMs: Date.now() - start,
          message: redactSecrets(
            data.message || 'Twelve Data denied XAU/USD on your plan.',
            allSecretValues(),
          ),
          checkedAtIso,
        };
      }
      const latest = data.values?.[0]?.datetime;
      return {
        source: 'twelvedata_xauusd',
        label: 'Twelve Data (XAU/USD Gold)',
        ok: Boolean(latest),
        configured: true,
        httpStatus: status,
        latencyMs: Date.now() - start,
        message: latest
          ? `Connected. Latest XAU/USD 5M candle: ${latest} UTC.`
          : 'Responded HTTP 200 but returned no XAU/USD candle values.',
        checkedAtIso,
      };
    } catch (err) {
      const httpStatus = (err as { httpStatus?: number }).httpStatus ?? null;
      return {
        source: 'twelvedata_xauusd',
        label: 'Twelve Data (XAU/USD Gold)',
        ok: false,
        configured: true,
        httpStatus,
        latencyMs: Date.now() - start,
        message: redactSecrets(
          err instanceof Error ? err.message : 'XAU/USD connection failed.',
          allSecretValues(),
        ),
        checkedAtIso,
      };
    }
  };

  const checkBiquote = async (): Promise<ConnectionCheckResult> => {
    const start = Date.now();
    const nowMs = Date.now();
    if (
      state.calendarSource === 'BIQUOTE' &&
      state.calendarHealthy &&
      nowMs - state.bqLastFetchMs < 5 * 60 * 1000
    ) {
      return {
        source: 'biquote',
        label: 'Biquote (Economic Calendar)',
        ok: true,
        configured: true,
        httpStatus: 200,
        latencyMs: 0,
        message: `Connected (cached). ${state.bqCachedRawCount} row(s), ${state.events.length} high-impact EUR/USD.`,
        checkedAtIso,
      };
    }

    try {
      const fromDate = formatDateYmdUtc(nowMs - 6 * ONE_HOUR_MS);
      const { status, data } = await fetchJsonWithDetails<BiquoteEventRaw[]>(
        `${BIQUOTE_CALENDAR_URL}?from=${fromDate}`,
        10_000,
      );
      if (!Array.isArray(data)) {
        return {
          source: 'biquote',
          label: 'Biquote (Economic Calendar)',
          ok: false,
          configured: true,
          httpStatus: status,
          latencyMs: Date.now() - start,
          message: 'Unexpected response format from Biquote calendar.',
          checkedAtIso,
        };
      }
      const parsed = parseBiquoteCalendarEvents(data, nowMs);
      state.bqLastFetchMs = nowMs;
      state.bqCachedRawCount = data.length;
      if (!state.calendarHealthy || state.calendarSource === 'BIQUOTE') {
        state.events = parsed;
        state.calendarLastUpdatedIso = new Date(nowMs).toISOString();
        state.calendarHealthy = true;
        state.calendarSource = 'BIQUOTE';
        state.calendarError = undefined;
      }
      return {
        source: 'biquote',
        label: 'Biquote (Economic Calendar)',
        ok: true,
        configured: true,
        httpStatus: status,
        latencyMs: Date.now() - start,
        message: `Connected. ${data.length} row(s), ${parsed.length} high-impact EUR/USD.`,
        checkedAtIso,
      };
    } catch (err) {
      const httpStatus = (err as { httpStatus?: number }).httpStatus ?? null;
      return {
        source: 'biquote',
        label: 'Biquote (Economic Calendar)',
        ok: false,
        configured: true,
        httpStatus,
        latencyMs: Date.now() - start,
        message: redactSecrets(err instanceof Error ? err.message : 'Connection failed.', allSecretValues()),
        checkedAtIso,
      };
    }
  };

  const results = await Promise.all([
    checkTwelveData(),
    checkTwelveDataXauUsd(),
    checkBiquote(),
    checkFinnhub(),
    checkGemini(),
  ]);

  return {
    checkedAtIso,
    results,
    rateLimit: twelveDataLimiter.getStatus(),
  };
}
