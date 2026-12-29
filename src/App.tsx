import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  BookOpen,
  Calculator,
  ChevronDown,
  ChevronUp,
  Newspaper,
  PlugZap,
  RefreshCw,
} from 'lucide-react';
import {
  areBrokerInputsComplete,
  calculateCadRisk,
  DEFAULT_RISK_CONFIG,
  evaluateMarketSnapshot,
} from '../shared/engine.ts';
import {
  areGoldBrokerInputsComplete,
  calculateGoldRisk,
  DEFAULT_GOLD_CONFIG,
  evaluateGoldSnapshot,
} from '../shared/goldEngine.ts';
import {
  formatHalifaxDateTime,
  formatHalifaxTime,
  getNyFxTradingDayKey,
} from '../shared/time.ts';
import type {
  ConnectionsTestResponse,
  EvaluatedGoldResponse,
  EvaluatedMarketResponse,
  GoldConfig,
  HeadlineExplanationResponse,
  HeadlineItem,
  JournalEntry,
  MarketId,
  RiskConfig,
  RiskUsageState,
} from '../shared/types.ts';
import { CandlestickChart } from './components/CandlestickChart.tsx';
import { DecisionCard } from './components/DecisionCard.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { GoldRiskCalculator } from './components/GoldRiskCalculator.tsx';
import { LiveClock } from './components/LiveClock.tsx';
import { OfflineIndicator } from './components/OfflineIndicator.tsx';
import { PWAInstallButton } from './components/PWAInstallButton.tsx';
import { NewsAndHeadlines } from './components/NewsAndHeadlines.tsx';
import { RiskCalculator } from './components/RiskCalculator.tsx';
import { SignalJournal } from './components/SignalJournal.tsx';

type TabKey = 'today' | 'news' | 'calculator' | 'journal';

const JOURNAL_STORAGE_KEY = 'atlas.signal.journal.v1';
const GOLD_JOURNAL_STORAGE_KEY = 'atlas.gold.journal.v1';
const RISK_STORAGE_KEY = 'atlas.signal.riskConfig.v2';
const GOLD_CONFIG_STORAGE_KEY = 'atlas.gold.config.v1';

function loadStoredJournal(key: string): JournalEntry[] {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (entry): entry is JournalEntry =>
        Boolean(entry) &&
        typeof entry === 'object' &&
        (entry as Record<string, unknown>).dataSource !== 'SAMPLE DATA',
    );
  } catch {
    return [];
  }
}

function parseStoredNullable(v: unknown, allowZero: boolean): number | null {
  if (typeof v !== 'number' || !Number.isFinite(v)) return null;
  if (allowZero ? v < 0 : v <= 0) return null;
  return v;
}

function loadStoredRiskConfig(): RiskConfig {
  try {
    const raw = localStorage.getItem(RISK_STORAGE_KEY);
    if (!raw) return DEFAULT_RISK_CONFIG;
    const parsed = JSON.parse(raw) as Partial<RiskConfig>;
    return {
      ...DEFAULT_RISK_CONFIG,
      accountBalanceCad:
        typeof parsed.accountBalanceCad === 'number' && Number.isFinite(parsed.accountBalanceCad)
          ? Math.max(0, parsed.accountBalanceCad)
          : DEFAULT_RISK_CONFIG.accountBalanceCad,
      riskPct:
        typeof parsed.riskPct === 'number' && Number.isFinite(parsed.riskPct)
          ? Math.min(5, Math.max(0.05, parsed.riskPct))
          : DEFAULT_RISK_CONFIG.riskPct,
      assumedSpreadPips: parseStoredNullable(parsed.assumedSpreadPips, true),
      commissionPips: parseStoredNullable(parsed.commissionPips, true),
      volumeMin: parseStoredNullable(parsed.volumeMin, false),
      volumeStep: parseStoredNullable(parsed.volumeStep, false),
    };
  } catch {
    return DEFAULT_RISK_CONFIG;
  }
}

function loadStoredGoldConfig(): GoldConfig {
  try {
    const raw = localStorage.getItem(GOLD_CONFIG_STORAGE_KEY);
    if (!raw) return DEFAULT_GOLD_CONFIG;
    const parsed = JSON.parse(raw) as Partial<GoldConfig>;
    return {
      ...DEFAULT_GOLD_CONFIG,
      accountBalanceCad:
        typeof parsed.accountBalanceCad === 'number' && Number.isFinite(parsed.accountBalanceCad)
          ? Math.max(0, parsed.accountBalanceCad)
          : DEFAULT_GOLD_CONFIG.accountBalanceCad,
      riskPct:
        typeof parsed.riskPct === 'number' && Number.isFinite(parsed.riskPct)
          ? Math.min(5, Math.max(0.05, parsed.riskPct))
          : DEFAULT_GOLD_CONFIG.riskPct,
      sweepAtrMult:
        typeof parsed.sweepAtrMult === 'number' && parsed.sweepAtrMult > 0
          ? Math.min(5, parsed.sweepAtrMult)
          : DEFAULT_GOLD_CONFIG.sweepAtrMult,
      fvgAtrMult:
        typeof parsed.fvgAtrMult === 'number' && parsed.fvgAtrMult > 0
          ? Math.min(5, parsed.fvgAtrMult)
          : DEFAULT_GOLD_CONFIG.fvgAtrMult,
      stopAtrMult:
        typeof parsed.stopAtrMult === 'number' && parsed.stopAtrMult > 0
          ? Math.min(5, parsed.stopAtrMult)
          : DEFAULT_GOLD_CONFIG.stopAtrMult,
      entryToleranceAtrMult:
        typeof parsed.entryToleranceAtrMult === 'number' && parsed.entryToleranceAtrMult > 0
          ? Math.min(5, parsed.entryToleranceAtrMult)
          : DEFAULT_GOLD_CONFIG.entryToleranceAtrMult,
      contractSize: parseStoredNullable(parsed.contractSize, false),
      volumeMin: parseStoredNullable(parsed.volumeMin, false),
      volumeStep: parseStoredNullable(parsed.volumeStep, false),
      spreadUsd: parseStoredNullable(parsed.spreadUsd, true),
      commissionUsdPerLot: parseStoredNullable(parsed.commissionUsdPerLot, true),
      paperTestOnly: typeof parsed.paperTestOnly === 'boolean' ? parsed.paperTestOnly : true,
    };
  } catch {
    return DEFAULT_GOLD_CONFIG;
  }
}

/**
 * Computes daily, weekly, and consecutive loss limits across BOTH EUR/USD and XAU/USD combined.
 */
function computeCombinedRiskUsage(
  eurEntries: JournalEntry[],
  goldEntries: JournalEntry[],
  eurRiskPct: number,
  goldRiskPct: number,
  nowMs: number,
): RiskUsageState {
  const todayKey = getNyFxTradingDayKey(nowMs);
  const sevenDaysAgoMs = nowMs - 7 * 24 * 60 * 60 * 1000;

  const combined = [
    ...eurEntries.map((e) => ({ entry: e, riskPct: eurRiskPct })),
    ...goldEntries.map((e) => ({ entry: e, riskPct: goldRiskPct })),
  ];

  const taken = combined.filter(
    ({ entry: e }) =>
      e.outcome === 'OPEN' ||
      e.outcome === 'WIN' ||
      e.outcome === 'LOSS' ||
      e.outcome === 'BREAKEVEN',
  );

  const tradesToday = taken.filter(({ entry: e }) => {
    const ms = new Date(e.recordedAtIso).getTime();
    return !Number.isNaN(ms) && getNyFxTradingDayKey(ms) === todayKey;
  }).length;

  const closedSorted = taken
    .filter(
      ({ entry: e }) =>
        (e.outcome === 'WIN' || e.outcome === 'LOSS' || e.outcome === 'BREAKEVEN') &&
        e.resultR !== null,
    )
    .slice()
    .sort((a, b) => new Date(b.entry.recordedAtIso).getTime() - new Date(a.entry.recordedAtIso).getTime());

  let consecutiveLosses = 0;
  for (const { entry: e } of closedSorted) {
    if (e.outcome === 'LOSS' || (e.resultR ?? 0) < 0) {
      consecutiveLosses += 1;
    } else {
      break;
    }
  }

  let dailyNetPct = 0;
  let weeklyNetPct = 0;
  for (const { entry: e, riskPct } of closedSorted) {
    const ms = new Date(e.recordedAtIso).getTime();
    if (Number.isNaN(ms)) continue;
    const pct = (e.resultR ?? 0) * riskPct;
    if (getNyFxTradingDayKey(ms) === todayKey) dailyNetPct += pct;
    if (ms >= sevenDaysAgoMs) weeklyNetPct += pct;
  }

  return {
    tradesToday,
    consecutiveLosses,
    dailyLossPct: dailyNetPct < 0 ? Math.round(Math.abs(dailyNetPct) * 100) / 100 : 0,
    weeklyLossPct: weeklyNetPct < 0 ? Math.round(Math.abs(weeklyNetPct) * 100) / 100 : 0,
  };
}

const TABS: Array<{ key: TabKey; label: string; icon: typeof Activity }> = [
  { key: 'today', label: 'Today', icon: Activity },
  { key: 'news', label: 'News', icon: Newspaper },
  { key: 'calculator', label: 'Size', icon: Calculator },
  { key: 'journal', label: 'Journal', icon: BookOpen },
];

function AtlasDashboard() {
  const [market, setMarket] = useState<MarketId>('EURUSD');
  const [tab, setTab] = useState<TabKey>('today');
  const [showAllRules, setShowAllRules] = useState(false);

  const [marketData, setMarketData] = useState<EvaluatedMarketResponse | null>(null);
  const [goldData, setGoldData] = useState<EvaluatedGoldResponse | null>(null);
  const [loadingMarket, setLoadingMarket] = useState(false);
  const [marketError, setMarketError] = useState<string | null>(null);

  const [testingConnections, setTestingConnections] = useState(false);
  const [connectionReport, setConnectionReport] = useState<ConnectionsTestResponse | null>(null);
  const [connectionError, setConnectionError] = useState<string | null>(null);

  const [riskConfig, setRiskConfig] = useState<RiskConfig>(() => loadStoredRiskConfig());
  const [stopDistanceInput, setStopDistanceInput] = useState<number>(12.0);
  const [goldConfig, setGoldConfig] = useState<GoldConfig>(() => loadStoredGoldConfig());
  const [goldStopUsdInput, setGoldStopUsdInput] = useState<number>(8.0);

  const [journalEntries, setJournalEntries] = useState<JournalEntry[]>(() =>
    loadStoredJournal(JOURNAL_STORAGE_KEY),
  );
  const [goldJournalEntries, setGoldJournalEntries] = useState<JournalEntry[]>(() =>
    loadStoredJournal(GOLD_JOURNAL_STORAGE_KEY),
  );
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(JOURNAL_STORAGE_KEY, JSON.stringify(journalEntries));
    } catch {
      // Ignore storage quota errors
    }
  }, [journalEntries]);

  useEffect(() => {
    try {
      localStorage.setItem(GOLD_JOURNAL_STORAGE_KEY, JSON.stringify(goldJournalEntries));
    } catch {
      // Ignore storage quota errors
    }
  }, [goldJournalEntries]);

  function notify(msg: string) {
    setToast(msg);
    setTimeout(() => setToast(null), 2400);
  }

  const loadMarkets = useCallback(
    async (forceRefresh = false) => {
      setLoadingMarket(true);
      setMarketError(null);
      try {
        const eurParams = new URLSearchParams();
        if (riskConfig.assumedSpreadPips !== null) eurParams.set('spreadPips', String(riskConfig.assumedSpreadPips));
        if (riskConfig.commissionPips !== null) eurParams.set('commissionPips', String(riskConfig.commissionPips));
        if (riskConfig.volumeMin !== null) eurParams.set('volumeMin', String(riskConfig.volumeMin));
        if (riskConfig.volumeStep !== null) eurParams.set('volumeStep', String(riskConfig.volumeStep));
        if (forceRefresh) eurParams.set('refresh', '1');

        const goldParams = new URLSearchParams();
        if (goldConfig.contractSize !== null) goldParams.set('contractSize', String(goldConfig.contractSize));
        if (goldConfig.volumeMin !== null) goldParams.set('volumeMin', String(goldConfig.volumeMin));
        if (goldConfig.volumeStep !== null) goldParams.set('volumeStep', String(goldConfig.volumeStep));
        if (goldConfig.spreadUsd !== null) goldParams.set('spreadUsd', String(goldConfig.spreadUsd));
        if (goldConfig.commissionUsdPerLot !== null) goldParams.set('commissionUsdPerLot', String(goldConfig.commissionUsdPerLot));
        goldParams.set('sweepAtrMult', String(goldConfig.sweepAtrMult));
        goldParams.set('fvgAtrMult', String(goldConfig.fvgAtrMult));
        goldParams.set('stopAtrMult', String(goldConfig.stopAtrMult));
        goldParams.set('entryToleranceAtrMult', String(goldConfig.entryToleranceAtrMult));
        goldParams.set('paperTestOnly', goldConfig.paperTestOnly ? '1' : '0');

        const [eurRes, goldRes] = await Promise.all([
          fetch(`/api/market/snapshot${eurParams.toString() ? `?${eurParams.toString()}` : ''}`),
          fetch(`/api/market/gold/snapshot${goldParams.toString() ? `?${goldParams.toString()}` : ''}`),
        ]);

        if (!eurRes.ok) {
          const body = (await eurRes.json().catch(() => ({}))) as { error?: string };
          throw new Error(body.error ?? `EUR/USD fetch failed (${eurRes.status})`);
        }
        if (!goldRes.ok) {
          const body = (await goldRes.json().catch(() => ({}))) as { error?: string };
          throw new Error(body.error ?? `XAU/USD fetch failed (${goldRes.status})`);
        }

        const eurJson = (await eurRes.json()) as EvaluatedMarketResponse;
        const goldJson = (await goldRes.json()) as EvaluatedGoldResponse;
        setMarketData(eurJson);
        setGoldData(goldJson);

        if (eurJson.evaluation.activeSignal) {
          setStopDistanceInput(eurJson.evaluation.activeSignal.stopDistancePips);
        }
        if (goldJson.evaluation.activeSignal) {
          setGoldStopUsdInput(goldJson.evaluation.activeSignal.stopDistanceUsd);
        }
      } catch (err) {
        setMarketError(err instanceof Error ? err.message : 'Unable to fetch market snapshots.');
      } finally {
        setLoadingMarket(false);
      }
    },
    [
      riskConfig.assumedSpreadPips,
      riskConfig.commissionPips,
      riskConfig.volumeMin,
      riskConfig.volumeStep,
      goldConfig.contractSize,
      goldConfig.volumeMin,
      goldConfig.volumeStep,
      goldConfig.spreadUsd,
      goldConfig.commissionUsdPerLot,
      goldConfig.sweepAtrMult,
      goldConfig.fvgAtrMult,
      goldConfig.stopAtrMult,
      goldConfig.entryToleranceAtrMult,
      goldConfig.paperTestOnly,
    ],
  );

  useEffect(() => {
    void loadMarkets(false);
  }, [loadMarkets]);

  useEffect(() => {
    const es = new EventSource('/api/market/stream');
    es.addEventListener('schedule_update', () => {
      void loadMarkets(false);
    });

    const fallbackPoll = window.setInterval(() => void loadMarkets(false), 60_000);
    return () => {
      es.close();
      window.clearInterval(fallbackPoll);
    };
  }, [loadMarkets]);

  async function handleTestConnections() {
    setTestingConnections(true);
    setConnectionError(null);
    try {
      const res = await fetch('/api/connections/test', { method: 'POST' });
      const body = (await res.json().catch(() => ({}))) as ConnectionsTestResponse & {
        error?: string;
      };
      if (!res.ok) {
        throw new Error(body.error ?? `Connection test failed (${res.status})`);
      }
      setConnectionReport(body);
    } catch (err) {
      setConnectionError(err instanceof Error ? err.message : 'Connection test failed.');
    } finally {
      setTestingConnections(false);
    }
  }

  // Shared daily, weekly, and consecutive loss limits across BOTH EUR/USD and XAU/USD
  const combinedRiskUsage = useMemo(() => {
    const nowMs = marketData?.snapshot.nowIso
      ? new Date(marketData.snapshot.nowIso).getTime()
      : Date.now();
    return computeCombinedRiskUsage(
      journalEntries,
      goldJournalEntries,
      riskConfig.riskPct,
      goldConfig.riskPct,
      nowMs,
    );
  }, [
    journalEntries,
    goldJournalEntries,
    riskConfig.riskPct,
    goldConfig.riskPct,
    marketData?.snapshot.nowIso,
  ]);

  const eurEvaluation = useMemo(() => {
    if (!marketData) return null;
    return evaluateMarketSnapshot(
      {
        ...marketData.snapshot,
        spreadPips: riskConfig.assumedSpreadPips,
        commissionPips: riskConfig.commissionPips,
        symbolSpec: {
          ...marketData.snapshot.symbolSpec,
          volumeMin: riskConfig.volumeMin,
          volumeStep: riskConfig.volumeStep,
        },
      },
      riskConfig,
      combinedRiskUsage,
    );
  }, [marketData, riskConfig, combinedRiskUsage]);

  const goldEvaluation = useMemo(() => {
    if (!goldData) return null;
    return evaluateGoldSnapshot(goldData.snapshot, goldConfig, combinedRiskUsage);
  }, [goldData, goldConfig, combinedRiskUsage]);

  const usdcadRate = marketData?.snapshot.usdcadRate ?? goldData?.snapshot.usdcadRate ?? null;

  const eurLiveRisk = useMemo(() => {
    if (
      !areBrokerInputsComplete(riskConfig) ||
      usdcadRate === null ||
      riskConfig.assumedSpreadPips === null ||
      riskConfig.commissionPips === null ||
      riskConfig.volumeMin === null ||
      riskConfig.volumeStep === null
    ) {
      return null;
    }
    return calculateCadRisk({
      accountBalanceCad: riskConfig.accountBalanceCad,
      riskPct: riskConfig.riskPct,
      stopDistancePips: stopDistanceInput,
      spreadPips: riskConfig.assumedSpreadPips,
      commissionPips: riskConfig.commissionPips,
      usdcadRate,
      volumeMin: riskConfig.volumeMin,
      volumeStep: riskConfig.volumeStep,
    });
  }, [riskConfig, stopDistanceInput, usdcadRate]);

  const goldLiveRisk = useMemo(() => {
    if (
      !areGoldBrokerInputsComplete(goldConfig) ||
      usdcadRate === null ||
      goldConfig.contractSize === null ||
      goldConfig.volumeMin === null ||
      goldConfig.volumeStep === null ||
      goldConfig.spreadUsd === null ||
      goldConfig.commissionUsdPerLot === null
    ) {
      return null;
    }
    return calculateGoldRisk({
      accountBalanceCad: goldConfig.accountBalanceCad,
      riskPct: goldConfig.riskPct,
      stopDistanceUsd: goldStopUsdInput,
      spreadUsd: goldConfig.spreadUsd,
      commissionUsdPerLot: goldConfig.commissionUsdPerLot,
      contractSize: goldConfig.contractSize,
      usdcadRate,
      volumeMin: goldConfig.volumeMin,
      volumeStep: goldConfig.volumeStep,
    });
  }, [goldConfig, goldStopUsdInput, usdcadRate]);

  function handleSaveEurSettings() {
    try {
      localStorage.setItem(RISK_STORAGE_KEY, JSON.stringify(riskConfig));
      notify('EUR/USD broker & risk settings saved.');
    } catch {
      notify('Could not save EUR/USD settings.');
    }
  }

  function handleClearEurBroker() {
    const next: RiskConfig = {
      ...riskConfig,
      assumedSpreadPips: null,
      commissionPips: null,
      volumeMin: null,
      volumeStep: null,
    };
    setRiskConfig(next);
    try {
      localStorage.setItem(RISK_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore
    }
    notify('EUR/USD broker inputs cleared — forced to WAIT.');
  }

  function handleSaveGoldSettings() {
    try {
      localStorage.setItem(GOLD_CONFIG_STORAGE_KEY, JSON.stringify(goldConfig));
      notify('XAU/USD settings saved.');
    } catch {
      notify('Could not save gold settings.');
    }
  }

  function handleClearGoldBroker() {
    const next: GoldConfig = {
      ...goldConfig,
      contractSize: null,
      volumeMin: null,
      volumeStep: null,
      spreadUsd: null,
      commissionUsdPerLot: null,
    };
    setGoldConfig(next);
    try {
      localStorage.setItem(GOLD_CONFIG_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore
    }
    notify('XAU/USD broker specs cleared — forced to WAIT.');
  }

  function handleLogEurDecision() {
    if (!eurEvaluation) return;
    const active = eurEvaluation.activeSignal;
    const entry: JournalEntry = {
      id: `eur-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      market: 'EURUSD',
      recordedAtIso: new Date().toISOString(),
      decision: eurEvaluation.decision,
      entryType: active ? 'SIGNAL' : 'REJECTION',
      dataSource: eurEvaluation.dataSource,
      ruleVersion: eurEvaluation.ruleVersion,
      reason: eurEvaluation.headlineReason.slice(0, 500),
      plannedEntry: active ? active.entry : null,
      plannedStop: active ? active.stop : null,
      plannedTarget: active ? active.target : null,
      plannedRR: active ? active.rrRatio : null,
      actualEntry: null,
      actualExit: null,
      resultR: null,
      outcome: active ? 'OPEN' : 'REJECTED',
      notes: '',
    };
    setJournalEntries((prev) => [entry, ...prev].slice(0, 250));
    notify(active ? 'EUR/USD signal saved.' : 'EUR/USD note saved.');
  }

  function handleLogGoldDecision() {
    if (!goldEvaluation) return;
    const active = goldEvaluation.activeSignal;
    const entry: JournalEntry = {
      id: `xau-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      market: 'XAUUSD',
      recordedAtIso: new Date().toISOString(),
      decision: goldEvaluation.decision,
      entryType: active ? 'SIGNAL' : 'REJECTION',
      dataSource: goldEvaluation.dataSource,
      ruleVersion: goldEvaluation.ruleVersion,
      paperTestOnly: goldEvaluation.paperTestOnly,
      reason: goldEvaluation.headlineReason.slice(0, 500),
      plannedEntry: active ? active.entry : null,
      plannedStop: active ? active.stop : null,
      plannedTarget: active ? active.target : null,
      plannedRR: active ? active.rrRatio : null,
      actualEntry: null,
      actualExit: null,
      resultR: null,
      outcome: active ? 'OPEN' : 'REJECTED',
      notes: '',
    };
    setGoldJournalEntries((prev) => [entry, ...prev].slice(0, 250));
    notify(active ? 'XAU/USD signal saved.' : 'XAU/USD note saved.');
  }

  function updateEntryIn(
    setter: React.Dispatch<React.SetStateAction<JournalEntry[]>>,
    id: string,
    patch: {
      actualEntry: number | null;
      actualExit: number | null;
      resultR: number | null;
      outcome: JournalEntry['outcome'];
      notes: string;
    },
  ) {
    setter((prev) => prev.map((item) => (item.id === id ? { ...item, ...patch } : item)));
    notify('Entry updated.');
  }

  function deleteEntryIn(
    setter: React.Dispatch<React.SetStateAction<JournalEntry[]>>,
    id: string,
  ) {
    setter((prev) => prev.filter((item) => item.id !== id));
    notify('Entry removed.');
  }

  async function handleExplainHeadlines(
    headlines: HeadlineItem[],
  ): Promise<HeadlineExplanationResponse> {
    const res = await fetch('/api/gemini/explain-headlines', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ headlines }),
    });
    if (!res.ok) {
      const errBody = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(errBody.error ?? `Request failed (${res.status})`);
    }
    return (await res.json()) as HeadlineExplanationResponse;
  }

  const activeEvaluation = market === 'EURUSD' ? eurEvaluation : goldEvaluation;
  const activeSnapshot = market === 'EURUSD' ? marketData?.snapshot : goldData?.snapshot;

  const quickChecks = useMemo(() => {
    if (!activeEvaluation) return [];
    const byId = new Map(activeEvaluation.checklist.map((i) => [i.id, i]));
    return [
      { id: 'data', label: 'Data Live', status: byId.get('data')?.status ?? 'WAITING' },
      { id: 'broker', label: 'Broker Set', status: byId.get('broker')?.status ?? 'WAITING' },
      { id: 'news', label: market === 'XAUUSD' ? 'USD News' : 'News Clear', status: byId.get('news')?.status ?? 'WAITING' },
      { id: 'limits', label: 'Both Limits', status: byId.get('limits')?.status ?? 'WAITING' },
    ];
  }, [activeEvaluation, market]);

  const rateLimit =
    connectionReport?.rateLimit ??
    marketData?.snapshot.rateLimit ??
    goldData?.snapshot.rateLimit ??
    null;
  const scheduler = marketData?.snapshot.scheduler ?? goldData?.snapshot.scheduler ?? null;

  return (
    <div className="min-h-dvh bg-[#0b1117] text-slate-100 pb-20 md:pb-8">
      <header className="sticky top-0 z-30 border-b border-slate-800/80 bg-[#0b1117]/95 backdrop-blur-md">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-3">
          <span className="text-lg font-bold tracking-tight text-white whitespace-nowrap shrink-0">
            ATLAS
          </span>

          <nav className="hidden md:flex items-center gap-1 p-1 rounded-xl bg-[#111822] border border-slate-800">
            {TABS.map(({ key, label }) => (
              <button
                key={key}
                type="button"
                onClick={() => setTab(key)}
                className={`min-h-[34px] px-4 rounded-lg text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  tab === key
                    ? 'bg-slate-800 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {label}
              </button>
            ))}
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            <PWAInstallButton />

            <button
              type="button"
              onClick={() => void handleTestConnections()}
              disabled={testingConnections}
              className="inline-flex items-center gap-1.5 min-h-[40px] px-3 rounded-lg border border-slate-800 bg-[#111822] text-xs font-medium text-slate-200 hover:border-sky-500/60 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <PlugZap className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{testingConnections ? 'Testing…' : 'Test connections'}</span>
            </button>

            <button
              type="button"
              onClick={() => void loadMarkets(true)}
              disabled={loadingMarket}
              aria-label="Refresh data"
              className="inline-flex items-center gap-1.5 min-h-[40px] px-3 rounded-lg border border-slate-800 bg-[#111822] text-xs font-medium text-slate-200 hover:border-slate-600 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingMarket ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">Refresh</span>
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-4 sm:px-6 py-5 space-y-5">
        {/* Market Switcher (EUR/USD unchanged vs separate XAU/USD gold) */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-[#111822] border border-slate-800">
            <button
              type="button"
              onClick={() => setMarket('EURUSD')}
              className={`min-h-[40px] px-4 rounded-lg text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                market === 'EURUSD'
                  ? 'bg-sky-500 text-slate-950'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              EUR/USD
            </button>
            <button
              type="button"
              onClick={() => setMarket('XAUUSD')}
              className={`min-h-[40px] px-4 rounded-lg text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                market === 'XAUUSD'
                  ? 'bg-amber-400 text-slate-950'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              {goldConfig.paperTestOnly ? 'XAU/USD · Paper' : 'XAU/USD'}
            </button>
          </div>

          <div className="text-xs font-mono tabular-nums text-slate-400">
            Combined today: {combinedRiskUsage.tradesToday}/{riskConfig.maxTradesPerDay} trades · Daily loss {combinedRiskUsage.dailyLossPct.toFixed(1)}%/{riskConfig.maxDailyLossPct}%
          </div>
        </div>

        {/* Live Halifax Clock + Scheduled Status + Twelve Data Rate Limit */}
        <div className="rounded-xl border border-slate-800/80 bg-[#111822] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <LiveClock />
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-400">
              <span
                className={
                  activeEvaluation?.dataStatus === 'OK'
                    ? 'text-emerald-400 font-medium'
                    : activeEvaluation?.dataStatus === 'STALE'
                      ? 'text-amber-300 font-medium'
                      : 'text-rose-400 font-medium'
                }
              >
                {activeEvaluation?.dataStatus === 'OK'
                  ? `LIVE · ${market === 'XAUUSD' ? 'XAU/USD' : 'EUR/USD'}`
                  : activeEvaluation?.dataStatus === 'STALE'
                    ? 'Delayed'
                    : 'DATA UNAVAILABLE'}
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">
                Last 5M {formatHalifaxDateTime(activeEvaluation?.lastDataTime ?? null)}
              </span>
              {scheduler?.nextRunIso && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">
                    Next check {formatHalifaxTime(scheduler.nextRunIso)}
                  </span>
                </>
              )}
            </div>
          </div>

          {rateLimit && (
            <div className="font-mono text-[11px] tabular-nums text-slate-400 text-right">
              <div>
                Twelve Data (all): {rateLimit.minuteUsed}/{rateLimit.minuteLimit}/min · {rateLimit.dayUsed}/{rateLimit.dayLimit}/day
              </div>
              <div className="text-amber-200/80">Indicative, check your broker</div>
            </div>
          )}
        </div>

        {/* Test Connections Diagnostics Panel */}
        {(connectionReport || connectionError) && (
          <section className="rounded-2xl border border-slate-700 bg-[#111822] p-4 sm:p-5 space-y-3">
            <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-800">
              <h2 className="text-sm font-semibold text-slate-100">
                Connection Test Results
              </h2>
              <button
                type="button"
                onClick={() => {
                  setConnectionReport(null);
                  setConnectionError(null);
                }}
                className="text-xs text-slate-400 hover:text-slate-200 cursor-pointer"
              >
                Dismiss
              </button>
            </div>

            {connectionError ? (
              <p className="text-xs text-rose-400">{connectionError}</p>
            ) : (
              connectionReport && (
                <div className="divide-y divide-slate-800/80">
                  {connectionReport.results.map((r) => (
                    <div
                      key={r.source}
                      className="py-2.5 flex items-start justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-slate-100">
                          {r.label}
                          {r.httpStatus !== null ? ` · HTTP ${r.httpStatus}` : ''}
                          {r.latencyMs !== null ? ` · ${r.latencyMs}ms` : ''}
                        </div>
                        <div className="text-xs text-slate-400 mt-0.5 break-words">
                          {r.message}
                        </div>
                      </div>
                      <span
                        className={`text-xs font-bold whitespace-nowrap shrink-0 ${
                          r.ok ? 'text-emerald-400' : 'text-rose-400'
                        }`}
                      >
                        {r.ok ? 'PASS' : 'FAIL'}
                      </span>
                    </div>
                  ))}
                </div>
              )
            )}
          </section>
        )}

        {toast && (
          <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-xs font-medium text-emerald-300">
            {toast}
          </div>
        )}

        {marketError && (
          <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3.5 text-xs text-rose-300">
            {marketError}
          </div>
        )}

        {!activeEvaluation || !activeSnapshot ? (
          <div className="rounded-2xl border border-slate-800 bg-[#111822] p-12 text-center text-sm text-slate-400">
            Loading live server snapshot…
          </div>
        ) : tab === 'today' ? (
          <div className="space-y-5">
            <DecisionCard
              evaluation={activeEvaluation}
              spotPrice={activeSnapshot.currentSpotPrice}
              liveRisk={market === 'EURUSD' ? eurLiveRisk : goldLiveRisk}
              onSaveToJournal={market === 'EURUSD' ? handleLogEurDecision : handleLogGoldDecision}
              onOpenBrokerSettings={() => setTab('calculator')}
            />

            <section className="rounded-2xl border border-slate-800 bg-[#111822] p-4 sm:p-5 space-y-3">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                {quickChecks.map((chk) => (
                  <div
                    key={chk.id}
                    className="rounded-xl bg-[#0b1117] border border-slate-800/80 px-3.5 py-2.5 flex items-center justify-between gap-2"
                  >
                    <span className="text-xs font-medium text-slate-300 truncate">
                      {chk.label}
                    </span>
                    <span
                      className={`text-xs font-semibold shrink-0 ${
                        chk.status === 'PASSED'
                          ? 'text-emerald-400'
                          : chk.status === 'FAILED'
                            ? 'text-rose-400'
                            : 'text-amber-300'
                      }`}
                    >
                      {chk.status === 'PASSED'
                        ? 'Yes'
                        : chk.status === 'FAILED'
                          ? 'No'
                          : 'Wait'}
                    </span>
                  </div>
                ))}
              </div>

              <button
                type="button"
                onClick={() => setShowAllRules((v) => !v)}
                className="w-full min-h-[40px] flex items-center justify-between text-xs font-medium text-slate-400 hover:text-slate-200 transition-colors pt-1 cursor-pointer"
              >
                <span>
                  {showAllRules
                    ? 'Hide full rule details'
                    : `See all ${activeEvaluation.checklist.length} rules`}
                </span>
                {showAllRules ? (
                  <ChevronUp className="w-4 h-4" />
                ) : (
                  <ChevronDown className="w-4 h-4" />
                )}
              </button>

              {showAllRules && (
                <div className="divide-y divide-slate-800/70 pt-1 border-t border-slate-800">
                  {activeEvaluation.checklist.map((item) => (
                    <div
                      key={item.id}
                      className="py-2.5 flex items-start justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-medium text-slate-200">
                          {item.label}
                        </div>
                        <div className="text-xs text-slate-400 mt-0.5 leading-relaxed">
                          {item.detail}
                        </div>
                      </div>
                      <span
                        className={`text-xs font-semibold whitespace-nowrap shrink-0 ${
                          item.status === 'PASSED'
                            ? 'text-emerald-400'
                            : item.status === 'FAILED'
                              ? 'text-rose-400'
                              : 'text-amber-300'
                        }`}
                      >
                        {item.status === 'PASSED'
                          ? 'Passed'
                          : item.status === 'FAILED'
                            ? 'Failed'
                            : 'Waiting'}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <CandlestickChart
              candles={activeSnapshot.candles['5M']}
              evaluation={activeEvaluation}
              spotPrice={activeSnapshot.currentSpotPrice}
            />
          </div>
        ) : tab === 'news' ? (
          <NewsAndHeadlines
            events={activeSnapshot.events}
            headlines={activeSnapshot.headlines}
            calendarHealthy={activeSnapshot.calendarHealthy}
            calendarError={activeSnapshot.calendarError}
            calendarSource={activeSnapshot.calendarSource}
            calendarNote={activeSnapshot.calendarNote}
            headlinesHealthy={activeSnapshot.headlinesHealthy}
            headlinesError={activeSnapshot.headlinesError}
            newsBlocked={activeEvaluation.newsBlocked}
            nearestHighImpactEvent={activeEvaluation.nearestHighImpactEvent}
            onExplainHeadlines={handleExplainHeadlines}
            calendarTitle={
              market === 'XAUUSD'
                ? 'High-Impact USD Calendar (Halifax)'
                : 'High-Impact EUR/USD Calendar (Halifax)'
            }
            headlinesTitle={
              market === 'XAUUSD'
                ? 'Gold Headlines (Halifax)'
                : 'Forex Headlines (Halifax)'
            }
            clearSummaryText={
              market === 'XAUUSD'
                ? 'No high-impact USD events within 30 minutes. All times are Halifax time.'
                : 'No high-impact EUR or USD events within 30 minutes. All times are Halifax time.'
            }
            emptyEventsText={
              market === 'XAUUSD'
                ? 'No high-impact USD events in the next 7 days.'
                : 'No high-impact EUR or USD events in the next 7 days.'
            }
            emptyHeadlinesText={
              market === 'XAUUSD'
                ? 'No gold-related headlines in the latest Finnhub feed.'
                : 'No recent forex headlines.'
            }
          />
        ) : tab === 'calculator' ? (
          market === 'EURUSD' ? (
            <RiskCalculator
              config={riskConfig}
              usdcadRate={usdcadRate}
              stopDistanceInput={stopDistanceInput}
              calculation={eurLiveRisk}
              usage={combinedRiskUsage}
              onConfigChange={setRiskConfig}
              onStopDistanceChange={setStopDistanceInput}
              onSaveSettings={handleSaveEurSettings}
              onClearBrokerSettings={handleClearEurBroker}
            />
          ) : (
            <GoldRiskCalculator
              config={goldConfig}
              usdcadRate={usdcadRate}
              atr5M={goldEvaluation?.atr5M ?? null}
              stopDistanceUsdInput={goldStopUsdInput}
              calculation={goldLiveRisk}
              usage={combinedRiskUsage}
              onConfigChange={setGoldConfig}
              onStopDistanceChange={setGoldStopUsdInput}
              onSaveSettings={handleSaveGoldSettings}
              onClearBrokerSettings={handleClearGoldBroker}
            />
          )
        ) : market === 'EURUSD' ? (
          <SignalJournal
            entries={journalEntries}
            title="EUR/USD Journal"
            priceDigits={5}
            onUpdateEntry={(id, patch) => updateEntryIn(setJournalEntries, id, patch)}
            onDeleteEntry={(id) => deleteEntryIn(setJournalEntries, id)}
          />
        ) : (
          <SignalJournal
            entries={goldJournalEntries}
            title="XAU/USD Gold Journal"
            priceDigits={2}
            onUpdateEntry={(id, patch) => updateEntryIn(setGoldJournalEntries, id, patch)}
            onDeleteEntry={(id) => deleteEntryIn(setGoldJournalEntries, id)}
          />
        )}
      </main>

      {/* Mobile Bottom Thumb Tab Bar */}
      <nav
        aria-label="Primary navigation"
        className="md:hidden fixed bottom-0 left-0 right-0 z-40 h-16 border-t border-slate-800 bg-[#0b1117]/95 backdrop-blur-md grid grid-cols-4 items-center px-2"
      >
        {TABS.map(({ key, label, icon: Icon }) => {
          const active = tab === key;
          return (
            <button
              key={key}
              type="button"
              onClick={() => setTab(key)}
              className={`min-h-[48px] flex flex-col items-center justify-center gap-0.5 rounded-xl transition-colors cursor-pointer ${
                active ? 'text-sky-400' : 'text-slate-400'
              }`}
            >
              <Icon className="w-5 h-5" />
              <span className="text-[11px] font-medium leading-tight">{label}</span>
            </button>
          );
        })}
      </nav>

      <OfflineIndicator />
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AtlasDashboard />
    </ErrorBoundary>
  );
}
