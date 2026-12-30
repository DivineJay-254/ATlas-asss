import { useState } from 'react';
import { ArrowUpRight } from 'lucide-react';
import { formatHalifaxDateTime } from '../../shared/time.ts';
import type {
  EconomicEvent,
  HeadlineExplanationResponse,
  HeadlineItem,
} from '../../shared/types.ts';
import { TradingViewNewsTimeline } from './TradingViewNewsTimeline.tsx';

interface Props {
  events: EconomicEvent[];
  headlines: HeadlineItem[];
  marketWatchHeadlines: HeadlineItem[];
  calendarHealthy: boolean;
  calendarError?: string;
  calendarSource?: 'BIQUOTE' | null;
  calendarNote?: string;
  headlinesHealthy: boolean;
  headlinesError?: string;
  marketWatchHealthy: boolean;
  marketWatchError?: string;
  newsBlocked: boolean;
  nearestHighImpactEvent: EconomicEvent | null;
  onExplainHeadlines: (headlines: HeadlineItem[]) => Promise<HeadlineExplanationResponse>;
  calendarTitle?: string;
  headlinesTitle?: string;
  clearSummaryText?: string;
  emptyEventsText?: string;
  emptyHeadlinesText?: string;
}

export function NewsAndHeadlines({
  events,
  headlines,
  marketWatchHeadlines,
  calendarHealthy,
  calendarError,
  calendarSource,
  calendarNote,
  headlinesHealthy,
  headlinesError,
  marketWatchHealthy,
  marketWatchError,
  newsBlocked,
  nearestHighImpactEvent,
  onExplainHeadlines,
  calendarTitle = 'High-Impact EUR/USD Calendar (Halifax)',
  headlinesTitle = 'Forex Headlines (Halifax)',
  clearSummaryText = 'No high-impact EUR or USD events within 30 minutes. All times are Halifax time.',
  emptyEventsText = 'No high-impact EUR or USD events in the next 7 days.',
  emptyHeadlinesText = 'No recent forex headlines.',
}: Props) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [aiResult, setAiResult] = useState<HeadlineExplanationResponse | null>(null);

  // Combine Finnhub + MarketWatch (most recent 12) so Gemini analyzes both sources together
  const combinedForSummary = [...headlines, ...marketWatchHeadlines]
    .sort((a, b) => Date.parse(b.time) - Date.parse(a.time))
    .slice(0, 12);

  async function handleExplain() {
    setLoading(true);
    setError(null);
    try {
      const result = await onExplainHeadlines(combinedForSummary);
      setAiResult(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to summarize headlines.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <section className="space-y-4">
      <div
        className={`rounded-2xl border p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3 ${
          !calendarHealthy
            ? 'border-rose-500/35 bg-rose-500/10'
            : newsBlocked
              ? 'border-amber-500/35 bg-amber-500/10'
              : 'border-slate-800 bg-[#111822]'
        }`}
      >
        <div>
          <h2 className="text-base font-semibold text-slate-100">
            {!calendarHealthy
              ? 'Calendar Unavailable — Signals Paused'
              : newsBlocked
                ? 'Pause — High-Impact News Soon'
                : 'News Window Clear'}
          </h2>
          <p className="text-xs text-slate-300 mt-0.5">
            {!calendarHealthy
              ? calendarError || 'Economic calendar could not be loaded.'
              : newsBlocked && nearestHighImpactEvent
                ? `${nearestHighImpactEvent.currency}: ${nearestHighImpactEvent.title} within 30 minutes.`
                : clearSummaryText}
          </p>
          {calendarHealthy && calendarNote && (
            <p className="text-[11px] text-amber-300/90 mt-1">{calendarNote}</p>
          )}
        </div>

        <button
          type="button"
          onClick={handleExplain}
          disabled={loading || combinedForSummary.length === 0}
          className="min-h-[44px] px-4 rounded-xl bg-sky-500 text-slate-950 text-xs font-semibold hover:bg-sky-400 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          {loading ? 'Summarizing…' : 'Summarize MarketWatch + Finnhub'}
        </button>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3.5 text-xs text-rose-300">
          {error}
        </div>
      )}

      {aiResult && (
        <div className="rounded-2xl border border-sky-500/30 bg-sky-500/5 p-5 space-y-1.5">
          <div className="text-xs font-semibold text-sky-300">
            Cross-Source News Summary (MarketWatch + Finnhub)
          </div>
          <p className="text-sm text-slate-200 leading-relaxed">{aiResult.summary}</p>
          <p className="text-[11px] text-slate-400">{aiResult.disclaimer}</p>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* High-Impact Economic Calendar */}
        <div className="rounded-2xl border border-slate-800 bg-[#111822] p-5 space-y-2">
          <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-800">
            <h3 className="text-sm font-semibold text-slate-100">
              {calendarTitle}
            </h3>
            <span className="text-[11px] text-slate-400 whitespace-nowrap">
              {calendarSource === 'BIQUOTE' ? 'Biquote · 2m' : 'Calendar'}
            </span>
          </div>

          {!calendarHealthy ? (
            <div className="py-4 space-y-1">
              <p className="text-xs font-semibold text-rose-400">DATA UNAVAILABLE</p>
              <p className="text-xs text-slate-400 leading-relaxed">
                {calendarError || 'Economic calendar feed did not return valid data.'}
              </p>
            </div>
          ) : events.length === 0 ? (
            <p className="text-sm text-slate-400 py-4">{emptyEventsText}</p>
          ) : (
            <div className="divide-y divide-slate-800/80">
              {events.map((evt) => (
                <div key={evt.id} className="py-3 space-y-1.5 text-sm">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="font-medium text-slate-100 leading-snug">
                        {evt.title}
                      </div>
                      <div className="text-xs text-slate-400 font-mono tabular-nums mt-0.5">
                        {formatHalifaxDateTime(evt.time)} · {evt.currency}
                      </div>
                    </div>
                    <span className="text-xs font-semibold text-rose-400 whitespace-nowrap shrink-0">
                      High
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-mono tabular-nums text-slate-300">
                    <span>F: {evt.forecast ?? '—'}</span>
                    <span>P: {evt.previous ?? '—'}</span>
                    <span>A: {evt.actual ?? '—'}</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* MarketWatch Live News RSS */}
        <div className="rounded-2xl border border-slate-800 bg-[#111822] p-5 space-y-2">
          <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-800">
            <a
              href="https://www.marketwatch.com/"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-sm font-semibold text-slate-100 hover:text-sky-300 transition-colors"
            >
              <span>MarketWatch Live</span>
              <ArrowUpRight className="w-3.5 h-3.5" />
            </a>
            <span className="text-[11px] text-emerald-400/90 whitespace-nowrap">RSS · 60s</span>
          </div>

          {!marketWatchHealthy ? (
            <div className="py-4 space-y-1">
              <p className="text-xs font-semibold text-amber-300">MARKETWATCH PENDING</p>
              <p className="text-xs text-slate-400 leading-relaxed">
                {marketWatchError || 'Waiting for MarketWatch RSS feed.'}
              </p>
            </div>
          ) : marketWatchHeadlines.length === 0 ? (
            <p className="text-sm text-slate-400 py-4">No recent MarketWatch headlines.</p>
          ) : (
            <div className="divide-y divide-slate-800/80 max-h-[420px] overflow-y-auto pr-1">
              {marketWatchHeadlines.map((hl) => {
                const exp = aiResult?.explanations.find((e) => e.headlineId === hl.id);
                return (
                  <div key={hl.id} className="py-3 space-y-1">
                    {hl.url ? (
                      <a
                        href={hl.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-sm font-medium text-slate-100 hover:text-sky-300 transition-colors leading-snug block"
                      >
                        {hl.title}
                      </a>
                    ) : (
                      <div className="text-sm font-medium text-slate-100 leading-snug">
                        {hl.title}
                      </div>
                    )}
                    <div className="text-xs text-slate-400">
                      {hl.source} · {formatHalifaxDateTime(hl.time)}
                    </div>
                    {exp && (
                      <p className="text-xs text-sky-300 leading-relaxed pt-0.5">
                        {exp.plainExplanation}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Finnhub Forex / Gold Headlines */}
        <div className="rounded-2xl border border-slate-800 bg-[#111822] p-5 space-y-2">
          <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-800">
            <h3 className="text-sm font-semibold text-slate-100">
              {headlinesTitle}
            </h3>
            <span className="text-[11px] text-slate-400 whitespace-nowrap">Finnhub · 15s</span>
          </div>

          {!headlinesHealthy ? (
            <div className="py-4 space-y-1">
              <p className="text-xs font-semibold text-rose-400">HEADLINES UNAVAILABLE</p>
              <p className="text-xs text-slate-400 leading-relaxed">
                {headlinesError || 'Finnhub forex news feed did not return valid data.'}
              </p>
            </div>
          ) : headlines.length === 0 ? (
            <p className="text-sm text-slate-400 py-4">{emptyHeadlinesText}</p>
          ) : (
            <div className="divide-y divide-slate-800/80 max-h-[420px] overflow-y-auto pr-1">
              {headlines.map((hl) => {
                const exp = aiResult?.explanations.find((e) => e.headlineId === hl.id);
                return (
                  <div key={hl.id} className="py-3 space-y-1">
                    {hl.url ? (
                      <a
                        href={hl.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-sm font-medium text-slate-100 hover:text-sky-300 transition-colors leading-snug block"
                      >
                        {hl.title}
                      </a>
                    ) : (
                      <div className="text-sm font-medium text-slate-100 leading-snug">
                        {hl.title}
                      </div>
                    )}
                    <div className="text-xs text-slate-400">
                      {hl.source} · {formatHalifaxDateTime(hl.time)}
                    </div>
                    {exp && (
                      <p className="text-xs text-sky-300 leading-relaxed pt-0.5">
                        {exp.plainExplanation}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      <TradingViewNewsTimeline feedMode="market" market="forex" />
    </section>
  );
}
