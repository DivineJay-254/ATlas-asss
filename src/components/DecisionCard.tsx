import { AlertTriangle, BookmarkPlus, CheckCircle2, Clock } from 'lucide-react';
import { formatPrice } from '../../shared/time.ts';
import type {
  GoldEvaluation,
  GoldRiskCalculation,
  RiskCalculation,
  SignalEvaluation,
} from '../../shared/types.ts';

interface Props {
  evaluation: SignalEvaluation | GoldEvaluation;
  spotPrice: number | null;
  liveRisk: RiskCalculation | GoldRiskCalculation | null;
  onSaveToJournal: () => void;
  onOpenBrokerSettings: () => void;
}

function isGoldEvaluation(
  ev: SignalEvaluation | GoldEvaluation,
): ev is GoldEvaluation {
  return 'market' in ev && ev.market === 'XAUUSD';
}

export function DecisionCard({
  evaluation,
  spotPrice,
  liveRisk,
  onSaveToJournal,
  onOpenBrokerSettings,
}: Props) {
  const isGold = isGoldEvaluation(evaluation);
  const digits = isGold ? 2 : 5;
  const pricePrefix = isGold ? '$' : '';
  const pairText = isGold ? 'XAU/USD · Twelve Data' : 'EUR/USD · Twelve Data';
  const paperTestOnly = isGold && evaluation.paperTestOnly;

  const isUnavailable = evaluation.dataStatus === 'UNAVAILABLE';
  const signal = !isUnavailable ? evaluation.activeSignal : null;

  const tone = isUnavailable
    ? {
        bg: 'bg-rose-500/10 border-rose-500/30',
        text: 'text-rose-400',
        icon: <AlertTriangle className="w-7 h-7 text-rose-400 shrink-0" />,
        verdict: 'DATA UNAVAILABLE',
        summary:
          evaluation.rejectionReasons[0] ??
          'Live prices or economic calendar are missing or stale. Active trade levels are hidden and signals are forced to WAIT.',
      }
    : evaluation.decision === 'BUY'
      ? {
          bg: 'bg-emerald-500/10 border-emerald-500/30',
          text: 'text-emerald-400',
          icon: <CheckCircle2 className="w-7 h-7 text-emerald-400 shrink-0" />,
          verdict: paperTestOnly ? 'BUY Setup — PAPER TEST ONLY' : 'BUY Setup Ready',
          summary: paperTestOnly
            ? 'Untested ATR thresholds matched. Paper test only — verify price with your broker before considering any trade.'
            : `All rules line up for a bullish ${isGold ? 'XAU/USD' : 'EUR/USD'} setup. Verify the price with your broker before acting.`,
        }
      : evaluation.decision === 'SELL'
        ? {
            bg: 'bg-rose-500/10 border-rose-500/30',
            text: 'text-rose-400',
            icon: <CheckCircle2 className="w-7 h-7 text-rose-400 shrink-0" />,
            verdict: paperTestOnly ? 'SELL Setup — PAPER TEST ONLY' : 'SELL Setup Ready',
            summary: paperTestOnly
              ? 'Untested ATR thresholds matched. Paper test only — verify price with your broker before considering any trade.'
              : `All rules line up for a bearish ${isGold ? 'XAU/USD' : 'EUR/USD'} setup. Verify the price with your broker before acting.`,
          }
        : {
            bg: 'bg-amber-500/10 border-amber-500/25',
            text: 'text-amber-300',
            icon: <Clock className="w-7 h-7 text-amber-300 shrink-0" />,
            verdict: evaluation.noTradeToday ? 'WAIT — No trade today' : 'WAIT',
            summary: evaluation.headlineReason,
          };

  const passedCount = evaluation.checklist.filter((i) => i.status === 'PASSED').length;

  return (
    <section className={`rounded-2xl border p-5 sm:p-6 space-y-5 ${tone.bg}`}>
      {paperTestOnly && (
        <div className="border-b border-amber-400/25 pb-2.5 text-xs font-bold tracking-wide text-amber-300">
          PAPER TEST ONLY — XAU/USD uses untested starting ATR(14) thresholds until you change this setting in Size.
        </div>
      )}

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start gap-3.5 min-w-0">
          {tone.icon}
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs text-slate-300">
              <span>{pairText}</span>
              {spotPrice !== null && !isUnavailable && (
                <>
                  <span aria-hidden="true" className="text-slate-500">·</span>
                  <span className="font-mono tabular-nums font-semibold text-white">
                    {pricePrefix}
                    {formatPrice(spotPrice, digits)}
                  </span>
                </>
              )}
              {isGold && evaluation.atr5M !== null && !isUnavailable && (
                <>
                  <span aria-hidden="true" className="text-slate-500">·</span>
                  <span className="font-mono tabular-nums text-sky-300">
                    ATR({evaluation.atrPeriod}) ${evaluation.atr5M.toFixed(2)}
                  </span>
                </>
              )}
              <span aria-hidden="true" className="text-slate-500">·</span>
              <span className="text-amber-200/90">{evaluation.priceLabel}</span>
              <span aria-hidden="true" className="text-slate-500">·</span>
              <span className="tabular-nums">
                {passedCount}/{evaluation.checklist.length} rules passed
              </span>
            </div>

            <h1 className={`text-2xl sm:text-3xl font-bold tracking-tight ${tone.text}`}>
              {tone.verdict}
            </h1>

            <p className="text-sm text-slate-200/90 leading-relaxed max-w-2xl">
              {tone.summary}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {!evaluation.brokerInputsComplete && (
            <button
              type="button"
              onClick={onOpenBrokerSettings}
              className="inline-flex items-center justify-center min-h-[46px] px-4 rounded-xl border border-amber-400/50 bg-amber-500/15 text-amber-200 font-semibold text-sm hover:bg-amber-500/25 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Enter Broker Rules
            </button>
          )}
          <button
            type="button"
            onClick={onSaveToJournal}
            className="inline-flex items-center justify-center gap-2 min-h-[46px] px-5 rounded-xl bg-sky-500 text-slate-950 font-semibold text-sm hover:bg-sky-400 active:scale-[0.98] transition-all whitespace-nowrap shrink-0 cursor-pointer"
          >
            <BookmarkPlus className="w-4 h-4" />
            <span>{signal ? 'Save Signal' : 'Save Note'}</span>
          </button>
        </div>
      </div>

      {signal && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-4 border-t border-white/10">
          <div className="rounded-xl bg-[#0b1117]/70 p-3.5">
            <div className="text-xs text-slate-400">Entry Price</div>
            <div className="font-mono text-lg font-bold tabular-nums text-sky-300 mt-0.5">
              {pricePrefix}
              {formatPrice(signal.entry, digits)}
            </div>
          </div>

          <div className="rounded-xl bg-[#0b1117]/70 p-3.5">
            <div className="text-xs text-slate-400">Stop Loss</div>
            <div className="font-mono text-lg font-bold tabular-nums text-rose-300 mt-0.5">
              {pricePrefix}
              {formatPrice(signal.stop, digits)}
            </div>
            <div className="text-[11px] font-mono text-slate-400 tabular-nums">
              {'stopDistanceUsd' in signal
                ? `$${signal.stopDistanceUsd.toFixed(2)} risk`
                : `${signal.stopDistancePips.toFixed(1)} pips risk`}
            </div>
          </div>

          <div className="rounded-xl bg-[#0b1117]/70 p-3.5">
            <div className="text-xs text-slate-400">Target ({signal.rrRatio.toFixed(1)}R)</div>
            <div className="font-mono text-lg font-bold tabular-nums text-emerald-300 mt-0.5">
              {pricePrefix}
              {formatPrice(signal.target, digits)}
            </div>
            <div className="text-[11px] font-mono text-slate-400 tabular-nums">
              {'rewardUsd' in signal
                ? `$${signal.rewardUsd.toFixed(2)} goal`
                : `${signal.rewardPips.toFixed(1)} pips goal`}
            </div>
          </div>

          <div className="rounded-xl bg-[#0b1117]/70 p-3.5">
            <div className="text-xs text-slate-400">Suggested Size</div>
            <div className="font-mono text-lg font-bold tabular-nums text-white mt-0.5">
              {liveRisk && !liveRisk.skip ? `${liveRisk.lots.toFixed(2)} lots` : 'SKIP'}
            </div>
            <div className="text-[11px] font-mono text-slate-400 tabular-nums">
              Expires in {signal.expiresInMinutes}m
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
