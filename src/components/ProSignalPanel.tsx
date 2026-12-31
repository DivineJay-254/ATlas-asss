import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Copy,
  Lock,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import {
  formatProAlertText,
  formatProVerificationText,
  getNextProCycle,
} from '../../shared/proEngine.ts';
import { formatHalifaxDateTime } from '../../shared/time.ts';
import type {
  ProBoardPayload,
  ProDecision,
  ProGateStatus,
  ProSignalRecord,
  ProTimeframeBias,
} from '../../shared/types.ts';

interface ProSignalPanelProps {
  proState: ProBoardPayload | null;
  loading: boolean;
  onRefresh: () => void;
  onEvaluateSymbol: (symbol: string) => Promise<ProSignalRecord | null>;
}

type AuditFilter = 'ALL' | 'VERIFIED' | 'ACTIVE' | 'SKIPPED';

function formatCountdown(totalSec: number): string {
  const s = Math.max(0, Math.floor(totalSec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}m ${String(rem).padStart(2, '0')}s`;
}

function decisionClasses(decision: ProDecision): string {
  if (decision === 'BUY') return 'border-emerald-500/45 bg-emerald-500/15 text-emerald-300';
  if (decision === 'SELL') return 'border-rose-500/45 bg-rose-500/15 text-rose-300';
  if (decision === 'WAIT') return 'border-amber-500/45 bg-amber-500/15 text-amber-300';
  return 'border-slate-600 bg-slate-800/80 text-slate-300';
}

function biasBadgeClasses(bias: ProTimeframeBias): string {
  if (bias === 'BULLISH') return 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300';
  if (bias === 'BEARISH') return 'border-rose-500/35 bg-rose-500/10 text-rose-300';
  if (bias === 'NEUTRAL') return 'border-amber-500/30 bg-amber-500/10 text-amber-200';
  return 'border-slate-700 bg-slate-900 text-slate-500';
}

function shortBias(bias: ProTimeframeBias): string {
  if (bias === 'BULLISH') return 'BULL';
  if (bias === 'BEARISH') return 'BEAR';
  if (bias === 'NEUTRAL') return 'FLAT';
  return 'N/A';
}

function GateIcon({ status }: { status: ProGateStatus }) {
  if (status === 'PASS') return <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />;
  if (status === 'FAIL') return <XCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />;
  return <Clock className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />;
}

export function ProSignalPanel({
  proState,
  loading,
  onRefresh,
  onEvaluateSymbol,
}: ProSignalPanelProps) {
  const [selectedSymbol, setSelectedSymbol] = useState<string>('EUR/USD');
  const [customInput, setCustomInput] = useState('');
  const [checkingSymbol, setCheckingSymbol] = useState(false);
  const [customRecord, setCustomRecord] = useState<ProSignalRecord | null>(null);
  const [checkError, setCheckError] = useState<string | null>(null);
  const [auditFilter, setAuditFilter] = useState<AuditFilter>('ALL');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const liveCycle = useMemo(() => getNextProCycle(nowMs), [nowMs]);

  const activeRecord = useMemo(() => {
    if (customRecord && customRecord.symbol.toUpperCase() === selectedSymbol.toUpperCase()) {
      return customRecord;
    }
    return (
      proState?.latestBySymbol.find(
        (r) => r.symbol.toUpperCase() === selectedSymbol.toUpperCase(),
      ) ??
      proState?.latestBySymbol[0] ??
      null
    );
  }, [proState, selectedSymbol, customRecord]);

  const filteredAudit = useMemo(() => {
    const list = proState?.auditRecords ?? [];
    if (auditFilter === 'VERIFIED') return list.filter((r) => r.stage === 'VERIFIED');
    if (auditFilter === 'ACTIVE') {
      return list.filter(
        (r) =>
          (r.decision === 'BUY' || r.decision === 'SELL') &&
          (r.stage === 'PENDING' || r.stage === 'LOCKED'),
      );
    }
    if (auditFilter === 'SKIPPED') {
      return list.filter((r) => r.decision === 'WAIT' || r.decision === 'NO TRADE TODAY');
    }
    return list;
  }, [proState, auditFilter]);

  async function handleCheckSymbol(e: React.FormEvent) {
    e.preventDefault();
    const cleaned = customInput.trim();
    if (!cleaned) return;
    setCheckingSymbol(true);
    setCheckError(null);
    try {
      const rec = await onEvaluateSymbol(cleaned);
      if (rec) {
        setCustomRecord(rec);
        setSelectedSymbol(rec.symbol);
      }
    } catch (err) {
      setCheckError(err instanceof Error ? err.message : 'Unable to evaluate symbol.');
    } finally {
      setCheckingSymbol(false);
    }
  }

  async function handleCopy(text: string, id: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId((cur) => (cur === id ? null : cur)), 1800);
    } catch {
      // Clipboard unavailable in restricted context
    }
  }

  const stats = proState?.stats;

  return (
    <div className="space-y-5">
      {/* Early Pre-Alert Lifecycle Countdown */}
      <section className="rounded-2xl border border-sky-500/35 bg-[#111822] p-4 sm:p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <ShieldCheck className="w-5 h-5 text-sky-400 shrink-0" />
            <div>
              <h1 className="text-base font-bold text-white tracking-tight">
                ATLAS PRO · Signals-Only MTF Intelligence
              </h1>
              <p className="text-xs text-slate-400">
                Pre-alerts fire <span className="text-sky-300 font-semibold">3–4 min early</span> before M15 candle open · Entry locks at open · Outcome checked <span className="text-sky-300 font-semibold">+3s after close</span>
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onRefresh}
            disabled={loading}
            className="inline-flex items-center gap-1.5 min-h-[36px] px-3 rounded-lg border border-slate-700 bg-[#0b1117] text-xs font-medium text-slate-200 hover:border-sky-500/60 disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
          <div className={`rounded-xl border p-3 ${liveCycle.inEarlyWindow ? 'border-emerald-500/50 bg-emerald-500/10' : 'border-slate-800 bg-[#0b1117]'}`}>
            <div className="text-[11px] uppercase tracking-wider text-slate-400">
              1 · Early Pre-Alert (3–4m early)
            </div>
            <div className="mt-1 font-mono font-semibold text-white">
              {liveCycle.inEarlyWindow
                ? 'PRE-ALERT WINDOW OPEN'
                : formatHalifaxDateTime(liveCycle.nextEarlyAlertIso)}
            </div>
            <div className="mt-0.5 text-[11px] text-sky-300 font-mono tabular-nums">
              {liveCycle.inEarlyWindow
                ? 'Scanning M5 / M15 / M30 / H1'
                : `In ${formatCountdown(liveCycle.secondsToEarlyAlert)}`}
            </div>
          </div>

          <div className="rounded-xl border border-slate-800 bg-[#0b1117] p-3">
            <div className="text-[11px] uppercase tracking-wider text-slate-400">
              2 · Lock Entry (Candle Open)
            </div>
            <div className="mt-1 font-mono font-semibold text-white">
              {formatHalifaxDateTime(liveCycle.nextEntryIso)}
            </div>
            <div className="mt-0.5 text-[11px] text-slate-400 font-mono tabular-nums">
              Next open in {formatCountdown(liveCycle.secondsToEntry)}
            </div>
          </div>

          <div className="rounded-xl border border-slate-800 bg-[#0b1117] p-3">
            <div className="text-[11px] uppercase tracking-wider text-slate-400">
              3 · Verify Close (+3s delay)
            </div>
            <div className="mt-1 font-mono font-semibold text-white">
              {formatHalifaxDateTime(liveCycle.nextCheckIso)}
            </div>
            <div className="mt-0.5 text-[11px] text-slate-400">
              Never graded at :00 exact
            </div>
          </div>
        </div>
      </section>

      {/* Permanent Safety & Risk Policy Guard */}
      <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 flex items-start gap-2.5 text-xs text-amber-200/95">
        <ShieldAlert className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
        <p className="leading-relaxed">
          <strong className="text-amber-200">Audit &amp; Market Guard:</strong> Real live feeds only — broker <code className="font-mono text-amber-100">_otc</code> feeds, ultra-short expiries (<code className="font-mono text-amber-100">S3–S30</code>), and unverified win-rate counters are treated as high-risk / non-authoritative. No auto-execution, no affiliate hype, <strong className="text-amber-100">no Martingale</strong>, and zero deletion or editing of losing / WAIT / NO TRADE records.
        </p>
      </div>

      {/* On-Demand Symbol Evaluator (Supports Testing Live or _otc Symbols) */}
      <form onSubmit={handleCheckSymbol} className="flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[210px]">
          <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={customInput}
            onChange={(e) => setCustomInput(e.target.value)}
            placeholder="Evaluate symbol (e.g. EUR/USD, BTC/USD, GBP/USD, or EURUSD_otc)"
            className="w-full min-h-[42px] pl-9 pr-3 rounded-xl border border-slate-800 bg-[#111822] text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-500"
          />
        </div>
        <button
          type="submit"
          disabled={checkingSymbol || !customInput.trim()}
          className="min-h-[42px] px-4 rounded-xl bg-sky-500 text-slate-950 text-xs font-bold hover:bg-sky-400 disabled:opacity-50 cursor-pointer whitespace-nowrap"
        >
          {checkingSymbol ? 'Evaluating…' : 'Check M5–H1'}
        </button>
      </form>
      {checkError && <p className="text-xs text-rose-400">{checkError}</p>}

      {/* Cumulative Immutable Record Strip */}
      {stats && (
        <section className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
          <div className="rounded-xl border border-slate-800 bg-[#111822] p-3">
            <div className="text-[11px] text-slate-400">Record (W / L / D)</div>
            <div className="mt-1 font-mono text-sm font-bold text-white tabular-nums">
              <span className="text-emerald-300">{stats.wins}W</span> /{' '}
              <span className="text-rose-300">{stats.losses}L</span> /{' '}
              <span className="text-amber-200">{stats.draws}D</span>
            </div>
          </div>
          <div className="rounded-xl border border-slate-800 bg-[#111822] p-3">
            <div className="text-[11px] text-slate-400">Win Rate (Flat 1R)</div>
            <div className="mt-1 font-mono text-sm font-bold text-white tabular-nums">
              {stats.winRatePct !== null ? `${stats.winRatePct.toFixed(1)}%` : 'No verified yet'}
            </div>
          </div>
          <div className="rounded-xl border border-slate-800 bg-[#111822] p-3">
            <div className="text-[11px] text-slate-400">Max Drawdown</div>
            <div className="mt-1 font-mono text-sm font-bold text-rose-300 tabular-nums">
              {stats.maxDrawdownR}R
            </div>
          </div>
          <div className="rounded-xl border border-slate-800 bg-[#111822] p-3">
            <div className="text-[11px] text-slate-400">Pending / Locked</div>
            <div className="mt-1 font-mono text-sm font-bold text-sky-300 tabular-nums">
              {stats.pendingCount} / {stats.lockedCount}
            </div>
          </div>
          <div className="rounded-xl border border-slate-800 bg-[#111822] p-3 col-span-2 sm:col-span-1">
            <div className="text-[11px] text-slate-400">WAIT / NO TRADE</div>
            <div className="mt-1 font-mono text-sm font-bold text-slate-200 tabular-nums">
              {stats.waitCount} / {stats.noTradeCount}
            </div>
          </div>
        </section>
      )}

      {/* Core Markets Multi-Timeframe Matrix */}
      <section className="space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-white">
            Core Markets · M5 / M15 / M30 / H1 Matrix
          </h2>
          <span className="text-[11px] text-slate-400 font-mono">
            {proState?.latestBySymbol.length ?? 0}/{proState?.coreMarkets.length ?? 9} evaluated
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
          {(proState?.latestBySymbol ?? []).map((rec) => {
            const isSelected = activeRecord?.symbol === rec.symbol;
            return (
              <button
                key={rec.symbol}
                type="button"
                onClick={() => setSelectedSymbol(rec.symbol)}
                className={`text-left rounded-xl border p-3.5 transition-colors cursor-pointer space-y-2 ${
                  isSelected
                    ? 'border-sky-500/70 bg-sky-500/10'
                    : 'border-slate-800 bg-[#111822] hover:border-slate-700'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-sm font-bold text-white truncate">{rec.symbol}</div>
                    <div className="text-[11px] text-slate-400 truncate">
                      {rec.indicators
                        ? rec.indicators.lastClose.toFixed(rec.digits)
                        : 'Data pending'}
                    </div>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded-md border text-[11px] font-bold whitespace-nowrap ${decisionClasses(rec.decision)}`}
                  >
                    {rec.decision}
                  </span>
                </div>

                <div className="flex items-center justify-between gap-2 text-[10px] font-mono">
                  <div className="flex items-center gap-1 flex-wrap">
                    {rec.mtf.map((tf) => (
                      <span
                        key={tf.timeframe}
                        className={`px-1.5 py-0.5 rounded border ${biasBadgeClasses(tf.bias)}`}
                      >
                        {tf.timeframe}:{shortBias(tf.bias)}
                      </span>
                    ))}
                  </div>
                  <span className="text-slate-300 font-semibold shrink-0">
                    {rec.scorePassed}/{rec.scoreTotal}
                  </span>
                </div>
              </button>
            );
          })}
          {(proState?.latestBySymbol.length ?? 0) === 0 && (
            <div className="col-span-full rounded-xl border border-slate-800 bg-[#111822] p-5 text-xs text-slate-400">
              Loading live M5, M15, M30, and H1 closed candles for core markets…
            </div>
          )}
        </div>
      </section>

      {/* Selected Asset Detailed Alert Card (Exact Requested Format) */}
      {activeRecord && (
        <section className="rounded-2xl border border-slate-700 bg-[#111822] p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-slate-800">
            <div className="space-y-1 min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-lg font-extrabold text-white tracking-tight">
                  {activeRecord.symbol}
                </h2>
                <span
                  className={`px-2 py-0.5 rounded-md border text-[10px] font-bold ${
                    activeRecord.isOtc
                      ? 'border-rose-500/50 bg-rose-500/15 text-rose-300'
                      : 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
                  }`}
                >
                  {activeRecord.marketSourceLabel}
                </span>
                <span
                  className={`px-2.5 py-0.5 rounded-md border text-xs font-extrabold ${decisionClasses(activeRecord.decision)}`}
                >
                  {activeRecord.decision}
                </span>
                <span className="px-2 py-0.5 rounded-md border border-slate-700 bg-[#0b1117] text-[10px] font-mono text-slate-300">
                  Status: {activeRecord.stage}
                </span>
              </div>
              <p className="text-xs text-slate-300 leading-relaxed">
                {activeRecord.summaryReason}
              </p>
            </div>

            <button
              type="button"
              onClick={() =>
                void handleCopy(formatProAlertText(activeRecord), `alert-${activeRecord.id}`)
              }
              className="inline-flex items-center gap-1.5 min-h-[34px] px-3 rounded-lg border border-slate-700 bg-[#0b1117] text-xs font-medium text-slate-200 hover:border-sky-500/60 cursor-pointer shrink-0"
            >
              <Copy className="w-3.5 h-3.5" />
              {copiedId === `alert-${activeRecord.id}` ? 'Copied Alert' : 'Copy Alert'}
            </button>
          </div>

          {/* Timing & MTF Row */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs font-mono">
            <div className="rounded-xl border border-slate-800 bg-[#0b1117] p-2.5">
              <div className="text-[10px] text-slate-400">TIMEFRAME &amp; ALIGNMENT</div>
              <div className="text-white font-semibold mt-0.5">
                {activeRecord.timeframe} · {activeRecord.mtfAlignmentLabel}
              </div>
            </div>
            <div className="rounded-xl border border-slate-800 bg-[#0b1117] p-2.5">
              <div className="text-[10px] text-slate-400">ENTRY TIME (NEXT OPEN)</div>
              <div className="text-sky-300 font-semibold mt-0.5">
                {formatHalifaxDateTime(activeRecord.scheduledEntryIso)}
              </div>
            </div>
            <div className="rounded-xl border border-slate-800 bg-[#0b1117] p-2.5">
              <div className="text-[10px] text-slate-400">CHECK TIME (+3S CLOSE)</div>
              <div className="text-white font-semibold mt-0.5">
                {formatHalifaxDateTime(activeRecord.outcomeCheckIso)}
              </div>
            </div>
          </div>

          {/* Key Indicators */}
          {activeRecord.indicators && (
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2 text-xs font-mono">
              <div className="rounded-lg border border-slate-800 bg-[#0b1117] p-2">
                <div className="text-[10px] text-slate-400">EMA 20</div>
                <div className="text-slate-100 font-semibold">
                  {activeRecord.indicators.ema20?.toFixed(activeRecord.digits) ?? '—'}
                </div>
              </div>
              <div className="rounded-lg border border-slate-800 bg-[#0b1117] p-2">
                <div className="text-[10px] text-slate-400">EMA 50</div>
                <div className="text-slate-100 font-semibold">
                  {activeRecord.indicators.ema50?.toFixed(activeRecord.digits) ?? '—'}
                </div>
              </div>
              <div className="rounded-lg border border-slate-800 bg-[#0b1117] p-2">
                <div className="text-[10px] text-slate-400">EMA 200</div>
                <div className="text-slate-100 font-semibold">
                  {activeRecord.indicators.ema200?.toFixed(activeRecord.digits) ?? '—'}
                </div>
              </div>
              <div className="rounded-lg border border-slate-800 bg-[#0b1117] p-2">
                <div className="text-[10px] text-slate-400">RSI (14)</div>
                <div className="text-slate-100 font-semibold">
                  {activeRecord.indicators.rsi14 ?? '—'}
                </div>
              </div>
              <div className="rounded-lg border border-slate-800 bg-[#0b1117] p-2">
                <div className="text-[10px] text-slate-400">MACD Hist</div>
                <div className="text-slate-100 font-semibold">
                  {activeRecord.indicators.macdHistogram !== null
                    ? activeRecord.indicators.macdHistogram.toFixed(5)
                    : '—'}
                </div>
              </div>
              <div className="rounded-lg border border-slate-800 bg-[#0b1117] p-2">
                <div className="text-[10px] text-slate-400">ATR (14)</div>
                <div className="text-slate-100 font-semibold">
                  {activeRecord.indicators.atrPct !== null
                    ? `${activeRecord.indicators.atrPct.toFixed(3)}%`
                    : '—'}
                </div>
              </div>
              <div className="rounded-lg border border-slate-800 bg-[#0b1117] p-2">
                <div className="text-[10px] text-slate-400">ADX (14)</div>
                <div className="text-slate-100 font-semibold">
                  {activeRecord.indicators.adx14 ?? '—'}
                </div>
              </div>
            </div>
          )}

          {/* Transparent 8-Gate Checklist */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-300">
                Confluence &amp; Risk Gate Checklist ({activeRecord.scorePassed}/{activeRecord.scoreTotal} Passed)
              </h3>
              <span className="text-[11px] font-mono text-slate-400">
                Strength: {activeRecord.strengthLabel}
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
              {activeRecord.gates.map((g) => (
                <div
                  key={g.id}
                  className="rounded-xl border border-slate-800 bg-[#0b1117] p-3 flex items-start gap-2.5"
                >
                  <GateIcon status={g.status} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-white">{g.label}</span>
                      <span
                        className={`text-[10px] font-bold font-mono ${
                          g.status === 'PASS'
                            ? 'text-emerald-400'
                            : g.status === 'FAIL'
                              ? 'text-rose-400'
                              : 'text-amber-300'
                        }`}
                      >
                        {g.status}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-400 mt-0.5 leading-snug">{g.detail}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Risk Framing & Invalidation */}
          <div className="rounded-xl border border-slate-800 bg-[#0b1117] p-3.5 space-y-1.5 text-xs">
            <div className="font-semibold text-slate-200 flex items-center gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5 text-amber-300" />
              Risk Framing &amp; Exact Invalidation
            </div>
            <p className="text-slate-300">
              <span className="text-slate-400">Invalidation:</span>{' '}
              {activeRecord.riskFraming.invalidationRule}
            </p>
            <p className="text-slate-400">
              <span className="text-slate-300">Size Cap:</span>{' '}
              {activeRecord.riskFraming.positionSizeCapNote}
            </p>
            <p className="text-slate-400">
              <span className="text-slate-300">Horizon:</span>{' '}
              {activeRecord.riskFraming.expiryHorizonLabel}
            </p>
            {activeRecord.dataProxyNote && (
              <p className="text-amber-200/90 text-[11px]">{activeRecord.dataProxyNote}</p>
            )}
          </div>
        </section>
      )}

      {/* Immutable Audit Ledger & Stage 3 Verification Cards */}
      <section className="rounded-2xl border border-slate-800 bg-[#111822] p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-800">
          <div className="flex items-center gap-2">
            <Lock className="w-4 h-4 text-slate-300" />
            <h2 className="text-sm font-semibold text-white">
              Immutable Audit Ledger ({proState?.auditRecords.length ?? 0} logged)
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                ['ALL', 'All'],
                ['VERIFIED', 'Verified'],
                ['ACTIVE', 'Pending/Locked'],
                ['SKIPPED', 'WAIT / NO TRADE'],
              ] as Array<[AuditFilter, string]>
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setAuditFilter(key)}
                className={`min-h-[30px] px-2.5 rounded-lg border text-[11px] font-medium cursor-pointer ${
                  auditFilter === key
                    ? 'border-sky-500/60 bg-sky-500/15 text-sky-300'
                    : 'border-slate-800 bg-[#0b1117] text-slate-400 hover:text-slate-200'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <p className="text-[11px] text-slate-400">
          Every official 3–4 min early pre-alert cycle writes all BUY, SELL, WAIT, and NO TRADE TODAY evaluations here permanently. No delete or edit controls exist.
        </p>

        {filteredAudit.length === 0 ? (
          <div className="rounded-xl border border-slate-800 bg-[#0b1117] p-5 text-xs text-slate-400 text-center">
            No audit entries in this filter yet. The next official cycle logs automatically at{' '}
            <span className="font-mono text-sky-300">
              {formatHalifaxDateTime(liveCycle.nextEarlyAlertIso)}
            </span>{' '}
            (3–4 min before M15 open).
          </div>
        ) : (
          <div className="space-y-2.5 max-h-[540px] overflow-y-auto pr-1">
            {filteredAudit.map((rec) => {
              const resultBadge =
                rec.result === 'WIN'
                  ? 'WIN ✅'
                  : rec.result === 'LOSS'
                    ? 'LOSS ❌'
                    : rec.result === 'DRAW'
                      ? 'DRAW ➖'
                      : rec.stage;
              const moveText =
                rec.movePips !== null
                  ? `${rec.movePips >= 0 ? '+' : ''}${rec.movePips.toFixed(1)} pips (${rec.movePct?.toFixed(3) ?? '0'}%)`
                  : rec.movePct !== null
                    ? `${rec.movePct >= 0 ? '+' : ''}${rec.movePct.toFixed(3)}%`
                    : null;

              return (
                <div
                  key={rec.id}
                  className="rounded-xl border border-slate-800 bg-[#0b1117] p-3.5 space-y-2"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-sm text-white">{rec.symbol}</span>
                      <span
                        className={`px-2 py-0.5 rounded border text-[10px] font-bold ${decisionClasses(rec.decision)}`}
                      >
                        {rec.decision}
                      </span>
                      <span className="text-[11px] font-mono text-slate-400">
                        {rec.scorePassed}/{rec.scoreTotal} gates
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded border text-[10px] font-bold font-mono ${
                          rec.result === 'WIN'
                            ? 'border-emerald-500/45 bg-emerald-500/15 text-emerald-300'
                            : rec.result === 'LOSS'
                              ? 'border-rose-500/45 bg-rose-500/15 text-rose-300'
                              : rec.result === 'DRAW'
                                ? 'border-amber-500/40 bg-amber-500/10 text-amber-200'
                                : 'border-slate-700 bg-slate-900 text-slate-300'
                        }`}
                      >
                        {resultBadge}
                      </span>
                    </div>

                    {rec.stage === 'VERIFIED' && stats && (
                      <button
                        type="button"
                        onClick={() =>
                          void handleCopy(
                            formatProVerificationText(rec, stats),
                            `ver-${rec.id}`,
                          )
                        }
                        className="text-[11px] text-sky-300 hover:text-sky-200 inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Copy className="w-3 h-3" />
                        {copiedId === `ver-${rec.id}` ? 'Copied' : 'Copy Verification'}
                      </button>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] font-mono text-slate-400">
                    <span>Entry: {formatHalifaxDateTime(rec.scheduledEntryIso)}</span>
                    <span>Check (+3s): {formatHalifaxDateTime(rec.outcomeCheckIso)}</span>
                    {rec.entryPrice !== null && (
                      <span className="text-slate-200">
                        {rec.entryPrice.toFixed(rec.digits)} →{' '}
                        {rec.exitPrice !== null ? rec.exitPrice.toFixed(rec.digits) : 'Pending'}
                        {moveText ? ` (${moveText})` : ''}
                      </span>
                    )}
                  </div>

                  <p className="text-xs text-slate-300 leading-snug">
                    {rec.postMortemNote ?? rec.summaryReason}
                  </p>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
