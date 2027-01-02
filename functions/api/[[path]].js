// ATlas-asss live feeds on Cloudflare Pages Functions.
// Free no-key sources first: Biquote calendar, MarketWatch RSS, Frankfurter FX.
// Optional env keys only upgrade feeds: FINNHUB_KEY or FINNHUB_API_KEY.
// No fake signals: without intraday candles, verdicts stay NO TRADE.

const BIQUOTE = 'https://biquote.io/api/calendar';
const MW = 'https://feeds.content.dowjones.io/public/rss/mw_topstories';
const FX = 'https://api.frankfurter.dev/v1/latest?base=USD&symbols=EUR,CAD,GBP,JPY,CHF,AUD,NZD';

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  });
}

async function getJson(url, ms = 8000) {
  const r = await fetch(url, { signal: AbortSignal.timeout(ms), headers: { 'user-agent': 'ATLAS-Signal/3.0' } });
  if (!r.ok) throw new Error(url + ' HTTP ' + r.status);
  return r.json();
}
async function getText(url, ms = 8000) {
  const r = await fetch(url, { signal: AbortSignal.timeout(ms), headers: { 'user-agent': 'ATLAS-Signal/3.0' } });
  if (!r.ok) throw new Error(url + ' HTTP ' + r.status);
  return r.text();
}

function decode(s) {
  return String(s || '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/<[^>]+>/g, '').trim();
}

export function parseRss(xml, limit = 15) {
  const items = [];
  const blocks = String(xml).split(/<item[\s>]/).slice(1);
  for (const b of blocks) {
    if (items.length >= limit) break;
    const pick = (tag) => { const m = b.match(new RegExp('<' + tag + '[^>]*>([\\s\\S]*?)</' + tag + '>')); return m ? decode(m[1]) : ''; };
    const title = pick('title');
    if (!title) continue;
    const date = Date.parse(pick('pubDate'));
    items.push({
      id: 'mw-' + items.length + '-' + (Number.isNaN(date) ? Date.now() : date),
      time: new Date(Number.isNaN(date) ? Date.now() : date).toISOString(),
      source: 'MarketWatch', title: title.slice(0, 240),
      summary: pick('description').slice(0, 400), url: pick('link') || undefined,
    });
  }
  return items;
}

export function parseCalendar(raw, nowMs = Date.now()) {
  const list = Array.isArray(raw) ? raw : (raw && (raw.events || raw.data)) || [];
  const out = [];
  for (const e of list) {
    if (!e || typeof e.name !== 'string' || typeof e.time !== 'string') continue;
    if (String(e.importance || '').toLowerCase() !== 'high') continue;
    const cur = String(e.currency || '').toUpperCase();
    if (cur !== 'EUR' && cur !== 'USD' && cur !== 'GBP' && cur !== 'JPY' && cur !== 'CAD') continue;
    const t = Date.parse(/[zZ]|[+-]\d{2}:?\d{2}$/.test(e.time) ? e.time : e.time.replace(' ', 'T') + 'Z');
    if (Number.isNaN(t) || t < nowMs - 864e5 || t > nowMs + 7 * 864e5) continue;
    const v = (x) => (x === null || x === undefined || x === '' ? undefined : String(x).slice(0, 32));
    out.push({ id: 'bq-' + String(e.id ?? t), time: new Date(t).toISOString(), currency: cur, impact: 'HIGH', title: e.name.slice(0, 180), forecast: v(e.forecast), previous: v(e.previous), actual: v(e.actual) });
  }
  return out.sort((a, b) => Date.parse(a.time) - Date.parse(b.time)).slice(0, 40);
}

function nearby(events, currencies, nowMs) {
  return events.find((e) => currencies.includes(e.currency) && Math.abs(Date.parse(e.time) - nowMs) <= 30 * 60000) || null;
}

async function snapshot(env) {
  const now = Date.now();
  const [cal, mw, fx, finn] = await Promise.allSettled([
    getJson(BIQUOTE), getText(MW), getJson(FX),
    (env.FINNHUB_KEY || env.FINNHUB_API_KEY)
      ? getJson('https://finnhub.io/api/v1/news?category=forex&token=' + encodeURIComponent(env.FINNHUB_KEY || env.FINNHUB_API_KEY))
      : Promise.reject(new Error('optional FINNHUB_KEY not set')),
  ]);
  const events = cal.status === 'fulfilled' ? parseCalendar(cal.value, now) : [];
  const mwHead = mw.status === 'fulfilled' ? parseRss(mw.value) : [];
  const finnHead = finn.status === 'fulfilled' && Array.isArray(finn.value)
    ? finn.value.slice(0, 12).map((h, i) => ({ id: 'fh-' + (h.id ?? i), time: new Date((h.datetime || now / 1000) * 1000).toISOString(), source: h.source || 'Finnhub', title: String(h.headline || '').slice(0, 240), summary: String(h.summary || '').slice(0, 400), url: h.url })).filter((h) => h.title)
    : [];
  const headlines = finnHead.length ? finnHead : mwHead;
  const eur = nearby(events, ['EUR', 'USD'], now);
  const gold = nearby(events, ['USD'], now);
  const iso = new Date(now).toISOString();
  return {
    nowIso: iso, calendarSource: cal.status === 'fulfilled' ? 'BIQUOTE' : null,
    calendarHealthy: cal.status === 'fulfilled', calendarError: cal.status === 'rejected' ? String(cal.reason.message || cal.reason) : undefined,
    calendarLastUpdatedIso: cal.status === 'fulfilled' ? iso : null,
    headlinesHealthy: headlines.length > 0, headlinesError: headlines.length ? undefined : 'No headlines from free or optional sources.',
    headlinesLastUpdatedIso: headlines.length ? iso : null,
    marketWatchHealthy: mw.status === 'fulfilled', marketWatchError: mw.status === 'rejected' ? String(mw.reason.message || mw.reason) : undefined,
    marketWatchLastUpdatedIso: mw.status === 'fulfilled' ? iso : null,
    events, goldEvents: events.filter((e) => e.currency === 'USD'),
    headlines, goldHeadlines: headlines.filter((h) => /gold|xau/i.test(h.title + h.summary)),
    marketWatchHeadlines: mwHead,
    eurUsdNewsBlocked: Boolean(eur), eurUsdNearestEvent: eur,
    goldNewsBlocked: Boolean(gold), goldNearestEvent: gold,
    usdcadRate: fx.status === 'fulfilled' ? fx.value.rates?.CAD ?? null : null,
    usdcadUpdatedIso: fx.status === 'fulfilled' ? iso : null,
    fxRates: fx.status === 'fulfilled' ? fx.value.rates : null,
    scheduler: { active: true, lastCalendarRunIso: iso, lastHeadlinesRunIso: iso, lastMarketWatchRunIso: iso, nextCheckIso: new Date(now + 60000).toISOString(), intervalNote: 'Cloudflare Pages Function, fetched on request. Free sources, optional keys upgrade.' },
  };
}

async function signals(env) {
  const snap = await snapshot(env);
  const r = snap.fxRates || {};
  const mk = (symbol, name, price, digits) => ({
    symbol, name, category: 'Forex', interval: '15min', digits,
    verdict: 'NO TRADE',
    verdictReason: snap.eurUsdNewsBlocked ? 'High impact news window. Stay out.' : 'Live reference price loaded. Intraday candle confirmation not available on free Pages feed yet, so no trade call.',
    newsBlocked: snap.eurUsdNewsBlocked, lastClose: price ?? undefined,
    updatedAtIso: snap.nowIso, tvUrl: 'https://www.tradingview.com/symbols/' + symbol + '/',
    tvWidgetSymbol: 'FX:' + symbol, dataProxyNote: 'Frankfurter daily reference rate, not a broker quote.',
  });
  const list = [
    mk('EURUSD', 'Euro / US Dollar', r.EUR ? 1 / r.EUR : null, 5),
    mk('GBPUSD', 'Pound / US Dollar', r.GBP ? 1 / r.GBP : null, 5),
    mk('USDJPY', 'US Dollar / Yen', r.JPY ?? null, 3),
    mk('USDCAD', 'US Dollar / Canadian Dollar', r.CAD ?? null, 5),
    mk('AUDUSD', 'Australian Dollar / US Dollar', r.AUD ? 1 / r.AUD : null, 5),
  ].filter((s) => s.lastClose);
  return { nowIso: snap.nowIso, lastScanIso: snap.nowIso, scannedCount: list.length, totalCount: list.length, usdcadRate: snap.usdcadRate, usdcadUpdatedIso: snap.usdcadUpdatedIso, sourceNote: 'Free live reference prices plus Biquote news gate. NO TRADE until intraday confirmation exists.', signals: list };
}

function proState() {
  const now = Date.now();
  const next = Math.ceil(now / 900000) * 900000;
  const iso = (t) => new Date(t).toISOString();
  return {
    nowIso: iso(now),
    cycle: { nowIso: iso(now), nextEarlyAlertIso: iso(next - 240000), nextEarlyWindowEndIso: iso(next), nextEntryIso: iso(next), nextCheckIso: iso(next + 903000), secondsToEarlyAlert: Math.max(0, Math.round((next - 240000 - now) / 1000)), secondsToEntry: Math.max(0, Math.round((next - now) / 1000)), inEarlyWindow: now >= next - 240000 },
    coreMarkets: ['EURUSD', 'GBPUSD', 'USDJPY', 'USDCAD', 'XAUUSD'],
    latestBySymbol: [], auditRecords: [],
    stats: { totalRecords: 0, wins: 0, losses: 0, draws: 0, pendingCount: 0, lockedCount: 0, waitCount: 0, noTradeCount: 0, resolvedCount: 0, winRatePct: null, netR: 0, maxDrawdownR: 0, currentDrawdownR: 0, modelNote: 'Pages free feed mode. Pro records need intraday candle source.' },
    lastCycleKey: null, riskPolicyNote: 'No trade is the default. Paper first, prove edge, never auto trade.',
  };
}

export async function onRequest(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/$/, '') || '/api/health';
  try {
    if (path === '/api/health') {
      const deep = url.searchParams.get('deep') === '1';
      const snap = deep ? await snapshot(env) : null;
      return json({ ok: true, service: 'atlas-signal-pages', mode: 'cloudflare-pages-functions', feeds: 'BIQUOTE + MARKETWATCH + FRANKFURTER free, FINNHUB optional', finnhubConfigured: Boolean(env.FINNHUB_KEY || env.FINNHUB_API_KEY), calendarHealthy: snap ? snap.calendarHealthy : null, headlinesHealthy: snap ? snap.headlinesHealthy : null, nowIso: new Date().toISOString() });
    }
    if (path === '/api/feeds/snapshot') return json(await snapshot(env));
    if (path === '/api/signals/all' || path === '/api/signals/refresh') return json(await signals(env));
    if (path === '/api/pro/state') return json(proState());
    if (path === '/api/pro/evaluate') return json({ error: 'Pro evaluate needs intraday candle source. Free Pages mode stays NO TRADE.', state: proState() }, 503);
    if (path === '/api/notifications') return json({ notifications: [] });
    if (path === '/api/markets/catalog') return json({ sourceUrl: 'https://www.tradingview.com/markets/', categories: [], markets: [] });
    if (path === '/api/feeds/stream' || path === '/api/market/stream') {
      const snap = await snapshot(env);
      const body = 'retry: 60000\nevent: schedule_update\ndata: ' + JSON.stringify({ nowIso: snap.nowIso, calendarHealthy: snap.calendarHealthy, headlinesHealthy: snap.headlinesHealthy, eurUsdNewsBlocked: snap.eurUsdNewsBlocked, goldNewsBlocked: snap.goldNewsBlocked }) + '\n\n';
      return new Response(body, { headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' } });
    }
    if (path === '/api/connections/test') {
      const checks = await Promise.allSettled([getJson(BIQUOTE), getText(MW), getJson(FX)]);
      const labels = [['biquote', 'Biquote Calendar free'], ['marketwatch', 'MarketWatch RSS free'], ['frankfurter', 'Frankfurter FX free']];
      return json({ checkedAtIso: new Date().toISOString(), results: labels.map(([source, label], i) => ({ source, label, ok: checks[i].status === 'fulfilled', configured: true, httpStatus: checks[i].status === 'fulfilled' ? 200 : null, latencyMs: null, message: checks[i].status === 'fulfilled' ? 'Live.' : String(checks[i].reason.message || checks[i].reason), checkedAtIso: new Date().toISOString() })).concat([{ source: 'finnhub', label: 'Finnhub optional', ok: Boolean(env.FINNHUB_KEY || env.FINNHUB_API_KEY), configured: Boolean(env.FINNHUB_KEY || env.FINNHUB_API_KEY), httpStatus: null, latencyMs: null, message: env.FINNHUB_KEY || env.FINNHUB_API_KEY ? 'Key configured.' : 'Optional key not set. Free feeds still run.', checkedAtIso: new Date().toISOString() }]) });
    }
    if (path === '/api/gemini/explain-headlines') return json({ error: 'Headline explainer not configured on Pages. Headlines still load free.' }, 503);
    return json({ error: 'Not found: ' + path }, 404);
  } catch (err) {
    return json({ error: String(err && err.message || err) }, 500);
  }
}
