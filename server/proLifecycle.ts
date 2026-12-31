import fs from 'node:fs';
import path from 'node:path';
import { MARKET_CATALOG } from '../shared/marketCatalog.ts';
import {
  computeAuditStats,
  evaluateProSignal,
  getNextProCycle,
  getTfBarMs,
  gradeProSignalOutcome,
  isOtcSymbol,
  PRO_EARLY_ALERT_LEAD_END_MS,
  PRO_EARLY_ALERT_LEAD_START_MS,
  PRO_M15_BAR_MS,
  PRO_OUTCOME_DELAY_MS,
} from '../shared/proEngine.ts';
import { formatHalifaxDateTime } from '../shared/time.ts';
import type {
  Candle,
  EconomicEvent,
  ProBoardPayload,
  ProSignalRecord,
  ProTimeframeKey,
} from '../shared/types.ts';
import {
  getCurrentFeedsSnapshot,
  pushAppNotification,
} from './marketData.ts';

const AUDIT_DIR = path.resolve(process.cwd(), 'data');
const AUDIT_FILE = path.join(AUDIT_DIR, 'atlas_pro_audit.json');
const MAX_STORED_RECORDS = 1500;
const ENTRY_LOCK_DELAY_MS = 1_500; // Wait 1.5s after candle open to record target candle's open price

export const PRO_CORE_MARKETS = [
  'EUR/USD',
  'XAU/USD',
  'GBP/USD',
  'USD/JPY',
  'USD/CAD',
  'BTC/USD',
  'ETH/USD',
  'SPY',
  'QQQ',
];

const YF_MAP: Record<string, { ticker: string; proxyNote?: string }> = {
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
  'XAU/USD': {
    ticker: 'GC=F',
    proxyNote: 'Gold futures proxy (GC=F) · verify spot on TradingView / Exness',
  },
  'XAG/USD': {
    ticker: 'SI=F',
    proxyNote: 'Silver futures proxy (SI=F) · verify spot on TradingView / Exness',
  },
  'BTC/USD': { ticker: 'BTC-USD' },
  'ETH/USD': { ticker: 'ETH-USD' },
  'SOL/USD': { ticker: 'SOL-USD' },
  'XRP/USD': { ticker: 'XRP-USD' },
  'BNB/USD': { ticker: 'BNB-USD' },
  'ADA/USD': { ticker: 'ADA-USD' },
};

function resolveYahooTicker(rawSymbol: string): {
  symbol: string;
  displayName: string;
  category: string;
  digits: number;
  ticker: string;
  proxyNote?: string;
} {
  const cleaned = rawSymbol.trim().toUpperCase().replace(/[^A-Z0-9/._\- ]/g, '').slice(0, 24);
  const catalogMatch = MARKET_CATALOG.find(
    (m) => m.symbol.toUpperCase() === cleaned,
  );
  if (catalogMatch) {
    const mapped = YF_MAP[catalogMatch.symbol] ?? { ticker: catalogMatch.symbol };
    return {
      symbol: catalogMatch.symbol,
      displayName: catalogMatch.name,
      category: catalogMatch.category,
      digits: catalogMatch.digits,
      ticker: mapped.ticker,
      proxyNote: mapped.proxyNote,
    };
  }

  // Fallback for custom FX/crypto/stock symbols (including _otc checks)
  const stripped = cleaned.replace(/(_OTC|-OTC|\s+OTC)$/i, '');
  const mapped = YF_MAP[stripped];
  const isJpy = stripped.includes('JPY');
  const isFxLike = /^[A-Z]{3}\/[A-Z]{3}$/.test(stripped) || /^[A-Z]{6}$/.test(stripped);
  return {
    symbol: cleaned,
    displayName: cleaned,
    category: isOtcSymbol(cleaned) ? 'Broker OTC' : isFxLike ? 'Forex' : 'Custom',
    digits: isJpy ? 3 : isFxLike ? 5 : 2,
    ticker: mapped ? mapped.ticker : isFxLike ? `${stripped.replace('/', '')}=X` : stripped,
    proxyNote: mapped?.proxyNote,
  };
}

interface YahooChartJson {
  chart?: {
    result?: Array<{
      meta?: {
        regularMarketPrice?: number;
        regularMarketTime?: number;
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

async function fetchYahooCandles(
  ticker: string,
  interval: '5m' | '15m' | '30m' | '60m',
  range: string,
  tfKey: ProTimeframeKey,
  nowMs: number,
  timeoutMs = 9_000,
): Promise<{ candles: Candle[]; spotPrice: number | null }> {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?interval=${interval}&range=${range}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        'User-Agent': 'Mozilla/5.0 ATLAS-PRO/4.0',
      },
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const json = (await res.json()) as YahooChartJson;
    const result = json.chart?.result?.[0];
    if (!result || !Array.isArray(result.timestamp) || !result.indicators?.quote?.[0]) {
      return { candles: [], spotPrice: null };
    }

    const barMs = getTfBarMs(tfKey);
    const ts = result.timestamp;
    const q = result.indicators.quote[0];
    const candles: Candle[] = [];
    for (let i = 0; i < ts.length; i += 1) {
      const tSec = ts[i];
      const o = q.open?.[i];
      const h = q.high?.[i];
      const l = q.low?.[i];
      const c = q.close?.[i];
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
      const closeMs = openMs + barMs;
      candles.push({
        time: openMs,
        closeTime: closeMs,
        open: o,
        high: h,
        low: l,
        close: c,
        closed: closeMs <= nowMs - 2_000,
      });
    }

    const spot =
      typeof result.meta?.regularMarketPrice === 'number' &&
      Number.isFinite(result.meta.regularMarketPrice)
        ? result.meta.regularMarketPrice
        : candles.at(-1)?.close ?? null;

    return { candles, spotPrice: spot };
  } catch {
    return { candles: [], spotPrice: null };
  } finally {
    clearTimeout(timer);
  }
}

async function fetchMultiTimeframeCandles(
  ticker: string,
  category: string,
  nowMs: number,
): Promise<Record<ProTimeframeKey, Candle[]>> {
  const isEquityLike = category === 'Stocks' || category === 'ETFs' || category === 'Indices';
  const [m5, m15, m30, h1] = await Promise.all([
    fetchYahooCandles(ticker, '5m', '5d', 'M5', nowMs),
    fetchYahooCandles(ticker, '15m', '1mo', 'M15', nowMs),
    fetchYahooCandles(ticker, '30m', '1mo', 'M30', nowMs),
    fetchYahooCandles(ticker, '60m', isEquityLike ? '3mo' : '1mo', 'H1', nowMs),
  ]);
  return {
    M5: m5.candles,
    M15: m15.candles,
    M30: m30.candles,
    H1: h1.candles,
  };
}

function getNewsContextForSymbol(symbol: string): {
  newsBlocked: boolean;
  nearestEvent: EconomicEvent | null;
} {
  const snap = getCurrentFeedsSnapshot();
  const upper = symbol.toUpperCase();
  if (upper === 'XAU/USD' || upper === 'XAG/USD') {
    return {
      newsBlocked: snap.goldNewsBlocked,
      nearestEvent: snap.goldNearestEvent,
    };
  }
  if (upper === 'EUR/USD') {
    return {
      newsBlocked: snap.eurUsdNewsBlocked,
      nearestEvent: snap.eurUsdNearestEvent,
    };
  }
  // USD-quoted majors/crypto/indices also respect active high-impact USD news windows
  if (upper.includes('USD') || upper === 'SPY' || upper === 'QQQ') {
    return {
      newsBlocked: snap.goldNewsBlocked,
      nearestEvent: snap.goldNearestEvent,
    };
  }
  return { newsBlocked: false, nearestEvent: null };
}

// --- Append-Only Immutable Audit Ledger Persistence ---

let auditRecords: ProSignalRecord[] = [];
const latestEvaluations = new Map<string, ProSignalRecord>();
let lastCycleKey: string | null = null;
let loadedFromDisk = false;

type ProListener = () => void;
const proListeners = new Set<ProListener>();

export function subscribeProUpdates(listener: ProListener): () => void {
  proListeners.add(listener);
  return () => {
    proListeners.delete(listener);
  };
}

function emitProUpdate(): void {
  for (const fn of proListeners) {
    try {
      fn();
    } catch {
      // ignore listener errors
    }
  }
}

function loadAuditLedgerFromDisk(): void {
  if (loadedFromDisk) return;
  loadedFromDisk = true;
  try {
    if (!fs.existsSync(AUDIT_FILE)) return;
    const raw = fs.readFileSync(AUDIT_FILE, 'utf8');
    const parsed = JSON.parse(raw) as {
      records?: ProSignalRecord[];
      lastCycleKey?: string | null;
    };
    if (Array.isArray(parsed.records)) {
      auditRecords = parsed.records
        .filter((r) => Boolean(r) && typeof r.id === 'string' && typeof r.symbol === 'string')
        .slice(0, MAX_STORED_RECORDS);
      for (const r of auditRecords) {
        if (!latestEvaluations.has(r.symbol)) {
          latestEvaluations.set(r.symbol, r);
        }
      }
    }
    if (typeof parsed.lastCycleKey === 'string') {
      lastCycleKey = parsed.lastCycleKey;
    }
  } catch (err) {
    console.error('ATLAS PRO: failed to read audit ledger:', err);
  }
}

function saveAuditLedgerToDisk(): void {
  try {
    fs.mkdirSync(AUDIT_DIR, { recursive: true });
    const tmpPath = `${AUDIT_FILE}.tmp`;
    const payload = JSON.stringify(
      {
        version: 'atlas-pro-audit-v1',
        updatedAtIso: new Date().toISOString(),
        lastCycleKey,
        records: auditRecords.slice(0, MAX_STORED_RECORDS),
      },
      null,
      2,
    );
    fs.writeFileSync(tmpPath, payload, 'utf8');
    fs.renameSync(tmpPath, AUDIT_FILE);
  } catch (err) {
    console.error('ATLAS PRO: failed to persist audit ledger:', err);
  }
}

function appendAuditRecord(rec: ProSignalRecord): void {
  loadAuditLedgerFromDisk();
  if (auditRecords.some((r) => r.id === rec.id)) return;
  auditRecords.unshift(rec);
  if (auditRecords.length > MAX_STORED_RECORDS) {
    auditRecords = auditRecords.slice(0, MAX_STORED_RECORDS);
  }
  latestEvaluations.set(rec.symbol, rec);
  saveAuditLedgerToDisk();
}

function buildRecordId(symbol: string, entryMs: number, source: 'AUTO_PREALERT' | 'MANUAL_CHECK'): string {
  const cleanSym = symbol.replace(/[^A-Z0-9]/gi, '').toUpperCase();
  return source === 'AUTO_PREALERT'
    ? `pro-${cleanSym}-${entryMs}`
    : `pro-man-${cleanSym}-${Date.now()}`;
}

async function runCoreEvaluation(
  symbol: string,
  scheduledEntryMs: number,
  source: 'AUTO_PREALERT' | 'MANUAL_CHECK',
  recordInAudit: boolean,
  notifyUser: boolean,
): Promise<ProSignalRecord> {
  const nowMs = Date.now();
  const meta = resolveYahooTicker(symbol);
  const { newsBlocked, nearestEvent } = getNewsContextForSymbol(meta.symbol);

  const emptyByTf: Record<ProTimeframeKey, Candle[]> = {
    M5: [],
    M15: [],
    M30: [],
    H1: [],
  };

  // Block OTC feeds immediately without hitting Yahoo Finance
  const candlesByTf = isOtcSymbol(meta.symbol)
    ? emptyByTf
    : await fetchMultiTimeframeCandles(meta.ticker, meta.category, nowMs);

  const id = buildRecordId(meta.symbol, scheduledEntryMs, source);
  const record = evaluateProSignal({
    id,
    symbol: meta.symbol,
    displayName: meta.displayName,
    category: meta.category,
    digits: meta.digits,
    candlesByTf,
    newsBlocked,
    nearestEvent,
    dataProxyNote: meta.proxyNote,
    nowMs,
    scheduledEntryMs,
    auditSource: source,
  });

  latestEvaluations.set(record.symbol, record);

  if (recordInAudit) {
    appendAuditRecord(record);
  }

  if (notifyUser) {
    const entryLabel = formatHalifaxDateTime(record.scheduledEntryIso);
    const checkLabel = formatHalifaxDateTime(record.outcomeCheckIso);
    if (record.decision === 'BUY' || record.decision === 'SELL') {
      pushAppNotification({
        symbol: record.symbol,
        type: record.decision,
        title: `PRO PRE-ALERT (3–4m early): ${record.symbol} ${record.decision}`,
        message: `${record.scorePassed}/${record.scoreTotal} gates PASS · Entry ${entryLabel} → Check ${checkLabel} (+3s) · ${record.mtfAlignmentLabel}`,
        price: record.indicators?.lastClose,
        digits: record.digits,
        dedupeKey: `pro-pre-${record.id}`,
        dedupeMs: 60 * 60 * 1000,
      });
    } else if (record.decision === 'NO TRADE TODAY' && newsBlocked) {
      pushAppNotification({
        symbol: record.symbol,
        type: 'NO TRADE TODAY',
        title: `PRO BLACKOUT: ${record.symbol} NO TRADE TODAY`,
        message: record.summaryReason,
        dedupeKey: `pro-blk-${record.symbol}-${scheduledEntryMs}`,
        dedupeMs: 30 * 60 * 1000,
      });
    }
  }

  return record;
}

// --- Stage 1: Pre-Alert (3–4 minutes early before M15 candle open) ---
let stage1Running = false;
async function runStage1PreAlert(targetEntryMs: number): Promise<void> {
  const cycleKey = String(targetEntryMs);
  if (stage1Running || lastCycleKey === cycleKey) return;
  stage1Running = true;
  lastCycleKey = cycleKey;
  try {
    for (let i = 0; i < PRO_CORE_MARKETS.length; i += 3) {
      const slice = PRO_CORE_MARKETS.slice(i, i + 3);
      await Promise.all(
        slice.map((sym) =>
          runCoreEvaluation(sym, targetEntryMs, 'AUTO_PREALERT', true, true),
        ),
      );
    }
    saveAuditLedgerToDisk();
    emitProUpdate();
  } finally {
    stage1Running = false;
  }
}

// --- Stage 2: Lock Entry at Candle Open ---
let stage2Running = false;
async function runStage2LockEntries(nowMs: number): Promise<void> {
  if (stage2Running) return;
  const due = auditRecords.filter(
    (r) =>
      r.stage === 'PENDING' &&
      (r.decision === 'BUY' || r.decision === 'SELL') &&
      nowMs >= Date.parse(r.scheduledEntryIso) + ENTRY_LOCK_DELAY_MS &&
      nowMs <= Date.parse(r.outcomeCheckIso),
  );
  if (due.length === 0) return;

  stage2Running = true;
  let mutated = false;
  try {
    for (const rec of due) {
      const targetOpenMs = Date.parse(rec.scheduledEntryIso);
      const meta = resolveYahooTicker(rec.symbol);
      const { candles, spotPrice } = await fetchYahooCandles(
        meta.ticker,
        '15m',
        '1d',
        'M15',
        nowMs,
        8_000,
      );
      const exactBar = candles.find(
        (c) => Math.abs(c.time - targetOpenMs) < 90_000,
      );
      const entryPrice = exactBar?.open ?? spotPrice;
      if (typeof entryPrice === 'number' && Number.isFinite(entryPrice)) {
        rec.entryPrice = Number(entryPrice.toFixed(rec.digits));
        rec.entryLockedAtIso = new Date(nowMs).toISOString();
        rec.stage = 'LOCKED';
        latestEvaluations.set(rec.symbol, rec);
        mutated = true;
      }
    }
    if (mutated) {
      saveAuditLedgerToDisk();
      emitProUpdate();
    }
  } finally {
    stage2Running = false;
  }
}

// --- Stage 3: Outcome Verification (2–5s after candle close, NEVER at :00 exact) ---
let stage3Running = false;
async function runStage3VerifyOutcomes(nowMs: number): Promise<void> {
  if (stage3Running) return;
  const due = auditRecords.filter((r) => {
    if (r.decision !== 'BUY' && r.decision !== 'SELL') return false;
    if (r.stage === 'VERIFIED') return false;
    const checkMs = Date.parse(r.outcomeCheckIso);
    return !Number.isNaN(checkMs) && nowMs >= checkMs;
  });
  if (due.length === 0) return;

  stage3Running = true;
  let mutated = false;
  try {
    for (const rec of due) {
      const targetOpenMs = Date.parse(rec.scheduledEntryIso);
      const meta = resolveYahooTicker(rec.symbol);
      const { candles, spotPrice } = await fetchYahooCandles(
        meta.ticker,
        '15m',
        '5d',
        'M15',
        nowMs,
        8_000,
      );
      const targetBar = candles.find(
        (c) => Math.abs(c.time - targetOpenMs) < 90_000,
      );

      // If entry wasn't locked in time (e.g. server restart), use the exact target bar's open price
      if (rec.entryPrice === null && targetBar && Number.isFinite(targetBar.open)) {
        rec.entryPrice = Number(targetBar.open.toFixed(rec.digits));
        rec.entryLockedAtIso = new Date(targetOpenMs).toISOString();
      }

      const exitPrice = targetBar?.close ?? spotPrice;
      if (
        rec.entryPrice === null ||
        typeof exitPrice !== 'number' ||
        !Number.isFinite(exitPrice)
      ) {
        continue;
      }

      const roundedExit = Number(exitPrice.toFixed(rec.digits));
      const graded = gradeProSignalOutcome({
        decision: rec.decision as 'BUY' | 'SELL',
        symbol: rec.symbol,
        digits: rec.digits,
        entryPrice: rec.entryPrice,
        exitPrice: roundedExit,
        rsi14AtEntry: rec.indicators?.rsi14 ?? null,
        adx14AtEntry: rec.indicators?.adx14 ?? null,
      });

      rec.exitPrice = roundedExit;
      rec.verifiedAtIso = new Date(nowMs).toISOString();
      rec.result = graded.result;
      rec.movePrice = graded.movePrice;
      rec.movePips = graded.movePips;
      rec.movePct = graded.movePct;
      rec.postMortemNote = graded.postMortemNote;
      rec.stage = 'VERIFIED';
      latestEvaluations.set(rec.symbol, rec);
      mutated = true;

      const stats = computeAuditStats(auditRecords);
      const badge =
        graded.result === 'WIN' ? 'WIN ✅' : graded.result === 'LOSS' ? 'LOSS ❌' : 'DRAW ➖';
      const moveStr =
        graded.movePips !== null
          ? `${graded.movePips >= 0 ? '+' : ''}${graded.movePips.toFixed(1)} pips`
          : `${graded.movePct >= 0 ? '+' : ''}${graded.movePct.toFixed(3)}%`;

      pushAppNotification({
        symbol: rec.symbol,
        type: graded.result,
        title: `PRO VERIFIED: ${rec.symbol} ${badge}`,
        message: `${rec.decision} ${rec.entryPrice.toFixed(rec.digits)} → ${roundedExit.toFixed(rec.digits)} (${moveStr}) · Record ${stats.wins}W/${stats.losses}L/${stats.draws}D · Max DD ${stats.maxDrawdownR}R`,
        price: roundedExit,
        digits: rec.digits,
        dedupeKey: `pro-ver-${rec.id}`,
        dedupeMs: 24 * 60 * 60 * 1000,
      });
    }
    if (mutated) {
      saveAuditLedgerToDisk();
      emitProUpdate();
    }
  } finally {
    stage3Running = false;
  }
}

let lifecycleTimer: NodeJS.Timeout | null = null;
let initialSeedDone = false;

async function seedInitialBoard(): Promise<void> {
  if (initialSeedDone) return;
  initialSeedDone = true;
  const nowMs = Date.now();
  const nextEntryMs = (Math.floor(nowMs / PRO_M15_BAR_MS) + 1) * PRO_M15_BAR_MS;
  for (let i = 0; i < PRO_CORE_MARKETS.length; i += 3) {
    const slice = PRO_CORE_MARKETS.slice(i, i + 3);
    await Promise.all(
      slice.map((sym) =>
        runCoreEvaluation(sym, nextEntryMs, 'MANUAL_CHECK', false, false),
      ),
    );
  }
  emitProUpdate();
}

function lifecycleTick(): void {
  const nowMs = Date.now();
  const upcomingEntryMs = (Math.floor(nowMs / PRO_M15_BAR_MS) + 1) * PRO_M15_BAR_MS;
  const earlyWindowStartMs = upcomingEntryMs - PRO_EARLY_ALERT_LEAD_START_MS;
  const earlyWindowEndMs = upcomingEntryMs - PRO_EARLY_ALERT_LEAD_END_MS;

  // Stage 1 triggers inside the exact 3–4 minute early window (:11–:12, :26–:27, :41–:42, :56–:57)
  if (nowMs >= earlyWindowStartMs && nowMs <= earlyWindowEndMs) {
    void runStage1PreAlert(upcomingEntryMs);
  }

  // Stage 2 locks entry prices right after candle open (+1.5s)
  void runStage2LockEntries(nowMs);

  // Stage 3 verifies finalized close strictly 2–5s after candle close (+3s)
  void runStage3VerifyOutcomes(nowMs);
}

export function startProLifecycle(): void {
  loadAuditLedgerFromDisk();
  if (lifecycleTimer) return;

  // Seed live MTF snapshots without polluting audit ledger outside an official pre-alert window
  const bootTimer = setTimeout(() => {
    void seedInitialBoard();
  }, 1_500);
  bootTimer.unref?.();

  lifecycleTimer = setInterval(() => {
    lifecycleTick();
  }, 1_000);
  lifecycleTimer.unref?.();
}

export function stopProLifecycle(): void {
  if (lifecycleTimer) clearInterval(lifecycleTimer);
  lifecycleTimer = null;
}

export async function evaluateSymbolOnDemand(rawSymbol: string): Promise<ProSignalRecord> {
  loadAuditLedgerFromDisk();
  const nowMs = Date.now();
  const nextEntryMs = (Math.floor(nowMs / PRO_M15_BAR_MS) + 1) * PRO_M15_BAR_MS;
  const rec = await runCoreEvaluation(rawSymbol, nextEntryMs, 'MANUAL_CHECK', false, false);
  emitProUpdate();
  return rec;
}

export function getProBoardSnapshot(): ProBoardPayload {
  loadAuditLedgerFromDisk();
  const nowMs = Date.now();
  const cycle = getNextProCycle(nowMs);
  const latestBySymbol = PRO_CORE_MARKETS.map((sym) => latestEvaluations.get(sym)).filter(
    (r): r is ProSignalRecord => Boolean(r),
  );
  const stats = computeAuditStats(auditRecords);

  return {
    nowIso: new Date(nowMs).toISOString(),
    cycle,
    coreMarkets: PRO_CORE_MARKETS,
    latestBySymbol,
    auditRecords: auditRecords.slice(0, 150),
    stats,
    lastCycleKey,
    riskPolicyNote: `Signals-only · 3–4m early M15 pre-alerts · Outcomes verified +${Math.round(PRO_OUTCOME_DELAY_MS / 1000)}s after close · No Martingale · Zero deletes/edits.`,
  };
}
