import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BookOpen,
  Calculator,
  CheckCircle2,
  Globe,
  Newspaper,
  PlugZap,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import {
  areBrokerInputsComplete,
  calculateCadRisk,
  DEFAULT_RISK_CONFIG,
} from '../shared/engine.ts';
import {
  areGoldBrokerInputsComplete,
  calculateGoldRisk,
  DEFAULT_GOLD_CONFIG,
} from '../shared/goldEngine.ts';
import {
  type AnalyzeInterval,
  getTradingViewFeedOptions,
} from '../shared/marketCatalog.ts';
import {
  formatHalifaxDateTime,
  getNyFxTradingDayKey,
} from '../shared/time.ts';
import type {
  AppNotification,
  ConnectionsTestResponse,
  DecisionState,
  FeedsSnapshotPayload,
  GoldConfig,
  HeadlineExplanationResponse,
  HeadlineItem,
  JournalEntry,
  MarketId,
  ProBoardPayload,
  ProSignalRecord,
  RiskConfig,
  RiskUsageState,
  SignalsBoardPayload,
} from '../shared/types.ts';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { GoldRiskCalculator } from './components/GoldRiskCalculator.tsx';
import { LiveClock } from './components/LiveClock.tsx';
import { MarketsExplorer } from './components/MarketsExplorer.tsx';
import { NewsAndHeadlines } from './components/NewsAndHeadlines.tsx';
import { NotificationCenter } from './components/NotificationCenter.tsx';
import { OfflineIndicator } from './components/OfflineIndicator.tsx';
import { ProSignalPanel } from './components/ProSignalPanel.tsx';
import { PWAInstallButton } from './components/PWAInstallButton.tsx';
import { RiskCalculator } from './components/RiskCalculator.tsx';
import { SignalJournal } from './components/SignalJournal.tsx';
import { TradingViewTechnicalAnalysis } from './components/TradingViewTechnicalAnalysis.tsx';
import { TradingViewTickerTape } from './components/TradingViewTickerTape.tsx';
import { TradingViewWidget } from './components/TradingViewWidget.tsx';
import {
  getDoorbellKindForAlert,
  loadSoundEnabled,
  playDoorbellChime,
  saveSoundEnabled,
  unlockDoorbellAudio,
} from './utils/doorbellSound.ts';

type TabKey = 'today' | 'pro' | 'markets' | 'news' | 'calculator' | 'journal';

const JOURNAL_STORAGE_KEY = 'atlas.signal.journal.v1';
const GOLD_JOURNAL_STORAGE_KEY = 'atlas.gold.journal.v1';
const RISK_STORAGE_KEY = 'atlas.signal.riskConfig.v2';
const GOLD_CONFIG_STORAGE_KEY = 'atlas.gold.config.v1';
const USDCAD_STORAGE_KEY = 'atlas.usdcad.manual.v1';
const NOTIFICATIONS_STORAGE_KEY = 'atlas.notifications.v1';
const NOTIFICATIONS_CLEARED_KEY = 'atlas.notifications.clearedAt.v1';
const TV_FEEDS_STORAGE_KEY = 'atlas.tv.feeds.v1';

const TODAY_INTERVALS: Array<{ key: AnalyzeInterval; label: string }> = [
  { key: '5min', label: '5M' },
  { key: '15min', label: '15M' },
  { key: '1h', label: '1H' },
  { key: '1day', label: '1D' },
];

function loadStoredNotifications(): AppNotification[] {
  try {
    const raw = localStorage.getItem(NOTIFICATIONS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is AppNotification =>
          Boolean(item) &&
          typeof item === 'object' &&
          typeof (item as AppNotification).id === 'string' &&
          typeof (item as AppNotification).symbol === 'string',
      )
      .slice(0, 50);
  } catch {
    return [];
  }
}

function getBrowserNotificationPermission(): NotificationPermission | 'unsupported' {
  if (typeof window === 'undefined' || typeof Notification === 'undefined') {
    return 'unsupported';
  }
  return Notification.permission;
}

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

function loadStoredUsdcad(): number | null {
  try {
    const raw = localStorage.getItem(USDCAD_STORAGE_KEY);
    if (!raw) return null;
    const n = Number(raw);
    return Number.isFinite(n) && n >= 0.5 && n <= 3 ? n : null;
  } catch {
    return null;
  }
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
  { key: 'pro', label: 'PRO', icon: ShieldCheck },
  { key: 'markets', label: 'Markets', icon: Globe },
  { key: 'news', label: 'News', icon: Newspaper },
  { key: 'calculator', label: 'Size', icon: Calculator },
  { key: 'journal', label: 'Journal', icon: BookOpen },
];

function AtlasDashboard() {
  const [market, setMarket] = useState<MarketId>('EURUSD');
  const [tab, setTab] = useState<TabKey>('today');
  const [todayInterval, setTodayInterval] = useState<AnalyzeInterval>('15min');
  const [feedOverrides, setFeedOverrides] = useState<Record<string, string>>(() => {
    try {
      const raw = localStorage.getItem(TV_FEEDS_STORAGE_KEY);
      if (!raw) return {};
      const parsed = JSON.parse(raw) as unknown;
      return parsed && typeof parsed === 'object' ? (parsed as Record<string, string>) : {};
    } catch {
      return {};
    }
  });
  const [journalNote, setJournalNote] = useState('');

  const [feeds, setFeeds] = useState<FeedsSnapshotPayload | null>(null);
  const [signalsBoard, setSignalsBoard] = useState<SignalsBoardPayload | null>(null);
  const [proState, setProState] = useState<ProBoardPayload | null>(null);
  const [loadingPro, setLoadingPro] = useState(false);
  const [loadingFeeds, setLoadingFeeds] = useState(false);
  const [feedsError, setFeedsError] = useState<string | null>(null);

  const [testingConnections, setTestingConnections] = useState(false);
  const [connectionReport, setConnectionReport] = useState<ConnectionsTestResponse | null>(null);
  const [connectionError, setConnectionError] = useState<string | null>(null);

  const [riskConfig, setRiskConfig] = useState<RiskConfig>(() => loadStoredRiskConfig());
  const [stopDistanceInput, setStopDistanceInput] = useState<number>(12.0);
  const [goldConfig, setGoldConfig] = useState<GoldConfig>(() => loadStoredGoldConfig());
  const [goldStopUsdInput, setGoldStopUsdInput] = useState<number>(8.0);
  const [usdcadRate, setUsdcadRate] = useState<number | null>(() => loadStoredUsdcad());

  const [journalEntries, setJournalEntries] = useState<JournalEntry[]>(() =>
    loadStoredJournal(JOURNAL_STORAGE_KEY),
  );
  const [goldJournalEntries, setGoldJournalEntries] = useState<JournalEntry[]>(() =>
    loadStoredJournal(GOLD_JOURNAL_STORAGE_KEY),
  );
  const [notifications, setNotifications] = useState<AppNotification[]>(() =>
    loadStoredNotifications(),
  );
  const [browserPermission, setBrowserPermission] = useState<NotificationPermission | 'unsupported'>(
    () => getBrowserNotificationPermission(),
  );
  const [soundEnabled, setSoundEnabled] = useState<boolean>(() => loadSoundEnabled());
  const soundEnabledRef = useRef(soundEnabled);
  useEffect(() => {
    soundEnabledRef.current = soundEnabled;
    saveSoundEnabled(soundEnabled);
  }, [soundEnabled]);

  // Unlock Web Audio on first user click/tap so incoming trade & news doorbells ring cleanly
  useEffect(() => {
    const unlock = () => {
      unlockDoorbellAudio();
    };
    window.addEventListener('pointerdown', unlock, { once: true, passive: true });
    window.addEventListener('keydown', unlock, { once: true });
    return () => {
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
    };
  }, []);

  const [liveAlertToast, setLiveAlertToast] = useState<AppNotification | null>(null);
  const [jumpSymbol, setJumpSymbol] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(JOURNAL_STORAGE_KEY, JSON.stringify(journalEntries));
    } catch {
      // ignore
    }
  }, [journalEntries]);

  useEffect(() => {
    try {
      localStorage.setItem(GOLD_JOURNAL_STORAGE_KEY, JSON.stringify(goldJournalEntries));
    } catch {
      // ignore
    }
  }, [goldJournalEntries]);

  useEffect(() => {
    try {
      localStorage.setItem(NOTIFICATIONS_STORAGE_KEY, JSON.stringify(notifications));
    } catch {
      // ignore
    }
  }, [notifications]);

  useEffect(() => {
    try {
      if (usdcadRate === null) {
        localStorage.removeItem(USDCAD_STORAGE_KEY);
      } else {
        localStorage.setItem(USDCAD_STORAGE_KEY, String(usdcadRate));
      }
    } catch {
      // ignore
    }
  }, [usdcadRate]);

  function notify(msg: string) {
    setToast(msg);
    setTimeout(() => setToast(null), 2400);
  }

  const mergeIncomingAlert = useCallback((alert: AppNotification, showBanner: boolean) => {
    setNotifications((prev) => {
      if (prev.some((n) => n.id === alert.id)) return prev;
      return [{ ...alert, read: false }, ...prev].slice(0, 50);
    });
    if (showBanner) {
      if (soundEnabledRef.current) {
        const bellKind = getDoorbellKindForAlert(alert.type);
        if (bellKind) {
          playDoorbellChime(bellKind);
        }
      }
      setLiveAlertToast(alert);
      window.setTimeout(() => {
        setLiveAlertToast((cur) => (cur?.id === alert.id ? null : cur));
      }, 6500);
      if (
        typeof window !== 'undefined' &&
        typeof Notification !== 'undefined' &&
        Notification.permission === 'granted'
      ) {
        try {
          new Notification(alert.title, {
            body: alert.message,
            icon: '/pwa-192x192.png',
            tag: `${alert.symbol}-${alert.type}`,
          });
        } catch {
          // ignore
        }
      }
    }
  }, []);

  const loadFeeds = useCallback(async (forceRefresh = false) => {
    setLoadingFeeds(true);
    setFeedsError(null);
    try {
      const res = await fetch(`/api/feeds/snapshot${forceRefresh ? '?refresh=1' : ''}`);
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error ?? `Feeds fetch failed (${res.status})`);
      }
      const data = (await res.json()) as FeedsSnapshotPayload;
      setFeeds(data);
      if (typeof data.usdcadRate === 'number' && data.usdcadRate > 0.5) {
        setUsdcadRate((prev) => (prev === null ? data.usdcadRate! : prev));
      }
    } catch (err) {
      setFeedsError(err instanceof Error ? err.message : 'Unable to fetch news and calendar feeds.');
    } finally {
      setLoadingFeeds(false);
    }
  }, []);

  const loadSignals = useCallback(async () => {
    try {
      const res = await fetch('/api/signals/all');
      if (!res.ok) return;
      const data = (await res.json()) as SignalsBoardPayload;
      setSignalsBoard(data);
      if (typeof data.usdcadRate === 'number' && data.usdcadRate > 0.5) {
        setUsdcadRate((prev) => (prev === null ? data.usdcadRate! : prev));
      }
    } catch {
      // ignore
    }
  }, []);

  const handleRefreshSignals = useCallback(async () => {
    try {
      const res = await fetch('/api/signals/refresh', { method: 'POST' });
      if (!res.ok) return;
      const data = (await res.json()) as SignalsBoardPayload;
      setSignalsBoard(data);
    } catch {
      // ignore
    }
  }, []);

  const loadProState = useCallback(async () => {
    setLoadingPro(true);
    try {
      const res = await fetch('/api/pro/state');
      if (!res.ok) return;
      const data = (await res.json()) as ProBoardPayload;
      setProState(data);
    } catch {
      // ignore
    } finally {
      setLoadingPro(false);
    }
  }, []);

  const handleEvaluateProSymbol = useCallback(async (symbol: string): Promise<ProSignalRecord | null> => {
    const res = await fetch('/api/pro/evaluate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ symbol }),
    });
    const body = (await res.json().catch(() => ({}))) as {
      record?: ProSignalRecord;
      state?: ProBoardPayload;
      error?: string;
    };
    if (!res.ok) {
      throw new Error(body.error ?? `Evaluation failed (${res.status})`);
    }
    if (body.state) setProState(body.state);
    return body.record ?? null;
  }, []);

  const loadServerNotifications = useCallback(async () => {
    try {
      const res = await fetch('/api/notifications');
      if (!res.ok) return;
      const body = (await res.json()) as { notifications?: AppNotification[] };
      if (!Array.isArray(body.notifications) || body.notifications.length === 0) return;
      let clearedAfterMs = 0;
      try {
        const raw = localStorage.getItem(NOTIFICATIONS_CLEARED_KEY);
        if (raw) {
          const parsed = Date.parse(raw);
          if (!Number.isNaN(parsed)) clearedAfterMs = parsed;
        }
      } catch {
        // ignore
      }
      setNotifications((prev) => {
        const known = new Map(prev.map((n) => [n.id, n]));
        for (const incoming of body.notifications!) {
          const createdMs = Date.parse(incoming.createdAtIso);
          if (clearedAfterMs > 0 && !Number.isNaN(createdMs) && createdMs <= clearedAfterMs) {
            continue;
          }
          if (!known.has(incoming.id)) known.set(incoming.id, incoming);
        }
        return Array.from(known.values())
          .sort((a, b) => new Date(b.createdAtIso).getTime() - new Date(a.createdAtIso).getTime())
          .slice(0, 50);
      });
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    void loadFeeds(false);
    void loadSignals();
    void loadProState();
    void loadServerNotifications();
  }, [loadFeeds, loadSignals, loadProState, loadServerNotifications]);

  useEffect(() => {
    const es = new EventSource('/api/feeds/stream');
    es.onopen = () => {
      void loadServerNotifications();
    };
    es.addEventListener('schedule_update', () => {
      void loadFeeds(false);
    });
    es.addEventListener('signals_update', () => {
      void loadSignals();
    });
    es.addEventListener('pro_update', () => {
      void loadProState();
    });
    es.addEventListener('notification', (ev: MessageEvent) => {
      try {
        const parsed = JSON.parse(ev.data) as AppNotification;
        if (parsed && parsed.id && parsed.symbol) {
          mergeIncomingAlert(parsed, true);
        }
      } catch {
        // ignore
      }
    });
    es.onerror = () => {
      // Browser auto-reconnects; 30s fallbackPoll keeps data and alerts synced
    };

    const fallbackPoll = window.setInterval(() => {
      void loadFeeds(false);
      void loadSignals();
      void loadProState();
      void loadServerNotifications();
    }, 30_000);
    return () => {
      es.close();
      window.clearInterval(fallbackPoll);
    };
  }, [loadFeeds, loadSignals, loadProState, loadServerNotifications, mergeIncomingAlert]);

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

  async function handleRequestBrowserPermission() {
    if (typeof window === 'undefined' || typeof Notification === 'undefined') {
      setBrowserPermission('unsupported');
      return;
    }
    try {
      const result = await Notification.requestPermission();
      setBrowserPermission(result);
      if (result === 'granted') {
        notify('Browser alerts enabled while ATLAS is open.');
      }
    } catch {
      // ignore
    }
  }

  function handlePinAlert(symbol: string, type: 'BUY' | 'SELL' | 'HOLD' | 'NO TRADE', note: string) {
    const alert: AppNotification = {
      id: `pin-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      symbol,
      type,
      title: `${symbol}: ${type}`,
      message: note,
      createdAtIso: new Date().toISOString(),
      read: false,
    };
    mergeIncomingAlert(alert, false);
    notify(`Pinned ${symbol} ${type} to Alerts.`);
  }

  function handleMarkAllRead() {
    setNotifications((prev) => prev.map((n) => (n.read ? n : { ...n, read: true })));
  }

  function handleClearNotifications() {
    setNotifications([]);
    try {
      localStorage.setItem(NOTIFICATIONS_CLEARED_KEY, new Date().toISOString());
    } catch {
      // ignore
    }
  }

  function handleSelectNotification(alert: AppNotification) {
    setNotifications((prev) => prev.map((n) => (n.id === alert.id ? { ...n, read: true } : n)));
    setLiveAlertToast(null);
    const upperSym = alert.symbol.trim().toUpperCase();
    if (
      alert.type === 'WIN' ||
      alert.type === 'LOSS' ||
      alert.type === 'DRAW' ||
      alert.type === 'WAIT' ||
      alert.type === 'NO TRADE TODAY' ||
      alert.title.startsWith('PRO ')
    ) {
      setTab('pro');
      return;
    }
    if (alert.type === 'NEWS' || upperSym === 'MARKET' || upperSym === 'USD PAIRS') {
      if (upperSym === 'XAU/USD') setMarket('XAUUSD');
      else if (upperSym === 'EUR/USD') setMarket('EURUSD');
      setTab('news');
      return;
    }
    setTab('markets');
    setJumpSymbol(alert.symbol);
  }

  const combinedRiskUsage = useMemo(() => {
    const nowMs = feeds?.nowIso ? new Date(feeds.nowIso).getTime() : Date.now();
    return computeCombinedRiskUsage(
      journalEntries,
      goldJournalEntries,
      riskConfig.riskPct,
      goldConfig.riskPct,
      nowMs,
    );
  }, [journalEntries, goldJournalEntries, riskConfig.riskPct, goldConfig.riskPct, feeds?.nowIso]);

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
    notify('EUR/USD broker inputs cleared.');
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
    notify('XAU/USD broker specs cleared.');
  }

  function handleQuickLogDecision(decision: DecisionState) {
    const isGold = market === 'XAUUSD';
    const noteText =
      journalNote.trim() ||
      `TradingView ${isGold ? 'XAU/USD' : 'EUR/USD'} (${todayInterval}) ${decision} readout`;
    const entry: JournalEntry = {
      id: `${isGold ? 'xau' : 'eur'}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      market,
      recordedAtIso: new Date().toISOString(),
      decision,
      entryType: decision === 'WAIT' ? 'REJECTION' : 'SIGNAL',
      dataSource: 'TRADINGVIEW',
      ruleVersion: 'TV-WIDGET',
      paperTestOnly: isGold ? goldConfig.paperTestOnly : undefined,
      reason: noteText.slice(0, 500),
      plannedEntry: null,
      plannedStop: null,
      plannedTarget: null,
      plannedRR: null,
      actualEntry: null,
      actualExit: null,
      resultR: null,
      outcome: decision === 'WAIT' ? 'REJECTED' : 'OPEN',
      notes: '',
    };
    if (isGold) {
      setGoldJournalEntries((prev) => [entry, ...prev].slice(0, 250));
    } else {
      setJournalEntries((prev) => [entry, ...prev].slice(0, 250));
    }
    setJournalNote('');
    notify(`Logged ${isGold ? 'XAU/USD' : 'EUR/USD'} ${decision} to Journal.`);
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

  const activeDisplaySymbol = market === 'XAUUSD' ? 'XAU/USD' : 'EUR/USD';
  const activeFeedOptions = useMemo(
    () => getTradingViewFeedOptions(activeDisplaySymbol),
    [activeDisplaySymbol],
  );
  const activeTvSymbol =
    feedOverrides[activeDisplaySymbol] &&
    activeFeedOptions.includes(feedOverrides[activeDisplaySymbol])
      ? feedOverrides[activeDisplaySymbol]
      : activeFeedOptions[0];

  function selectActiveFeed(feedSymbol: string) {
    setFeedOverrides((prev) => {
      const next = { ...prev, [activeDisplaySymbol]: feedSymbol };
      try {
        localStorage.setItem(TV_FEEDS_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  }
  const activeNewsBlocked = market === 'XAUUSD' ? feeds?.goldNewsBlocked : feeds?.eurUsdNewsBlocked;
  const activeNearestEvent =
    market === 'XAUUSD' ? feeds?.goldNearestEvent ?? null : feeds?.eurUsdNearestEvent ?? null;
  const activeLiveSignal = useMemo(
    () =>
      signalsBoard?.signals.find(
        (s) => s.symbol.toUpperCase() === activeDisplaySymbol.toUpperCase(),
      ) ?? null,
    [signalsBoard, activeDisplaySymbol],
  );
  const activeRisk = market === 'XAUUSD' ? goldLiveRisk : eurLiveRisk;
  const unreadAlerts = useMemo(
    () => notifications.reduce((acc, n) => acc + (n.read ? 0 : 1), 0),
    [notifications],
  );

  return (
    <div className="min-h-dvh bg-[#0b1117] text-slate-100 pb-20 md:pb-8">
      <header className="sticky top-0 z-30 border-b border-slate-800/80 bg-[#0b1117]/95 backdrop-blur-md">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-2 sm:gap-3">
          <span className="text-lg font-bold tracking-tight text-white whitespace-nowrap shrink-0">
            ATLAS <span className="text-sky-400">PRO</span>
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

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <NotificationCenter
              notifications={notifications}
              unreadCount={unreadAlerts}
              browserPermission={browserPermission}
              soundEnabled={soundEnabled}
              onToggleSound={() => {
                unlockDoorbellAudio();
                setSoundEnabled((prev) => {
                  const next = !prev;
                  if (next) playDoorbellChime('trade');
                  return next;
                });
              }}
              onTestSound={() => {
                unlockDoorbellAudio();
                playDoorbellChime('trade');
                notify('Ding-dong! Doorbell chime tested.');
              }}
              onRequestBrowserPermission={handleRequestBrowserPermission}
              onMarkAllRead={handleMarkAllRead}
              onClearAll={handleClearNotifications}
              onSelectNotification={handleSelectNotification}
            />

            <PWAInstallButton />

            <button
              type="button"
              onClick={() => void handleTestConnections()}
              disabled={testingConnections}
              className="inline-flex items-center gap-1.5 min-h-[40px] px-2.5 sm:px-3 rounded-lg border border-slate-800 bg-[#111822] text-xs font-medium text-slate-200 hover:border-sky-500/60 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <PlugZap className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{testingConnections ? 'Testing…' : 'Test connections'}</span>
            </button>

            <button
              type="button"
              onClick={() => void loadFeeds(true)}
              disabled={loadingFeeds}
              aria-label="Refresh news and calendar"
              className="inline-flex items-center gap-1.5 min-h-[40px] px-2.5 sm:px-3 rounded-lg border border-slate-800 bg-[#111822] text-xs font-medium text-slate-200 hover:border-slate-600 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingFeeds ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">Refresh</span>
            </button>
          </div>
        </div>
      </header>

      <TradingViewTickerTape />

      <main className="max-w-5xl mx-auto px-4 sm:px-6 py-5 space-y-5">
        {/* Market Switcher (EUR/USD vs XAU/USD) */}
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

        {/* Live Halifax Clock + TradingView & Feeds Status */}
        <div className="rounded-xl border border-slate-800/80 bg-[#111822] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <LiveClock />
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-400">
              <span className="text-emerald-400 font-medium">TRADINGVIEW LIVE</span>
              <span aria-hidden="true">·</span>
              <span className={feeds?.marketWatchHealthy ? 'text-slate-300' : 'text-amber-300'}>
                MarketWatch {feeds?.marketWatchHealthy ? '60s' : 'Pending'}
              </span>
              <span aria-hidden="true">·</span>
              <span className={feeds?.headlinesHealthy ? 'text-slate-300' : 'text-amber-300'}>
                Finnhub {feeds?.headlinesHealthy ? '15s' : 'Pending'}
              </span>
              <span aria-hidden="true">·</span>
              <span className={feeds?.calendarHealthy ? 'text-slate-300' : 'text-amber-300'}>
                Calendar {feeds?.calendarHealthy ? '2m' : 'Pending'}
              </span>
            </div>
          </div>

          <div className="font-mono text-[11px] text-slate-400 text-right">
            <div>
              Live 15M Signals: {signalsBoard?.scannedCount ?? 0}/{signalsBoard?.totalCount ?? 41} markets
            </div>
            <div className="text-amber-200/80">Indicative, check your broker</div>
          </div>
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

        {feedsError && (
          <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3.5 text-xs text-rose-300">
            {feedsError}
          </div>
        )}

        {tab === 'today' ? (
          <div className="space-y-5">
            {/* Live High-Impact News Blackout Banner */}
            <div
              className={`rounded-2xl border px-4 py-3.5 flex flex-wrap items-center justify-between gap-3 ${
                activeNewsBlocked
                  ? 'border-rose-500/45 bg-rose-500/10'
                  : feeds?.calendarHealthy
                    ? 'border-emerald-500/35 bg-emerald-500/10'
                    : 'border-amber-500/35 bg-amber-500/10'
              }`}
            >
              <div className="flex items-start gap-2.5 min-w-0">
                {activeNewsBlocked ? (
                  <AlertTriangle className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
                ) : (
                  <CheckCircle2
                    className={`w-5 h-5 shrink-0 mt-0.5 ${
                      feeds?.calendarHealthy ? 'text-emerald-400' : 'text-amber-300'
                    }`}
                  />
                )}
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-white">
                    {activeNewsBlocked
                      ? `NO TRADE WINDOW — HIGH ${activeNearestEvent?.currency ?? 'USD'} News Within 30 Min`
                      : feeds?.calendarHealthy
                        ? `${activeDisplaySymbol} News Filter: CLEAR`
                        : 'Checking Biquote economic calendar…'}
                  </div>
                  <p className="text-xs text-slate-300 mt-0.5">
                    {activeNewsBlocked && activeNearestEvent
                      ? `${activeNearestEvent.title} · ${formatHalifaxDateTime(activeNearestEvent.time)}`
                      : market === 'XAUUSD'
                        ? 'No high-impact USD releases within 30 minutes (Halifax time).'
                        : 'No high-impact EUR or USD releases within 30 minutes (Halifax time).'}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setTab('news')}
                className="min-h-[36px] px-3 rounded-lg border border-slate-700 bg-[#0b1117] text-xs font-medium text-slate-200 hover:border-sky-500/60 cursor-pointer whitespace-nowrap"
              >
                Open News
              </button>
            </div>

            {/* Live 15M Signal & Entry Time Card */}
            {activeLiveSignal && (
              <div
                className={`rounded-2xl border p-4 sm:p-5 space-y-2 ${
                  activeLiveSignal.verdict === 'BUY'
                    ? 'border-emerald-500/45 bg-emerald-500/10'
                    : activeLiveSignal.verdict === 'SELL'
                      ? 'border-rose-500/45 bg-rose-500/10'
                      : activeLiveSignal.verdict === 'HOLD'
                        ? 'border-amber-500/45 bg-amber-500/10'
                        : 'border-slate-700 bg-[#111822]'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 flex-wrap">
                    <span className="text-lg font-extrabold tracking-tight text-white">
                      {activeDisplaySymbol}:{' '}
                      <span
                        className={
                          activeLiveSignal.verdict === 'BUY'
                            ? 'text-emerald-300'
                            : activeLiveSignal.verdict === 'SELL'
                              ? 'text-rose-300'
                              : activeLiveSignal.verdict === 'HOLD'
                                ? 'text-amber-300'
                                : 'text-slate-300'
                        }
                      >
                        {activeLiveSignal.verdict === 'PENDING'
                          ? 'SCANNING…'
                          : activeLiveSignal.verdict}
                      </span>
                    </span>
                    {activeLiveSignal.lastClose !== undefined && (
                      <span className="font-mono text-sm font-semibold text-slate-100 tabular-nums">
                        {activeLiveSignal.lastClose.toFixed(activeLiveSignal.digits)}
                      </span>
                    )}
                    {activeLiveSignal.rsi14 !== null && activeLiveSignal.rsi14 !== undefined && (
                      <span className="font-mono text-xs text-slate-300">
                        RSI {activeLiveSignal.rsi14}
                      </span>
                    )}
                  </div>
                  {activeLiveSignal.entryWindowLabel && (
                    <span className="text-xs font-semibold text-sky-200">
                      {activeLiveSignal.entryWindowLabel}
                    </span>
                  )}
                </div>
                <p className="text-xs text-slate-200 leading-relaxed">
                  {activeLiveSignal.verdictReason}
                </p>
                {activeLiveSignal.dataProxyNote && (
                  <p className="text-[11px] text-amber-200/80">
                    {activeLiveSignal.dataProxyNote}
                  </p>
                )}
              </div>
            )}

            {/* Slim ATLAS PRO 8-Gate Summary Link */}
            {(() => {
              const proActive = proState?.latestBySymbol.find(
                (r) => r.symbol.toUpperCase() === activeDisplaySymbol.toUpperCase(),
              );
              return (
                <button
                  type="button"
                  onClick={() => setTab('pro')}
                  className="w-full text-left rounded-xl border border-sky-500/35 bg-[#111822] hover:border-sky-400/60 px-4 py-3 flex flex-wrap items-center justify-between gap-2 transition-colors cursor-pointer"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <ShieldCheck className="w-4 h-4 text-sky-400 shrink-0" />
                    <span className="text-xs font-semibold text-white truncate">
                      PRO M5–H1 Check ({activeDisplaySymbol}):{' '}
                      <span className="text-sky-300">
                        {proActive
                          ? `${proActive.decision} (${proActive.scorePassed}/${proActive.scoreTotal} gates)`
                          : 'Loading…'}
                      </span>
                    </span>
                  </div>
                  <span className="text-[11px] font-mono text-slate-300 whitespace-nowrap">
                    {proState
                      ? `Early alert ${formatHalifaxDateTime(proState.cycle.nextEarlyAlertIso)} → Open PRO`
                      : 'Open PRO'}
                  </span>
                </button>
              );
            })()}

            {/* Timeframe Switcher + TradingView Signal Gauge + Quick Log */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
              <div className="lg:col-span-5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-white">
                    {activeDisplaySymbol} Signal Gauge
                  </span>
                  <div className="inline-flex rounded-lg border border-slate-800 bg-[#111822] p-0.5">
                    {TODAY_INTERVALS.map((opt) => (
                      <button
                        key={opt.key}
                        type="button"
                        onClick={() => setTodayInterval(opt.key)}
                        className={`min-h-[30px] px-2.5 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                          todayInterval === opt.key
                            ? 'bg-sky-500 text-slate-950'
                            : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                {activeFeedOptions.length > 1 && (
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                    <span className="text-slate-400">Feed:</span>
                    {activeFeedOptions.map((feed) => (
                      <button
                        key={feed}
                        type="button"
                        onClick={() => selectActiveFeed(feed)}
                        className={`min-h-[26px] px-2 rounded-md border font-mono transition-colors cursor-pointer ${
                          activeTvSymbol === feed
                            ? 'border-sky-500/60 bg-sky-500/15 text-sky-300 font-semibold'
                            : 'border-slate-800 bg-[#111822] text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        {feed}
                      </button>
                    ))}
                  </div>
                )}

                <TradingViewTechnicalAnalysis
                  tvWidgetSymbol={activeTvSymbol}
                  displaySymbol={activeDisplaySymbol}
                  interval={todayInterval}
                  height={435}
                />
              </div>

              <div className="lg:col-span-7 space-y-4">
                <div className="rounded-2xl border border-slate-800 bg-[#111822] p-4 sm:p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h2 className="text-sm font-semibold text-white">
                        Quick Risk &amp; Journal Log ({activeDisplaySymbol})
                      </h2>
                      <p className="text-xs text-slate-400 mt-0.5">
                        Read TradingView&apos;s live gauge on the left, check your broker lot size, and log your decision below.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setTab('calculator')}
                      className="min-h-[36px] px-3 rounded-lg border border-sky-500/40 bg-sky-500/15 text-xs font-semibold text-sky-300 hover:bg-sky-500/25 cursor-pointer whitespace-nowrap"
                    >
                      {activeRisk && !activeRisk.skip
                        ? `Size: ${activeRisk.lots.toFixed(2)} lots`
                        : 'Set Broker Size'}
                    </button>
                  </div>

                  <input
                    type="text"
                    value={journalNote}
                    onChange={(e) => setJournalNote(e.target.value)}
                    placeholder={`Note (e.g. TradingView ${todayInterval} Strong Buy, stop at swing low)`}
                    className="w-full min-h-[42px] px-3 rounded-xl border border-slate-800 bg-[#0b1117] text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-500"
                  />

                  <div className="grid grid-cols-3 gap-2.5">
                    <button
                      type="button"
                      onClick={() => handleQuickLogDecision('BUY')}
                      className="min-h-[44px] rounded-xl border border-emerald-500/45 bg-emerald-500/15 text-sm font-bold text-emerald-300 hover:bg-emerald-500/25 transition-colors cursor-pointer"
                    >
                      Log BUY
                    </button>
                    <button
                      type="button"
                      onClick={() => handleQuickLogDecision('SELL')}
                      className="min-h-[44px] rounded-xl border border-rose-500/45 bg-rose-500/15 text-sm font-bold text-rose-300 hover:bg-rose-500/25 transition-colors cursor-pointer"
                    >
                      Log SELL
                    </button>
                    <button
                      type="button"
                      onClick={() => handleQuickLogDecision('WAIT')}
                      className="min-h-[44px] rounded-xl border border-slate-700 bg-slate-800/80 text-sm font-bold text-slate-200 hover:bg-slate-700 transition-colors cursor-pointer"
                    >
                      Log WAIT
                    </button>
                  </div>
                </div>

                <TradingViewWidget
                  tvWidgetSymbol={activeTvSymbol}
                  displaySymbol={activeDisplaySymbol}
                  interval={todayInterval}
                />
              </div>
            </div>
          </div>
        ) : tab === 'pro' ? (
          <ProSignalPanel
            proState={proState}
            loading={loadingPro}
            onRefresh={() => void loadProState()}
            onEvaluateSymbol={handleEvaluateProSymbol}
          />
        ) : tab === 'markets' ? (
          <MarketsExplorer
            onOpenAutoMarket={(m) => {
              setMarket(m);
              setTab('today');
            }}
            onPinAlert={handlePinAlert}
            signalsBoard={signalsBoard}
            onRefreshSignals={handleRefreshSignals}
            jumpSymbol={jumpSymbol}
            onJumpHandled={() => setJumpSymbol(null)}
          />
        ) : tab === 'news' ? (
          <NewsAndHeadlines
            events={market === 'XAUUSD' ? (feeds?.goldEvents ?? []) : (feeds?.events ?? [])}
            headlines={market === 'XAUUSD' ? (feeds?.goldHeadlines ?? []) : (feeds?.headlines ?? [])}
            marketWatchHeadlines={feeds?.marketWatchHeadlines ?? []}
            calendarHealthy={Boolean(feeds?.calendarHealthy)}
            calendarError={feeds?.calendarError}
            calendarSource={feeds?.calendarSource}
            calendarNote={feeds?.calendarNote}
            headlinesHealthy={Boolean(feeds?.headlinesHealthy)}
            headlinesError={feeds?.headlinesError}
            marketWatchHealthy={Boolean(feeds?.marketWatchHealthy)}
            marketWatchError={feeds?.marketWatchError}
            newsBlocked={Boolean(activeNewsBlocked)}
            nearestHighImpactEvent={activeNearestEvent}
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
              onUsdcadRateChange={setUsdcadRate}
              onSaveSettings={handleSaveEurSettings}
              onClearBrokerSettings={handleClearEurBroker}
            />
          ) : (
            <GoldRiskCalculator
              config={goldConfig}
              usdcadRate={usdcadRate}
              atr5M={null}
              stopDistanceUsdInput={goldStopUsdInput}
              calculation={goldLiveRisk}
              usage={combinedRiskUsage}
              onConfigChange={setGoldConfig}
              onStopDistanceChange={setGoldStopUsdInput}
              onUsdcadRateChange={setUsdcadRate}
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
        className="md:hidden fixed bottom-0 left-0 right-0 z-40 h-16 border-t border-slate-800 bg-[#0b1117]/95 backdrop-blur-md grid grid-cols-6 items-center px-1"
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

      {liveAlertToast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-20 md:bottom-5 right-3 left-3 sm:left-auto sm:w-[340px] z-50 rounded-2xl border border-sky-500/50 bg-[#111822]/95 backdrop-blur-md shadow-2xl p-3.5 flex items-start justify-between gap-3"
        >
          <button
            type="button"
            onClick={() => handleSelectNotification(liveAlertToast)}
            className="text-left min-w-0 flex-1 space-y-1 cursor-pointer"
          >
            <div className="flex items-center gap-1.5">
              <span className="text-[10px] font-bold px-1.5 py-0.5 rounded border border-sky-500/45 bg-sky-500/15 text-sky-300">
                {liveAlertToast.type}
              </span>
              <span className="font-mono text-xs font-semibold text-white truncate">
                {liveAlertToast.symbol}
              </span>
            </div>
            <p className="text-xs text-slate-300 leading-snug line-clamp-2">
              {liveAlertToast.message}
            </p>
          </button>
          <button
            type="button"
            onClick={() => setLiveAlertToast(null)}
            aria-label="Dismiss alert"
            className="text-xs text-slate-400 hover:text-white shrink-0 cursor-pointer"
          >
            ✕
          </button>
        </div>
      )}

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
