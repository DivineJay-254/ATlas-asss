import { findNearbyHighImpactNews } from '../shared/engine.ts';
import { findNearbyHighImpactUsdNews } from '../shared/goldEngine.ts';
import type {
  AppNotification,
  ConnectionCheckResult,
  ConnectionsTestResponse,
  EconomicEvent,
  FeedsSnapshotPayload,
  HeadlineItem,
} from '../shared/types.ts';

const FIVE_SEC_MS = 5 * 1000;
const ONE_HOUR_MS = 60 * 60 * 1000;
const CALENDAR_REFRESH_MS = 2 * 60 * 1000;
const HEADLINES_REFRESH_MS = 15 * 1000;
const BIQUOTE_MIN_INTERVAL_MS = 60 * 1000;
const FINNHUB_429_BACKOFF_MS = 60 * 1000;
const BIQUOTE_429_BACKOFF_MS = 5 * 60 * 1000;
const MARKETWATCH_REFRESH_MS = 60 * 1000;
const MARKETWATCH_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const BIQUOTE_CALENDAR_URL = 'https://biquote.io/api/calendar';
const MARKETWATCH_RSS_FEEDS = [
  { url: 'https://feeds.content.dowjones.io/public/rss/mw_topstories', label: 'MarketWatch' },
  { url: 'https://feeds.content.dowjones.io/public/rss/mw_bulletins', label: 'MarketWatch Bulletins' },
];
const MAX_NOTIFICATIONS = 50;
const NOTIFY_DEDUPE_MS = 60 * 60 * 1000;

const CRITICAL_MACRO_PATTERN =
  /\b(fomc|fed interest rate|ecb interest rate|non-?farm payroll|consumer price index|\bcpi\b|core pce)\b/i;
const GOLD_HEADLINE_PATTERN =
  /\b(gold|xau|xau\/usd|xauusd|bullion|precious metal|precious metals|comex|spot gold|gold price|gold prices)\b/i;
const MARKET_MOVING_PATTERN =
  /\b(fed|fomc|powell|ecb|lagarde|boe|boj|central bank|cpi|inflation|nfp|payroll|rate cut|rate hike|interest rate|tariff|tariffs|sanction|war|missile|gdp|pce|recession|crash|plunge|surge|sell-?off|default|stimulus|unemployment|jobs report|pmi|treasury|yield|opec|crude|oil|gold|xau|eur\/usd|eurusd|dollar|dxy|bitcoin|btc|sec|etf|bank crisis)\b/i;

export function isMarketMovingHeadline(item: Pick<HeadlineItem, 'title' | 'summary'>): boolean {
  return MARKET_MOVING_PATTERN.test(`${item.title} ${item.summary}`);
}

const USER_AGENT = 'ATLAS-Signal-Dashboard/3.0';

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
    finnhubKey: process.env.FINNHUB_KEY?.trim() || '',
    geminiKey: process.env.GEMINI_API_KEY?.trim() || '',
  };
}

function allSecretValues(): string[] {
  const s = getSecrets();
  return [s.finnhubKey, s.geminiKey].filter(Boolean);
}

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

function parseUtcTimestamp(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/[zZ]|[+-]\d{2}:?\d{2}$/.test(trimmed)) {
    const ms = Date.parse(trimmed);
    return Number.isNaN(ms) ? null : ms;
  }
  const iso = `${trimmed.replace(' ', 'T')}Z`;
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? null : ms;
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

interface FinnhubNewsItemRaw {
  id?: number | string;
  category?: string;
  datetime?: number;
  headline?: string;
  source?: string;
  summary?: string;
  url?: string;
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

    return { status: res.status, data: parsed as T };
  } finally {
    clearTimeout(timer);
  }
}

function decodeXmlEntities(raw: string): string {
  return raw
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractXmlTag(block: string, tag: string): string {
  const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, 'i');
  const match = block.match(re);
  return match ? decodeXmlEntities(match[1]) : '';
}

/**
 * Safely parses MarketWatch RSS XML into clean HeadlineItem objects.
 * Drops items older than 7 days to guard against stale Dow Jones RSS channels,
 * validates http(s) URLs, and deduplicates by title.
 */
export function parseMarketWatchRss(
  xml: string,
  sourceLabel = 'MarketWatch',
  nowMs = Date.now(),
  limit = 12,
): HeadlineItem[] {
  if (!xml || typeof xml !== 'string') return [];
  const items: HeadlineItem[] = [];
  const seen = new Set<string>();
  const itemMatches = xml.match(/<item\b[^>]*>[\s\S]*?<\/item>/gi) ?? [];

  for (let i = 0; i < itemMatches.length; i += 1) {
    const block = itemMatches[i];
    const title = extractXmlTag(block, 'title');
    if (!title) continue;

    const dedupeKey = title.toLowerCase();
    if (seen.has(dedupeKey)) continue;

    const pubDateRaw = extractXmlTag(block, 'pubDate');
    const pubMs = pubDateRaw ? Date.parse(pubDateRaw) : Number.NaN;
    if (!Number.isNaN(pubMs)) {
      if (nowMs - pubMs > MARKETWATCH_MAX_AGE_MS) continue;
    }

    const description = extractXmlTag(block, 'description');
    const rawLink = extractXmlTag(block, 'link');
    const url = safeHttpUrl(rawLink);
    const guid = extractXmlTag(block, 'guid') || `${sourceLabel}-${i}`;

    seen.add(dedupeKey);
    items.push({
      id: `mw-${guid.replace(/[^a-zA-Z0-9_-]/g, '').slice(-32) || i}`,
      time: !Number.isNaN(pubMs) ? new Date(pubMs).toISOString() : new Date(nowMs).toISOString(),
      source: sourceLabel,
      title: title.slice(0, 220),
      summary: (description || title).slice(0, 420),
      url,
    });

    if (items.length >= limit) break;
  }

  return items.sort((a, b) => Date.parse(b.time) - Date.parse(a.time));
}

async function fetchTextWithTimeout(url: string, timeoutMs = 10_000): Promise<{ status: number; text: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        Accept: 'application/rss+xml, application/xml, text/xml, */*',
        'User-Agent': `Mozilla/5.0 ${USER_AGENT}`,
      },
    });
    const text = await res.text();
    if (!res.ok) {
      const err = new Error(`HTTP ${res.status}: ${res.statusText || 'RSS feed error'}`) as Error & {
        httpStatus?: number;
      };
      err.httpStatus = res.status;
      throw err;
    }
    return { status: res.status, text };
  } finally {
    clearTimeout(timer);
  }
}

// ---------- In-Memory Live Feeds State (Zero Fake Data) ----------

const state = {
  events: [] as EconomicEvent[],
  headlines: [] as HeadlineItem[],
  goldHeadlines: [] as HeadlineItem[],
  calendarHealthy: false,
  calendarSource: null as 'BIQUOTE' | null,
  calendarError: 'Waiting for first Biquote calendar check.' as string | undefined,
  calendarNote: undefined as string | undefined,
  calendarLastUpdatedIso: null as string | null,
  lastCalendarRunIso: null as string | null,
  bqLastFetchMs: 0,
  bqCachedRawCount: 0,
  bqBackoffUntilMs: 0,
  headlinesHealthy: false,
  headlinesError: 'Waiting for first Finnhub news check.' as string | undefined,
  headlinesLastUpdatedIso: null as string | null,
  lastHeadlinesRunIso: null as string | null,
  fhBackoffUntilMs: 0,
  headlinesSeeded: false,
  marketWatchHeadlines: [] as HeadlineItem[],
  marketWatchHealthy: false,
  marketWatchError: 'Waiting for first MarketWatch news check.' as string | undefined,
  marketWatchLastUpdatedIso: null as string | null,
  lastMarketWatchRunIso: null as string | null,
  marketWatchSeeded: false,
  calendarActualsSeeded: false,
  schedulerActive: false,
  nextCheckIso: null as string | null,
};

const seenHeadlineTitles = new Set<string>();
const seenMarketWatchTitles = new Set<string>();
const seenEventActuals = new Map<string, string>();

type SnapshotListener = () => void;
const snapshotListeners = new Set<SnapshotListener>();

export function subscribeSnapshotUpdates(listener: SnapshotListener): () => void {
  snapshotListeners.add(listener);
  return () => {
    snapshotListeners.delete(listener);
  };
}

function emitSnapshotUpdate(): void {
  for (const fn of snapshotListeners) {
    try {
      fn();
    } catch {
      // Ignore individual listener errors
    }
  }
}

// ---------- Notifications (Live Biquote High-Impact News Reminders) ----------

const notifications: AppNotification[] = [];
const lastNotifiedAt = new Map<string, number>();

type NotificationListener = (alert: AppNotification) => void;
const notificationListeners = new Set<NotificationListener>();

export function subscribeNotifications(listener: NotificationListener): () => void {
  notificationListeners.add(listener);
  return () => {
    notificationListeners.delete(listener);
  };
}

export function getNotifications(): AppNotification[] {
  return notifications.slice(0, MAX_NOTIFICATIONS);
}

export function pushAppNotification(input: {
  symbol: string;
  type: AppNotification['type'];
  title: string;
  message: string;
  price?: number;
  digits?: number;
  dedupeKey?: string;
  dedupeMs?: number;
}): AppNotification | null {
  const nowMs = Date.now();
  const key = input.dedupeKey ?? `${input.symbol}|${input.type}`;
  const dedupeWindow = input.dedupeMs ?? NOTIFY_DEDUPE_MS;
  const prevMs = lastNotifiedAt.get(key) ?? 0;
  if (nowMs - prevMs < dedupeWindow) return null;

  lastNotifiedAt.set(key, nowMs);
  const alert: AppNotification = {
    id: `ntf-${nowMs}-${Math.random().toString(36).slice(2, 7)}`,
    symbol: input.symbol,
    type: input.type,
    title: input.title,
    message: input.message,
    price: input.price,
    digits: input.digits,
    createdAtIso: new Date(nowMs).toISOString(),
    read: false,
  };

  notifications.unshift(alert);
  if (notifications.length > MAX_NOTIFICATIONS) {
    notifications.length = MAX_NOTIFICATIONS;
  }

  for (const fn of notificationListeners) {
    try {
      fn(alert);
    } catch {
      // Ignore individual listener errors
    }
  }
  return alert;
}

function checkNewsWindowAlerts(nowMs = Date.now()): void {
  if (!state.calendarHealthy || state.events.length === 0) return;
  const nearEurUsd = findNearbyHighImpactNews(state.events, nowMs);
  if (nearEurUsd) {
    pushAppNotification({
      symbol: nearEurUsd.currency === 'EUR' ? 'EUR/USD' : 'USD PAIRS',
      type: 'NEWS',
      title: `HIGH ${nearEurUsd.currency} News Alert`,
      message: `${nearEurUsd.title} is within 30 minutes.`,
      dedupeKey: `news|${nearEurUsd.id}`,
    });
  }
  const nearGold = findNearbyHighImpactUsdNews(state.events, nowMs);
  if (nearGold && (!nearEurUsd || nearGold.id !== nearEurUsd.id)) {
    pushAppNotification({
      symbol: 'XAU/USD',
      type: 'NEWS',
      title: 'HIGH USD News Alert (Gold)',
      message: `${nearGold.title} is within 30 minutes.`,
      dedupeKey: `news|${nearGold.id}`,
    });
  }
}

async function fetchBiquoteCalendar(): Promise<boolean> {
  const nowMs = Date.now();
  state.lastCalendarRunIso = new Date(nowMs).toISOString();

  if (nowMs < state.bqBackoffUntilMs) {
    state.calendarNote = `Rate-limit cooldown until ${new Date(state.bqBackoffUntilMs).toISOString().slice(11, 19)} UTC.`;
    return false;
  }

  if (state.bqLastFetchMs > 0 && nowMs - state.bqLastFetchMs < BIQUOTE_MIN_INTERVAL_MS) {
    return false;
  }

  try {
    const { data } = await fetchJsonWithDetails<BiquoteEventRaw[]>(BIQUOTE_CALENDAR_URL, 12_000);
    if (!Array.isArray(data)) {
      throw new Error('Unexpected Biquote calendar JSON format.');
    }

    const parsed = parseBiquoteCalendarEvents(data, nowMs);
    let changed = parsed.length !== state.events.length;

    if (!state.calendarActualsSeeded) {
      for (const evt of parsed) {
        if (evt.actual) seenEventActuals.set(evt.id, evt.actual);
      }
      state.calendarActualsSeeded = true;
      changed = true;
    } else {
      for (const evt of parsed) {
        if (evt.actual && seenEventActuals.get(evt.id) !== evt.actual) {
          seenEventActuals.set(evt.id, evt.actual);
          changed = true;
          pushAppNotification({
            symbol: evt.currency === 'EUR' ? 'EUR/USD' : 'USD PAIRS',
            type: 'NEWS',
            title: `DATA RELEASE · ${evt.currency}`,
            message: `${evt.title}: Actual ${evt.actual}${evt.forecast ? ` vs Forecast ${evt.forecast}` : ''}`,
            dedupeKey: `actual|${evt.id}|${evt.actual}`,
          });
        }
      }
    }

    state.bqLastFetchMs = nowMs;
    state.bqCachedRawCount = data.length;
    state.events = parsed;
    state.calendarLastUpdatedIso = new Date(nowMs).toISOString();
    state.calendarHealthy = true;
    state.calendarSource = 'BIQUOTE';
    state.calendarError = undefined;
    state.calendarNote = undefined;
    checkNewsWindowAlerts(nowMs);
    return changed;
  } catch (err) {
    const httpStatus = (err as { httpStatus?: number }).httpStatus;
    if (httpStatus === 429) {
      state.bqBackoffUntilMs = nowMs + BIQUOTE_429_BACKOFF_MS;
    }
    const bqMsg = redactSecrets(
      err instanceof Error ? err.message : 'Failed to fetch Biquote calendar.',
      allSecretValues(),
    );
    console.warn('[ATLAS][Biquote Calendar]', bqMsg);
    state.calendarHealthy = false;
    state.calendarSource = null;
    state.calendarNote = undefined;
    state.calendarError = bqMsg;
    return true;
  }
}

async function fetchFinnhubHeadlines(): Promise<boolean> {
  const { finnhubKey } = getSecrets();
  const nowMs = Date.now();
  state.lastHeadlinesRunIso = new Date(nowMs).toISOString();
  if (!finnhubKey) {
    state.headlinesHealthy = false;
    state.headlinesError = 'FINNHUB_KEY is not configured in server secrets.';
    return false;
  }

  if (nowMs < state.fhBackoffUntilMs) {
    return false;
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
    const goldItems = filterGoldHeadlines([...allForexPool, ...generalPool], 12);

    let hasNew = false;
    const candidatePool = [...forexItems, ...goldItems, ...generalPool.slice(0, 15)];

    if (!state.headlinesSeeded) {
      for (const item of candidatePool) {
        seenHeadlineTitles.add(item.title.toLowerCase());
      }
      state.headlinesSeeded = true;
      hasNew = true;
    } else {
      for (const item of candidatePool) {
        const key = item.title.toLowerCase();
        if (seenHeadlineTitles.has(key)) continue;
        seenHeadlineTitles.add(key);

        const isGold = GOLD_HEADLINE_PATTERN.test(`${item.title} ${item.summary}`);
        const isForex = forexItems.some((f) => f.title.toLowerCase() === key);
        const isMoving = isMarketMovingHeadline(item);

        // Alert immediately on any new Forex, Gold, or high-impact market-moving update
        if (isForex || isGold || isMoving) {
          hasNew = true;
          pushAppNotification({
            symbol: isGold ? 'XAU/USD' : isForex ? 'EUR/USD' : 'MARKET',
            type: 'NEWS',
            title: isMoving ? 'BREAKING Market Update' : `New ${isGold ? 'Gold' : 'Forex'} Headline`,
            message: `${item.title} (${item.source})`,
            dedupeKey: `hl|${key.slice(0, 100)}`,
          });
        }
      }
      // Keep seen set bounded
      if (seenHeadlineTitles.size > 500) {
        const keep = Array.from(seenHeadlineTitles).slice(-300);
        seenHeadlineTitles.clear();
        for (const k of keep) seenHeadlineTitles.add(k);
      }
    }

    state.headlines = forexItems;
    state.goldHeadlines = goldItems;
    state.headlinesLastUpdatedIso = new Date(nowMs).toISOString();
    state.headlinesHealthy = true;
    state.headlinesError = undefined;
    return hasNew;
  } catch (err) {
    const httpStatus = (err as { httpStatus?: number }).httpStatus;
    if (httpStatus === 429) {
      state.fhBackoffUntilMs = nowMs + FINNHUB_429_BACKOFF_MS;
    }
    const msg = redactSecrets(
      err instanceof Error ? err.message : 'Failed to fetch Finnhub forex news.',
      allSecretValues(),
    );
    state.headlinesHealthy = false;
    state.headlinesError = msg;
    console.warn('[ATLAS][Finnhub News]', msg);
    return false;
  }
}

async function fetchMarketWatchHeadlines(): Promise<boolean> {
  const nowMs = Date.now();
  state.lastMarketWatchRunIso = new Date(nowMs).toISOString();

  try {
    const responses = await Promise.all(
      MARKETWATCH_RSS_FEEDS.map(async (feed) => {
        try {
          const { text } = await fetchTextWithTimeout(feed.url, 10_000);
          return parseMarketWatchRss(text, feed.label, nowMs, 10);
        } catch {
          return [] as HeadlineItem[];
        }
      }),
    );

    const combined: HeadlineItem[] = [];
    const seen = new Set<string>();
    for (const batch of responses) {
      for (const item of batch) {
        const key = item.title.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        combined.push(item);
      }
    }
    combined.sort((a, b) => Date.parse(b.time) - Date.parse(a.time));
    const top = combined.slice(0, 12);

    if (top.length === 0) {
      throw new Error('MarketWatch RSS returned no recent items.');
    }

    let hasNew = false;
    if (!state.marketWatchSeeded) {
      for (const item of top) {
        seenMarketWatchTitles.add(item.title.toLowerCase());
      }
      state.marketWatchSeeded = true;
      hasNew = true;
    } else {
      for (const item of top) {
        const key = item.title.toLowerCase();
        if (seenMarketWatchTitles.has(key)) continue;
        seenMarketWatchTitles.add(key);
        hasNew = true;

        if (isMarketMovingHeadline(item)) {
          const isGold = GOLD_HEADLINE_PATTERN.test(`${item.title} ${item.summary}`);
          pushAppNotification({
            symbol: isGold ? 'XAU/USD' : 'MARKET',
            type: 'NEWS',
            title: 'MarketWatch Breaking News',
            message: `${item.title} (${item.source})`,
            dedupeKey: `mw|${key.slice(0, 100)}`,
          });
        }
      }
      if (seenMarketWatchTitles.size > 400) {
        const keep = Array.from(seenMarketWatchTitles).slice(-250);
        seenMarketWatchTitles.clear();
        for (const k of keep) seenMarketWatchTitles.add(k);
      }
    }

    state.marketWatchHeadlines = top;
    state.marketWatchLastUpdatedIso = new Date(nowMs).toISOString();
    state.marketWatchHealthy = true;
    state.marketWatchError = undefined;
    return hasNew;
  } catch (err) {
    const msg = redactSecrets(
      err instanceof Error ? err.message : 'Failed to fetch MarketWatch RSS feeds.',
      allSecretValues(),
    );
    state.marketWatchHealthy = false;
    state.marketWatchError = msg;
    console.warn('[ATLAS][MarketWatch RSS]', msg);
    return false;
  }
}

let inFlightRefresh: Promise<void> | null = null;
let calendarTimer: NodeJS.Timeout | null = null;
let headlinesTimer: NodeJS.Timeout | null = null;
let marketWatchTimer: NodeJS.Timeout | null = null;
let newsAlertTimer: NodeJS.Timeout | null = null;

export async function refreshLiveFeeds(): Promise<void> {
  if (inFlightRefresh) return inFlightRefresh;
  inFlightRefresh = (async () => {
    try {
      await Promise.all([
        fetchBiquoteCalendar(),
        fetchFinnhubHeadlines(),
        fetchMarketWatchHeadlines(),
      ]);
      state.nextCheckIso = new Date(Date.now() + HEADLINES_REFRESH_MS).toISOString();
      emitSnapshotUpdate();
    } finally {
      inFlightRefresh = null;
    }
  })();
  return inFlightRefresh;
}

export function startFeedScheduler(): void {
  if (state.schedulerActive) return;
  state.schedulerActive = true;

  void refreshLiveFeeds();

  calendarTimer = setInterval(() => {
    void fetchBiquoteCalendar().then((changed) => {
      if (changed) emitSnapshotUpdate();
    });
  }, CALENDAR_REFRESH_MS);
  calendarTimer.unref?.();

  // Fast 15s breaking-news scan (8 req/min total across forex+general, safely under Finnhub's 60/min free cap)
  headlinesTimer = setInterval(() => {
    void fetchFinnhubHeadlines().then((hasNew) => {
      state.nextCheckIso = new Date(Date.now() + HEADLINES_REFRESH_MS).toISOString();
      if (hasNew) emitSnapshotUpdate();
    });
  }, HEADLINES_REFRESH_MS);
  headlinesTimer.unref?.();

  // Live MarketWatch RSS polling every 60s (Top Stories + Breaking News Bulletins)
  marketWatchTimer = setInterval(() => {
    void fetchMarketWatchHeadlines().then((hasNew) => {
      if (hasNew) emitSnapshotUpdate();
    });
  }, MARKETWATCH_REFRESH_MS);
  marketWatchTimer.unref?.();

  // Check cached high-impact calendar events every 5s for upcoming 30-min news alerts (0 external calls)
  newsAlertTimer = setInterval(() => {
    checkNewsWindowAlerts(Date.now());
  }, FIVE_SEC_MS);
  newsAlertTimer.unref?.();
}

export function stopFeedScheduler(): void {
  state.schedulerActive = false;
  if (calendarTimer) clearInterval(calendarTimer);
  if (headlinesTimer) clearInterval(headlinesTimer);
  if (marketWatchTimer) clearInterval(marketWatchTimer);
  if (newsAlertTimer) clearInterval(newsAlertTimer);
  calendarTimer = null;
  headlinesTimer = null;
  marketWatchTimer = null;
  newsAlertTimer = null;
}

export function getCurrentFeedsSnapshot(): FeedsSnapshotPayload {
  const nowMs = Date.now();
  const goldEvents = state.events.filter((e) => e.currency === 'USD');
  const eurUsdNearestEvent = state.calendarHealthy ? findNearbyHighImpactNews(state.events, nowMs) : null;
  const goldNearestEvent = state.calendarHealthy ? findNearbyHighImpactUsdNews(goldEvents, nowMs) : null;

  return {
    nowIso: new Date(nowMs).toISOString(),
    calendarSource: state.calendarSource,
    calendarHealthy: state.calendarHealthy,
    calendarError: state.calendarError,
    calendarNote: state.calendarNote,
    calendarLastUpdatedIso: state.calendarLastUpdatedIso,
    headlinesHealthy: state.headlinesHealthy,
    headlinesError: state.headlinesError,
    headlinesLastUpdatedIso: state.headlinesLastUpdatedIso,
    marketWatchHealthy: state.marketWatchHealthy,
    marketWatchError: state.marketWatchError,
    marketWatchLastUpdatedIso: state.marketWatchLastUpdatedIso,
    events: state.events,
    goldEvents,
    headlines: state.headlines,
    goldHeadlines: state.goldHeadlines,
    marketWatchHeadlines: state.marketWatchHeadlines,
    eurUsdNewsBlocked: Boolean(eurUsdNearestEvent),
    eurUsdNearestEvent,
    goldNewsBlocked: Boolean(goldNearestEvent),
    goldNearestEvent,
    scheduler: {
      active: state.schedulerActive,
      lastCalendarRunIso: state.lastCalendarRunIso,
      lastHeadlinesRunIso: state.lastHeadlinesRunIso,
      lastMarketWatchRunIso: state.lastMarketWatchRunIso,
      nextCheckIso: state.nextCheckIso,
      intervalNote: 'Finnhub 15s · MarketWatch 60s · Calendar 2m · News check 5s · TradingView live',
    },
  };
}

export async function testAllConnections(): Promise<ConnectionsTestResponse> {
  const checkedAtIso = new Date().toISOString();
  const { finnhubKey, geminiKey } = getSecrets();

  const checkBiquote = async (): Promise<ConnectionCheckResult> => {
    const start = Date.now();
    try {
      const { status, data } = await fetchJsonWithDetails<BiquoteEventRaw[]>(BIQUOTE_CALENDAR_URL, 10_000);
      const count = Array.isArray(data) ? data.length : 0;
      const high = Array.isArray(data) ? parseBiquoteCalendarEvents(data, Date.now()).length : 0;
      return {
        source: 'biquote',
        label: 'Biquote (Economic Calendar)',
        ok: Array.isArray(data),
        configured: true,
        httpStatus: status,
        latencyMs: Date.now() - start,
        message: Array.isArray(data)
          ? `Connected. ${high} high-impact EUR/USD events parsed from ${count} calendar rows.`
          : 'Unexpected Biquote JSON response.',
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

  const checkFinnhub = async (): Promise<ConnectionCheckResult> => {
    if (!finnhubKey) {
      return {
        source: 'finnhub',
        label: 'Finnhub (Forex & Gold Headlines)',
        ok: false,
        configured: false,
        httpStatus: null,
        latencyMs: null,
        message: 'FINNHUB_KEY is not configured in Settings > Secrets.',
        checkedAtIso,
      };
    }
    const start = Date.now();
    try {
      const url = `https://finnhub.io/api/v1/news?category=forex&token=${encodeURIComponent(finnhubKey)}`;
      const { status, data } = await fetchJsonWithDetails<FinnhubNewsItemRaw[]>(url, 10_000);
      const count = Array.isArray(data) ? data.length : 0;
      return {
        source: 'finnhub',
        label: 'Finnhub (Forex & Gold Headlines)',
        ok: Array.isArray(data),
        configured: true,
        httpStatus: status,
        latencyMs: Date.now() - start,
        message: Array.isArray(data)
          ? `Connected. Received ${count} live forex headlines.`
          : 'Unexpected Finnhub response format.',
        checkedAtIso,
      };
    } catch (err) {
      const httpStatus = (err as { httpStatus?: number }).httpStatus ?? null;
      return {
        source: 'finnhub',
        label: 'Finnhub (Forex & Gold Headlines)',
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
        label: 'Gemini (Headline Summaries)',
        ok: false,
        configured: false,
        httpStatus: null,
        latencyMs: null,
        message: 'GEMINI_API_KEY is not configured in Settings > Secrets.',
        checkedAtIso,
      };
    }
    const start = Date.now();
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(geminiKey)}`;
      const { status } = await fetchJsonWithDetails<Record<string, unknown>>(url, 10_000);
      return {
        source: 'gemini',
        label: 'Gemini (Headline Summaries)',
        ok: status >= 200 && status < 300,
        configured: true,
        httpStatus: status,
        latencyMs: Date.now() - start,
        message: 'Connected. Key valid for read-only headline summaries.',
        checkedAtIso,
      };
    } catch (err) {
      const httpStatus = (err as { httpStatus?: number }).httpStatus ?? null;
      return {
        source: 'gemini',
        label: 'Gemini (Headline Summaries)',
        ok: false,
        configured: true,
        httpStatus,
        latencyMs: Date.now() - start,
        message: redactSecrets(err instanceof Error ? err.message : 'Connection failed.', allSecretValues()),
        checkedAtIso,
      };
    }
  };

  const checkMarketWatch = async (): Promise<ConnectionCheckResult> => {
    const start = Date.now();
    try {
      const { status, text } = await fetchTextWithTimeout(MARKETWATCH_RSS_FEEDS[0].url, 10_000);
      const parsed = parseMarketWatchRss(text, 'MarketWatch', Date.now(), 10);
      return {
        source: 'marketwatch',
        label: 'MarketWatch (Live News RSS)',
        ok: parsed.length > 0,
        configured: true,
        httpStatus: status,
        latencyMs: Date.now() - start,
        message:
          parsed.length > 0
            ? `Connected. Received ${parsed.length} recent MarketWatch stories.`
            : 'Connected, but no recent MarketWatch RSS stories found.',
        checkedAtIso,
      };
    } catch (err) {
      const httpStatus = (err as { httpStatus?: number }).httpStatus ?? null;
      return {
        source: 'marketwatch',
        label: 'MarketWatch (Live News RSS)',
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
    checkBiquote(),
    checkFinnhub(),
    checkMarketWatch(),
    checkGemini(),
  ]);
  return { checkedAtIso, results };
}
