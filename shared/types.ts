export type Timeframe = '5M' | '15M' | '1H' | '4H';

export interface Candle {
  time: number; // Unix timestamp in milliseconds (candle open time, UTC)
  closeTime: number; // Unix timestamp in milliseconds (candle close time, UTC)
  open: number;
  high: number;
  low: number;
  close: number;
  closed: boolean;
}

export interface SwingPoint {
  index: number;
  time: number;
  closeTime: number;
  price: number;
  type: 'high' | 'low';
}

export type BiasDirection = 'BUY' | 'SELL' | 'NEUTRAL';

export interface TimeframeBias {
  timeframe: '1H' | '4H';
  direction: BiasDirection;
  lastHighs: SwingPoint[];
  lastLows: SwingPoint[];
  reason: string;
}

export type LiquidityKind =
  | 'PDL'
  | 'PDH'
  | 'ASIAN_LOW'
  | 'ASIAN_HIGH'
  | 'SWING_15M_LOW'
  | 'SWING_15M_HIGH';

export interface LiquidityLevel {
  kind: LiquidityKind;
  label: string;
  price: number;
  side: 'sell_side' | 'buy_side';
  time: number;
}

export interface EconomicEvent {
  id: string;
  time: string; // ISO-8601 UTC timestamp
  currency: 'EUR' | 'USD' | 'CAD' | 'GBP' | 'JPY';
  impact: 'HIGH' | 'MEDIUM' | 'LOW';
  title: string;
  forecast?: string;
  previous?: string;
  actual?: string;
}

export interface HeadlineItem {
  id: string;
  time: string; // ISO-8601 UTC timestamp
  source: string;
  title: string;
  summary: string;
  url?: string;
}

export interface SymbolSpec {
  symbol: 'EURUSD';
  digits: number;
  point: number;
  pipSize: number;
  volumeMin: number | null;
  volumeStep: number | null;
  volumeMax: number;
}

/**
 * User-supplied broker settings (nullable until explicitly entered).
 * Signal engine forces WAIT until all 4 fields are entered and valid.
 */
export interface BrokerConfig {
  spreadPips: number | null;
  commissionPips: number | null;
  volumeMin: number | null;
  volumeStep: number | null;
}

export interface RiskConfig {
  accountBalanceCad: number;
  riskPct: number; // default 0.5
  assumedSpreadPips: number | null; // null until user enters broker spread
  commissionPips: number | null; // null until user enters round-turn commission in pips
  maxTradesPerDay: number; // default 2
  maxConsecutiveLosses: number; // default 2
  maxDailyLossPct: number; // default 1.0
  maxWeeklyLossPct: number; // default 3.0
  volumeMin: number | null; // null until user enters broker minimum lot
  volumeStep: number | null; // null until user enters broker lot step
}

export interface RiskUsageState {
  tradesToday: number;
  consecutiveLosses: number;
  dailyLossPct: number;
  weeklyLossPct: number;
}

export interface RiskCalculation {
  cadRisk: number;
  stopDistancePips: number;
  spreadPips: number;
  commissionPips: number;
  costPips: number;
  costPctOfStop: number;
  stopPipsWithCosts: number;
  usdcadRate: number;
  pipValuePerLotCad: number;
  rawLots: number;
  lots: number;
  volumeMin: number;
  volumeStep: number;
  skip: boolean;
  skipReason?: string;
}

export type ChecklistStatus = 'PASSED' | 'FAILED' | 'WAITING';

export interface ChecklistItem {
  id: string;
  label: string;
  status: ChecklistStatus;
  detail: string;
}

export type DecisionState = 'BUY' | 'SELL' | 'WAIT';

export interface FvgZone {
  direction: 'BUY' | 'SELL';
  startIndex: number;
  endIndex: number;
  startTime: number;
  endTime: number;
  lower: number;
  upper: number;
  midpoint: number;
  sizePips: number;
}

export interface SweepInfo {
  direction: 'BUY' | 'SELL';
  liquidity: LiquidityLevel;
  sweepIndex: number;
  sweepTime: number;
  sweepPrice: number;
  sweepDepthPips: number;
  reclaimIndex: number;
  reclaimTime: number;
  reclaimClose: number;
  candlesToReclaim: number;
}

export interface StructureShiftInfo {
  direction: 'BUY' | 'SELL';
  brokenSwingPrice: number;
  brokenSwingTime: number;
  shiftIndex: number;
  shiftTime: number;
  shiftClose: number;
  candlesAfterReclaim: number;
}

export interface ActiveSignal {
  id: string;
  direction: 'BUY' | 'SELL';
  entry: number;
  stop: number;
  target: number;
  targetLabel: string;
  stopDistancePips: number;
  rewardPips: number;
  rrRatio: number;
  candlesSinceFvg: number;
  candlesRemaining: number;
  expiresInMinutes: number;
  entryDistancePips: number;
  sweep: SweepInfo;
  structureShift: StructureShiftInfo;
  fvg: FvgZone;
  ruleVersion: string;
  evaluatedAt: string;
}

export interface RateLimitStatus {
  minuteUsed: number;
  minuteLimit: number;
  dayUsed: number;
  dayLimit: number;
  dayKeyUtc: string;
}

export interface SchedulerStatus {
  active: boolean;
  lastRunIso: string | null;
  nextRunIso: string | null;
  lastUsdcadRunIso: string | null;
  lastCalendarRunIso: string | null;
  lastHeadlinesRunIso: string | null;
  intervalNote: string;
}

export interface SignalEvaluation {
  ruleVersion: string;
  dataStatus: 'OK' | 'STALE' | 'UNAVAILABLE';
  dataSource: 'TWELVE DATA';
  priceLabel: 'Indicative, check your broker';
  lastDataTime: string | null;
  dataAgeMinutes: number | null;
  decision: DecisionState;
  noTradeToday: boolean;
  brokerInputsComplete: boolean;
  headlineReason: string;
  rejectionReasons: string[];
  activeSignal: ActiveSignal | null;
  checklist: ChecklistItem[];
  bias1H: TimeframeBias;
  bias4H: TimeframeBias;
  liquidityLevels: LiquidityLevel[];
  spreadPips: number | null;
  commissionPips: number | null;
  usdcadRate: number | null;
  riskUsage: RiskUsageState;
  defaultRisk: RiskCalculation | null;
  newsBlocked: boolean;
  nearestHighImpactEvent: EconomicEvent | null;
}

export interface MarketSnapshotPayload {
  dataSource: 'TWELVE DATA';
  priceLabel: 'Indicative, check your broker';
  feedLabel: string;
  pricesError?: string;
  usdcadError?: string;
  calendarError?: string;
  calendarSource?: 'BIQUOTE' | null;
  calendarNote?: string;
  headlinesError?: string;
  currentSpotPrice: number | null;
  symbolSpec: SymbolSpec;
  nowIso: string;
  lastUpdatedIso: string | null;
  usdcadLastUpdatedIso: string | null;
  calendarLastUpdatedIso: string | null;
  headlinesLastUpdatedIso: string | null;
  feedHealthy: boolean;
  calendarHealthy: boolean;
  headlinesHealthy: boolean;
  spreadPips: number | null;
  commissionPips: number | null;
  usdcadRate: number | null;
  candles: Record<Timeframe, Candle[]>;
  events: EconomicEvent[];
  headlines: HeadlineItem[];
  rateLimit: RateLimitStatus;
  scheduler: SchedulerStatus;
}

export interface EvaluatedMarketResponse {
  snapshot: MarketSnapshotPayload;
  evaluation: SignalEvaluation;
}

export type MarketId = 'EURUSD' | 'XAUUSD';

export interface GoldConfig {
  accountBalanceCad: number;
  riskPct: number; // default 0.5
  maxTradesPerDay: number; // shared limit across BOTH markets (default 2)
  maxConsecutiveLosses: number; // shared limit across BOTH markets (default 2)
  maxDailyLossPct: number; // shared limit across BOTH markets (default 1.0)
  maxWeeklyLossPct: number; // shared limit across BOTH markets (default 3.0)
  // Editable untested ATR(14) starting thresholds on 5M closed candles
  atrPeriod: number; // default 14
  sweepAtrMult: number; // default 0.1
  fvgAtrMult: number; // default 0.2
  stopAtrMult: number; // default 0.25
  entryToleranceAtrMult: number; // default 0.1
  // Required broker inputs (nullable until entered; WAIT until all 5 are set)
  contractSize: number | null; // oz per 1.00 lot (e.g. 100)
  volumeMin: number | null; // minimum lot (e.g. 0.01)
  volumeStep: number | null; // lot step (e.g. 0.01)
  spreadUsd: number | null; // spread in USD/oz (e.g. 0.25)
  commissionUsdPerLot: number | null; // round-turn commission in USD per 1.00 lot (e.g. 7.0)
  // Safety label toggled by user (defaults to true)
  paperTestOnly: boolean;
}

export interface GoldRiskCalculation {
  cadRisk: number;
  usdRisk: number;
  usdcadRate: number;
  contractSize: number;
  stopDistanceUsd: number;
  spreadUsd: number;
  commissionUsdPerLot: number;
  commissionUsdPerOz: number;
  costUsdPerOz: number;
  costPctOfStop: number;
  riskUsdPerLot: number;
  minLotRiskUsd: number;
  rawLots: number;
  lots: number;
  volumeMin: number;
  volumeStep: number;
  skip: boolean;
  skipReason?: string;
}

export interface GoldSignal {
  id: string;
  direction: 'BUY' | 'SELL';
  entry: number;
  stop: number;
  target: number;
  targetLabel: string;
  stopDistanceUsd: number;
  rewardUsd: number;
  rrRatio: number;
  atr5M: number;
  candlesSinceFvg: number;
  candlesRemaining: number;
  expiresInMinutes: number;
  entryDistanceUsd: number;
  sweep: SweepInfo;
  structureShift: StructureShiftInfo;
  fvg: FvgZone;
  ruleVersion: string;
  paperTestOnly: boolean;
  evaluatedAt: string;
}

export interface GoldSnapshotPayload {
  market: 'XAUUSD';
  dataSource: 'TWELVE DATA';
  priceLabel: 'Indicative, check your broker';
  feedLabel: string;
  pricesError?: string;
  usdcadError?: string;
  calendarError?: string;
  calendarSource?: 'BIQUOTE' | null;
  calendarNote?: string;
  headlinesError?: string;
  currentSpotPrice: number | null;
  nowIso: string;
  lastUpdatedIso: string | null;
  usdcadLastUpdatedIso: string | null;
  calendarLastUpdatedIso: string | null;
  headlinesLastUpdatedIso: string | null;
  feedHealthy: boolean;
  calendarHealthy: boolean;
  headlinesHealthy: boolean;
  usdcadRate: number | null;
  candles: Record<Timeframe, Candle[]>;
  events: EconomicEvent[]; // USD high-impact events only
  headlines: HeadlineItem[]; // Gold-related headlines only
  rateLimit: RateLimitStatus;
  scheduler: SchedulerStatus;
}

export interface GoldEvaluation {
  market: 'XAUUSD';
  ruleVersion: string;
  paperTestOnly: boolean;
  dataStatus: 'OK' | 'STALE' | 'UNAVAILABLE';
  dataSource: 'TWELVE DATA';
  priceLabel: 'Indicative, check your broker';
  lastDataTime: string | null;
  dataAgeMinutes: number | null;
  atr5M: number | null;
  atrPeriod: number;
  decision: DecisionState;
  noTradeToday: boolean;
  brokerInputsComplete: boolean;
  headlineReason: string;
  rejectionReasons: string[];
  activeSignal: GoldSignal | null;
  checklist: ChecklistItem[];
  bias1H: TimeframeBias;
  bias4H: TimeframeBias;
  liquidityLevels: LiquidityLevel[];
  usdcadRate: number | null;
  riskUsage: RiskUsageState;
  defaultRisk: GoldRiskCalculation | null;
  newsBlocked: boolean;
  nearestHighImpactEvent: EconomicEvent | null;
}

export interface EvaluatedGoldResponse {
  snapshot: GoldSnapshotPayload;
  evaluation: GoldEvaluation;
}

export interface JournalEntry {
  id: string;
  market?: MarketId;
  recordedAtIso: string;
  decision: DecisionState;
  entryType: 'SIGNAL' | 'REJECTION';
  dataSource: 'TRADINGVIEW' | 'TWELVE DATA' | 'LIVE MARKET';
  ruleVersion: string;
  paperTestOnly?: boolean;
  reason: string;
  plannedEntry: number | null;
  plannedStop: number | null;
  plannedTarget: number | null;
  plannedRR: number | null;
  actualEntry: number | null;
  actualExit: number | null;
  resultR: number | null;
  outcome: 'OPEN' | 'WIN' | 'LOSS' | 'BREAKEVEN' | 'SKIPPED' | 'REJECTED';
  notes: string;
}

export interface HeadlineExplanationResponse {
  summary: string;
  explanations: Array<{
    headlineId: string;
    plainExplanation: string;
    relevance: 'HIGH' | 'MEDIUM' | 'LOW';
  }>;
  disclaimer: string;
  model: string;
  generatedAt: string;
}

export interface ConnectionCheckResult {
  source: 'biquote' | 'finnhub' | 'marketwatch' | 'livequotes' | 'gemini';
  label: string;
  ok: boolean;
  configured: boolean;
  httpStatus: number | null;
  latencyMs: number | null;
  message: string;
  checkedAtIso: string;
}

export interface ConnectionsTestResponse {
  checkedAtIso: string;
  results: ConnectionCheckResult[];
}

export interface FeedsSnapshotPayload {
  nowIso: string;
  calendarSource: 'BIQUOTE' | null;
  calendarHealthy: boolean;
  calendarError?: string;
  calendarNote?: string;
  calendarLastUpdatedIso: string | null;
  headlinesHealthy: boolean;
  headlinesError?: string;
  headlinesLastUpdatedIso: string | null;
  marketWatchHealthy: boolean;
  marketWatchError?: string;
  marketWatchLastUpdatedIso: string | null;
  events: EconomicEvent[];
  goldEvents: EconomicEvent[];
  headlines: HeadlineItem[];
  goldHeadlines: HeadlineItem[];
  marketWatchHeadlines: HeadlineItem[];
  eurUsdNewsBlocked: boolean;
  eurUsdNearestEvent: EconomicEvent | null;
  goldNewsBlocked: boolean;
  goldNearestEvent: EconomicEvent | null;
  usdcadRate?: number | null;
  usdcadUpdatedIso?: string | null;
  scheduler: {
    active: boolean;
    lastCalendarRunIso: string | null;
    lastHeadlinesRunIso: string | null;
    lastMarketWatchRunIso: string | null;
    nextCheckIso: string | null;
    intervalNote: string;
  };
}

export interface MarketSignalSummary {
  symbol: string;
  name: string;
  category: string;
  interval: '5min' | '15min' | '1h' | '1day';
  digits: number;
  verdict: 'BUY' | 'SELL' | 'HOLD' | 'NO TRADE' | 'PENDING';
  verdictReason: string;
  entryWindowLabel?: string;
  entryTimeIso?: string;
  nextCheckIso?: string;
  newsBlocked?: boolean;
  dataProxyNote?: string;
  trend?: 'UPTREND' | 'DOWNTREND' | 'RANGE';
  lastClose?: number;
  periodChangePct?: number;
  rsi14?: number | null;
  atr14?: number | null;
  ema20?: number | null;
  ema50?: number | null;
  support?: number | null;
  resistance?: number | null;
  updatedAtIso?: string;
  tvUrl: string;
  tvWidgetSymbol: string;
  autoTracked?: boolean;
  error?: string;
}

export interface SignalsBoardPayload {
  nowIso: string;
  lastScanIso: string | null;
  scannedCount: number;
  totalCount: number;
  usdcadRate: number | null;
  usdcadUpdatedIso: string | null;
  sourceNote: string;
  signals: MarketSignalSummary[];
}

export interface AppNotification {
  id: string;
  symbol: string;
  type:
    | 'BUY'
    | 'SELL'
    | 'HOLD'
    | 'WAIT'
    | 'NO TRADE'
    | 'NO TRADE TODAY'
    | 'NEWS'
    | 'WIN'
    | 'LOSS'
    | 'DRAW';
  title: string;
  message: string;
  price?: number;
  digits?: number;
  createdAtIso: string;
  read?: boolean;
}

// --- ATLAS PRO Types ---

export type ProDecision = 'BUY' | 'SELL' | 'WAIT' | 'NO TRADE TODAY';
export type ProStage = 'PENDING' | 'LOCKED' | 'VERIFIED';
export type ProResult = 'WIN' | 'LOSS' | 'DRAW';
export type ProTimeframeKey = 'M5' | 'M15' | 'M30' | 'H1';
export type ProTimeframeBias = 'BULLISH' | 'BEARISH' | 'NEUTRAL' | 'UNAVAILABLE';
export type ProGateStatus = 'PASS' | 'FAIL' | 'WAIT';

export interface ProIndicators {
  lastClose: number;
  ema20: number | null;
  ema50: number | null;
  ema200: number | null;
  rsi14: number | null;
  macdLine: number | null;
  macdSignal: number | null;
  macdHistogram: number | null;
  atr14: number | null;
  atrPct: number | null;
  adx14: number | null;
  plusDi: number | null;
  minusDi: number | null;
  support: number | null;
  resistance: number | null;
  supportDistancePct: number | null;
  resistanceDistancePct: number | null;
  structureLabel: 'BREAKOUT_UP' | 'BREAKOUT_DOWN' | 'HIGHER_HL' | 'LOWER_LH' | 'RANGE';
}

export interface ProTimeframeRead {
  timeframe: ProTimeframeKey;
  available: boolean;
  candleCount: number;
  bias: ProTimeframeBias;
  lastClose: number | null;
  lastCandleCloseIso: string | null;
  stale: boolean;
  ema20: number | null;
  ema50: number | null;
  ema200: number | null;
  rsi14: number | null;
  macdHistogram: number | null;
  adx14: number | null;
  reason: string;
}

export interface ProGateItem {
  id: string;
  label: string;
  status: ProGateStatus;
  detail: string;
  required: boolean;
}

export interface ProRiskFraming {
  positionSizeCapNote: string;
  invalidationLevel: number | null;
  invalidationRule: string;
  expiryHorizonLabel: string;
  martingaleWarning: string;
}

export interface ProSignalRecord {
  id: string;
  symbol: string;
  displayName: string;
  category: string;
  digits: number;
  isFx: boolean;
  isOtc: boolean;
  marketSourceLabel: 'LIVE MARKET' | 'BROKER OTC (HIGH RISK)';
  dataProxyNote?: string;
  timeframe: 'M15';
  stage: ProStage;
  decision: ProDecision;
  scorePassed: number;
  scoreTotal: number;
  strengthLabel: 'STRONG' | 'MODERATE' | 'WEAK' | 'BLOCKED';
  summaryReason: string;
  indicators: ProIndicators | null;
  mtf: ProTimeframeRead[];
  mtfAlignmentLabel: string;
  gates: ProGateItem[];
  riskFraming: ProRiskFraming;
  warnings: string[];
  // Exact 3-stage timestamps (UTC ISO strings)
  createdAtIso: string;
  earlyAlertTargetIso: string; // 3-4 min early before candle open
  scheduledEntryIso: string; // next M15 candle open (:00/:15/:30/:45)
  outcomeCheckIso: string; // candle close + 3s (never :00 exact)
  // Stage 2: Lock Entry
  entryPrice: number | null;
  entryLockedAtIso: string | null;
  // Stage 3: Outcome Verification
  exitPrice: number | null;
  verifiedAtIso: string | null;
  result: ProResult | null;
  movePrice: number | null;
  movePips: number | null;
  movePct: number | null;
  postMortemNote: string | null;
  auditSource: 'AUTO_PREALERT' | 'MANUAL_CHECK';
}

export interface ProAuditStats {
  totalRecords: number;
  wins: number;
  losses: number;
  draws: number;
  pendingCount: number;
  lockedCount: number;
  waitCount: number;
  noTradeCount: number;
  resolvedCount: number;
  winRatePct: number | null;
  netR: number;
  maxDrawdownR: number;
  currentDrawdownR: number;
  modelNote: string;
}

export interface ProCycleTiming {
  nowIso: string;
  nextEarlyAlertIso: string;
  nextEarlyWindowEndIso: string;
  nextEntryIso: string;
  nextCheckIso: string;
  secondsToEarlyAlert: number;
  secondsToEntry: number;
  inEarlyWindow: boolean;
}

export interface ProBoardPayload {
  nowIso: string;
  cycle: ProCycleTiming;
  coreMarkets: string[];
  latestBySymbol: ProSignalRecord[];
  auditRecords: ProSignalRecord[];
  stats: ProAuditStats;
  lastCycleKey: string | null;
  riskPolicyNote: string;
}

