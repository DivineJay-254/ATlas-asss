import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowUpRight, BarChart3, BellPlus, RefreshCw, Search } from 'lucide-react';
import {
  type AnalyzeInterval,
  buildTradingViewUrl,
  buildTradingViewWidgetSymbol,
  type CatalogMarket,
  findCatalogMarket,
  getTradingViewFeedOptions,
  MARKET_CATALOG,
  MARKET_CATEGORIES,
  type MarketCategory,
  TRADINGVIEW_MARKETS_URL,
} from '../../shared/marketCatalog.ts';
import type { MarketId, MarketSignalSummary, SignalsBoardPayload } from '../../shared/types.ts';
import { TradingViewMarketOverview } from './TradingViewMarketOverview.tsx';
import { TradingViewTechnicalAnalysis } from './TradingViewTechnicalAnalysis.tsx';
import { TradingViewWidget } from './TradingViewWidget.tsx';

interface Props {
  onOpenAutoMarket: (market: MarketId) => void;
  onPinAlert?: (symbol: string, type: 'BUY' | 'SELL' | 'HOLD' | 'NO TRADE', note: string) => void;
  signalsBoard?: SignalsBoardPayload | null;
  onRefreshSignals?: () => Promise<void>;
  jumpSymbol?: string | null;
  onJumpHandled?: () => void;
}

const VERDICT_STYLE: Record<MarketSignalSummary['verdict'], string> = {
  BUY: 'border-emerald-500/45 bg-emerald-500/15 text-emerald-300',
  SELL: 'border-rose-500/45 bg-rose-500/15 text-rose-300',
  HOLD: 'border-amber-500/45 bg-amber-500/15 text-amber-300',
  'NO TRADE': 'border-slate-600/60 bg-slate-800/80 text-slate-300',
  PENDING: 'border-slate-700 bg-slate-900/60 text-slate-400',
};

const INTERVAL_OPTIONS: Array<{ key: AnalyzeInterval; label: string }> = [
  { key: '5min', label: '5M' },
  { key: '15min', label: '15M' },
  { key: '1h', label: '1H' },
  { key: '1day', label: '1D' },
];

const CATEGORY_BADGE: Record<MarketCategory, string> = {
  forex: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
  commodities: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  crypto: 'bg-purple-500/15 text-purple-300 border-purple-500/30',
  indices: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  stocks: 'bg-blue-500/15 text-blue-300 border-blue-500/30',
  bonds: 'bg-slate-500/20 text-slate-300 border-slate-600/40',
};

interface SelectedMarket {
  symbol: string;
  name: string;
  tvUrl: string;
  tvWidgetSymbol: string;
}

function resolveMarket(rawSymbol: string): SelectedMarket {
  const clean = rawSymbol.trim().toUpperCase();
  const found = findCatalogMarket(clean);
  return {
    symbol: found?.symbol ?? clean,
    name: found?.name ?? clean,
    tvUrl: buildTradingViewUrl(clean),
    tvWidgetSymbol: buildTradingViewWidgetSymbol(clean),
  };
}

export function MarketsExplorer({
  onOpenAutoMarket,
  onPinAlert,
  signalsBoard,
  onRefreshSignals,
  jumpSymbol,
  onJumpHandled,
}: Props) {
  const [category, setCategory] = useState<MarketCategory | 'all'>('all');
  const [verdictFilter, setVerdictFilter] = useState<'ALL' | 'BUY' | 'SELL' | 'HOLD' | 'NO TRADE'>('ALL');
  const [query, setQuery] = useState('');
  const [customSymbol, setCustomSymbol] = useState('');
  const [interval, setInterval] = useState<AnalyzeInterval>('15min');
  const [selected, setSelected] = useState<SelectedMarket>(() => resolveMarket('EUR/USD'));
  const [showOverview, setShowOverview] = useState(true);
  const [alertNote, setAlertNote] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [feedOverrides, setFeedOverrides] = useState<Record<string, string>>(() => {
    try {
      const raw = localStorage.getItem('atlas.tv.feeds.v1');
      if (!raw) return {};
      const parsed = JSON.parse(raw) as unknown;
      return parsed && typeof parsed === 'object' ? (parsed as Record<string, string>) : {};
    } catch {
      return {};
    }
  });
  const panelRef = useRef<HTMLDivElement | null>(null);

  const feedOptions = useMemo(
    () => getTradingViewFeedOptions(selected.symbol),
    [selected.symbol],
  );
  const activeTvWidgetSymbol =
    feedOverrides[selected.symbol] && feedOptions.includes(feedOverrides[selected.symbol])
      ? feedOverrides[selected.symbol]
      : selected.tvWidgetSymbol;

  function selectFeed(feed: string) {
    setFeedOverrides((prev) => {
      const next = { ...prev, [selected.symbol]: feed };
      try {
        localStorage.setItem('atlas.tv.feeds.v1', JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  }

  const categoryCounts = useMemo(() => {
    const c: Record<string, number> = { all: MARKET_CATALOG.length };
    for (const m of MARKET_CATALOG) {
      c[m.category] = (c[m.category] ?? 0) + 1;
    }
    return c;
  }, []);

  const signalBySymbol = useMemo(() => {
    const map = new Map<string, MarketSignalSummary>();
    for (const s of signalsBoard?.signals ?? []) {
      map.set(s.symbol.toUpperCase(), s);
    }
    return map;
  }, [signalsBoard]);

  const verdictCounts = useMemo(() => {
    const counts = { BUY: 0, SELL: 0, HOLD: 0, 'NO TRADE': 0 };
    for (const s of signalsBoard?.signals ?? []) {
      if (s.verdict in counts) {
        counts[s.verdict as keyof typeof counts] += 1;
      }
    }
    return counts;
  }, [signalsBoard]);

  const selectedSignal = signalBySymbol.get(selected.symbol.toUpperCase()) ?? null;

  const filteredMarkets = useMemo(() => {
    const q = query.trim().toLowerCase();
    return MARKET_CATALOG.filter((m) => {
      if (category !== 'all' && m.category !== category) return false;
      if (verdictFilter !== 'ALL') {
        const sig = signalBySymbol.get(m.symbol.toUpperCase());
        if (!sig || sig.verdict !== verdictFilter) return false;
      }
      if (!q) return true;
      return (
        m.symbol.toLowerCase().includes(q) ||
        m.name.toLowerCase().includes(q) ||
        m.category.toLowerCase().includes(q)
      );
    });
  }, [category, verdictFilter, query, signalBySymbol]);

  function openMarket(symbol: string, shouldScroll = true) {
    const clean = symbol.trim().toUpperCase();
    if (!clean) return;
    setSelected(resolveMarket(clean));
    if (shouldScroll) {
      setTimeout(() => {
        panelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 60);
    }
  }

  useEffect(() => {
    if (!jumpSymbol) return;
    openMarket(jumpSymbol, true);
    onJumpHandled?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jumpSymbol]);

  function handleCustomSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!customSymbol.trim()) return;
    openMarket(customSymbol, true);
  }

  function handleSavePin(type: 'BUY' | 'SELL' | 'HOLD' | 'NO TRADE') {
    if (!onPinAlert) return;
    const note = alertNote.trim() || `TradingView ${interval} readout logged`;
    onPinAlert(selected.symbol, type, note);
    setAlertNote('');
  }

  function renderMarketRow(m: CatalogMarket) {
    const isSelected = selected.symbol === m.symbol;
    const sig = signalBySymbol.get(m.symbol.toUpperCase());
    const verdict = sig?.verdict ?? 'PENDING';
    return (
      <div
        key={m.symbol}
        className={`rounded-xl border p-3.5 flex flex-col justify-between gap-2.5 transition-colors ${
          isSelected
            ? 'border-sky-500/60 bg-sky-500/5'
            : 'border-slate-800 bg-[#111822] hover:border-slate-700'
        }`}
      >
        <div className="space-y-1.5">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="font-mono text-sm font-semibold text-white">{m.symbol}</span>
                <span
                  className={`text-[10px] font-medium uppercase tracking-wide px-1.5 py-0.5 rounded border ${CATEGORY_BADGE[m.category]}`}
                >
                  {m.category}
                </span>
              </div>
              <div className="text-xs text-slate-300 mt-1 truncate">{m.name}</div>
            </div>

            <span
              className={`text-[10px] font-bold uppercase tracking-wide px-2 py-0.5 rounded-md border whitespace-nowrap shrink-0 ${VERDICT_STYLE[verdict]}`}
            >
              {verdict === 'PENDING' ? 'Scanning…' : verdict}
            </span>
          </div>

          {sig && sig.lastClose !== undefined ? (
            <div className="space-y-0.5">
              <div className="flex items-center justify-between gap-2 text-[11px] font-mono tabular-nums">
                <span className="text-slate-200">{sig.lastClose.toFixed(sig.digits)}</span>
                {sig.periodChangePct !== undefined && (
                  <span className={sig.periodChangePct >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                    {sig.periodChangePct >= 0 ? '+' : ''}
                    {sig.periodChangePct.toFixed(2)}%
                  </span>
                )}
              </div>
              {sig.entryWindowLabel && (
                <div className="text-[11px] text-slate-400 leading-snug line-clamp-2">
                  {sig.entryWindowLabel}
                </div>
              )}
            </div>
          ) : (
            <div className="text-[11px] font-mono text-slate-500 truncate">
              {buildTradingViewWidgetSymbol(m.symbol)}
            </div>
          )}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => openMarket(m.symbol, true)}
            className="flex-1 min-h-[38px] px-3 rounded-lg bg-sky-500/15 border border-sky-500/35 text-xs font-semibold text-sky-300 hover:bg-sky-500/25 transition-colors inline-flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <BarChart3 className="w-3.5 h-3.5" />
            <span>Analyze</span>
          </button>

          {(m.symbol === 'EUR/USD' || m.symbol === 'XAU/USD') && (
            <button
              type="button"
              onClick={() => onOpenAutoMarket(m.symbol === 'XAU/USD' ? 'XAUUSD' : 'EURUSD')}
              className="min-h-[38px] px-2.5 rounded-lg border border-emerald-500/35 bg-emerald-500/10 text-[11px] font-semibold text-emerald-300 hover:bg-emerald-500/20 transition-colors whitespace-nowrap cursor-pointer"
            >
              Today
            </button>
          )}

          <a
            href={m.tvUrl}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={`Open ${m.symbol} on TradingView`}
            title={`Open ${m.symbol} on TradingView`}
            className="min-h-[38px] min-w-[38px] rounded-lg border border-slate-700 bg-slate-900/60 text-slate-300 hover:text-white hover:border-slate-500 inline-flex items-center justify-center transition-colors"
          >
            <ArrowUpRight className="w-4 h-4" />
          </a>
        </div>
      </div>
    );
  }

  return (
    <section className="space-y-5">
      {/* Intro & Search */}
      <div className="rounded-2xl border border-slate-800 bg-[#111822] p-4 sm:p-5 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-lg font-bold text-white">All Markets · TradingView Live</h1>
            <p className="text-xs text-slate-400 mt-1 leading-relaxed">
              100% powered by TradingView real-time charts, quotes, and BUY/SELL/NEUTRAL technical signal gauges across all {MARKET_CATALOG.length} markets — no API rate limits.
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0 flex-wrap">
            {onRefreshSignals && (
              <button
                type="button"
                disabled={refreshing}
                onClick={async () => {
                  setRefreshing(true);
                  try {
                    await onRefreshSignals();
                  } finally {
                    setRefreshing(false);
                  }
                }}
                className="inline-flex items-center gap-1.5 min-h-[38px] px-3 rounded-lg border border-sky-500/40 bg-sky-500/15 text-xs font-semibold text-sky-300 hover:bg-sky-500/25 disabled:opacity-50 transition-colors whitespace-nowrap cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                <span>{refreshing ? 'Scanning…' : 'Scan Now'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setShowOverview((v) => !v)}
              className="min-h-[38px] px-3 rounded-lg border border-slate-700 text-xs font-medium text-slate-200 hover:border-sky-500/60 hover:text-sky-300 transition-colors whitespace-nowrap cursor-pointer"
            >
              {showOverview ? 'Hide Live Quotes' : 'Show Live Quotes'}
            </button>
            <a
              href={TRADINGVIEW_MARKETS_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 min-h-[38px] px-3 rounded-lg border border-slate-700 text-xs font-medium text-slate-200 hover:border-sky-500/60 hover:text-sky-300 transition-colors whitespace-nowrap"
            >
              <span>TradingView</span>
              <ArrowUpRight className="w-3.5 h-3.5" />
            </a>
          </div>
        </div>

        {/* Verdict filter bar */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
          {(['ALL', 'BUY', 'SELL', 'HOLD', 'NO TRADE'] as const).map((vf) => {
            const active = verdictFilter === vf;
            const count =
              vf === 'ALL'
                ? signalsBoard?.scannedCount ?? 0
                : verdictCounts[vf];
            return (
              <button
                key={vf}
                type="button"
                onClick={() => setVerdictFilter(vf)}
                className={`min-h-[32px] px-2.5 rounded-lg text-[11px] font-bold border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? vf === 'BUY'
                      ? 'border-emerald-500/60 bg-emerald-500/20 text-emerald-300'
                      : vf === 'SELL'
                        ? 'border-rose-500/60 bg-rose-500/20 text-rose-300'
                        : vf === 'HOLD'
                          ? 'border-amber-500/60 bg-amber-500/20 text-amber-300'
                          : 'border-sky-500/60 bg-sky-500/15 text-sky-300'
                    : 'border-slate-800 bg-[#0b1117] text-slate-400 hover:text-slate-200'
                }`}
              >
                {vf} ({count})
              </button>
            );
          })}
          {signalsBoard && (
            <span className="text-[11px] text-slate-500 pl-2 whitespace-nowrap">
              Scanned {signalsBoard.scannedCount}/{signalsBoard.totalCount} live
            </span>
          )}
        </div>

        <form onSubmit={handleCustomSubmit} className="flex flex-col sm:flex-row gap-2 pt-1">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter catalog (e.g. BTC, Gold, SPY, Apple)…"
              className="w-full min-h-[42px] pl-9 pr-3 rounded-xl border border-slate-800 bg-[#0b1117] text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-500"
            />
          </div>

          <div className="flex gap-2">
            <input
              type="text"
              value={customSymbol}
              onChange={(e) => setCustomSymbol(e.target.value)}
              placeholder="Custom (e.g. DOGE/USD, NFLX)"
              className="w-full sm:w-56 min-h-[42px] px-3 rounded-xl border border-slate-800 bg-[#0b1117] text-sm font-mono text-slate-100 placeholder:font-sans placeholder:text-slate-500 focus:outline-none focus:border-sky-500"
            />
            <button
              type="submit"
              disabled={!customSymbol.trim()}
              className="min-h-[42px] px-4 rounded-xl bg-sky-500 text-slate-950 text-xs font-semibold hover:bg-sky-400 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Analyze
            </button>
          </div>
        </form>

        <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
          {MARKET_CATEGORIES.map(({ key, label }) => {
            const active = category === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => setCategory(key)}
                className={`min-h-[34px] px-3 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'border-sky-500/60 bg-sky-500/15 text-sky-300'
                    : 'border-slate-800 bg-[#0b1117] text-slate-400 hover:text-slate-200'
                }`}
              >
                {label} ({categoryCounts[key] ?? 0})
              </button>
            );
          })}
        </div>
      </div>

      {/* Live TradingView Quotes Overview Table (All 6 Categories) */}
      {showOverview && (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs text-slate-400 px-1">
            <span>Live TradingView Market Quotes</span>
            <span>Real-time prices across all 6 categories</span>
          </div>
          <TradingViewMarketOverview />
        </div>
      )}

      {/* Selected Market: TradingView Signal Gauge + Advanced Real-Time Chart */}
      <div
        ref={panelRef}
        className="rounded-2xl border border-sky-500/35 bg-[#111822] p-4 sm:p-5 space-y-4"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-xl font-bold font-mono text-white">{selected.symbol}</h2>
              <span className="text-[11px] font-semibold px-2 py-0.5 rounded-md border border-emerald-500/35 bg-emerald-500/10 text-emerald-300">
                TradingView Live
              </span>
              <span className="text-[11px] font-mono text-slate-400">{activeTvWidgetSymbol}</span>
            </div>
            <div className="text-xs text-slate-400 mt-0.5">{selected.name}</div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <div className="inline-flex rounded-lg border border-slate-800 bg-[#0b1117] p-0.5">
              {INTERVAL_OPTIONS.map((opt) => (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() => setInterval(opt.key)}
                  className={`min-h-[32px] px-2.5 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                    interval === opt.key
                      ? 'bg-sky-500 text-slate-950'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <a
              href={selected.tvUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 min-h-[34px] px-3 rounded-lg border border-slate-700 text-xs font-medium text-slate-200 hover:border-sky-500/60 hover:text-sky-300 transition-colors whitespace-nowrap"
            >
              <span>Open Full</span>
              <ArrowUpRight className="w-3.5 h-3.5" />
            </a>
          </div>
        </div>

        {selectedSignal && selectedSignal.verdict !== 'PENDING' && (
          <div className={`rounded-xl border p-3.5 space-y-1.5 ${VERDICT_STYLE[selectedSignal.verdict]}`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-xs font-bold uppercase tracking-wide">
                  15M Signal: {selectedSignal.verdict}
                </span>
                {selectedSignal.lastClose !== undefined && (
                  <span className="font-mono text-xs text-white">
                    {selectedSignal.lastClose.toFixed(selectedSignal.digits)}
                  </span>
                )}
                {selectedSignal.rsi14 !== null && selectedSignal.rsi14 !== undefined && (
                  <span className="font-mono text-[11px] opacity-85">RSI {selectedSignal.rsi14}</span>
                )}
              </div>
              {selectedSignal.entryWindowLabel && (
                <span className="text-[11px] font-medium text-slate-100">
                  {selectedSignal.entryWindowLabel}
                </span>
              )}
            </div>
            <p className="text-xs text-slate-200/90 leading-snug">{selectedSignal.verdictReason}</p>
            {selectedSignal.dataProxyNote && (
              <p className="text-[11px] text-amber-200/80">{selectedSignal.dataProxyNote}</p>
            )}
          </div>
        )}

        {feedOptions.length > 1 && (
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            <span className="text-slate-400">TradingView feed:</span>
            {feedOptions.map((feed) => (
              <button
                key={feed}
                type="button"
                onClick={() => selectFeed(feed)}
                className={`min-h-[26px] px-2 rounded-md border font-mono transition-colors cursor-pointer ${
                  activeTvWidgetSymbol === feed
                    ? 'border-sky-500/60 bg-sky-500/15 text-sky-300 font-semibold'
                    : 'border-slate-800 bg-[#0b1117] text-slate-400 hover:text-slate-200'
                }`}
              >
                {feed}
              </button>
            ))}
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          <div className="lg:col-span-4 space-y-3">
            <TradingViewTechnicalAnalysis
              tvWidgetSymbol={activeTvWidgetSymbol}
              displaySymbol={selected.symbol}
              interval={interval}
              height={435}
            />

            {onPinAlert && (
              <div className="rounded-xl border border-slate-800 bg-[#0b1117] p-3 space-y-2">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-300">
                  <BellPlus className="w-3.5 h-3.5 text-sky-400" />
                  <span>Pin alert note from TradingView</span>
                </div>
                <input
                  type="text"
                  value={alertNote}
                  onChange={(e) => setAlertNote(e.target.value)}
                  placeholder="Optional note (e.g. Strong Buy on 15M)"
                  className="w-full min-h-[36px] px-2.5 rounded-lg border border-slate-800 bg-[#111822] text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-500"
                />
                <div className="grid grid-cols-4 gap-1.5">
                  <button
                    type="button"
                    onClick={() => handleSavePin('BUY')}
                    className="min-h-[32px] rounded-md border border-emerald-500/40 bg-emerald-500/15 text-[10px] font-bold text-emerald-300 hover:bg-emerald-500/25 cursor-pointer"
                  >
                    BUY
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSavePin('SELL')}
                    className="min-h-[32px] rounded-md border border-rose-500/40 bg-rose-500/15 text-[10px] font-bold text-rose-300 hover:bg-rose-500/25 cursor-pointer"
                  >
                    SELL
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSavePin('HOLD')}
                    className="min-h-[32px] rounded-md border border-amber-500/40 bg-amber-500/15 text-[10px] font-bold text-amber-300 hover:bg-amber-500/25 cursor-pointer"
                  >
                    HOLD
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSavePin('NO TRADE')}
                    className="min-h-[32px] rounded-md border border-slate-600/60 bg-slate-800 text-[10px] font-bold text-slate-300 hover:bg-slate-700 cursor-pointer"
                  >
                    NONE
                  </button>
                </div>
              </div>
            )}
          </div>

          <div className="lg:col-span-8">
            <TradingViewWidget
              tvWidgetSymbol={activeTvWidgetSymbol}
              displaySymbol={selected.symbol}
              interval={interval}
            />
          </div>
        </div>
      </div>

      {/* All Markets Grid */}
      <div className="space-y-2">
        <div className="flex items-center justify-between text-xs text-slate-400 px-1">
          <span>Showing {filteredMarkets.length} market(s)</span>
          <span>Click any market to load live chart &amp; signal gauge</span>
        </div>

        {filteredMarkets.length === 0 ? (
          <div className="rounded-2xl border border-slate-800 bg-[#111822] p-6 text-center text-sm text-slate-400">
            No catalog market matched &ldquo;{query}&rdquo;. Type any ticker in the Custom box above.
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {filteredMarkets.map(renderMarketRow)}
          </div>
        )}
      </div>
    </section>
  );
}
