import { useMemo, useState } from 'react';
import { Pencil, Trash2 } from 'lucide-react';
import { formatHalifaxDateTime, formatPrice } from '../../shared/time.ts';
import type { JournalEntry } from '../../shared/types.ts';

interface Props {
  entries: JournalEntry[];
  title?: string;
  priceDigits?: number;
  onUpdateEntry: (
    id: string,
    patch: {
      actualEntry: number | null;
      actualExit: number | null;
      resultR: number | null;
      outcome: JournalEntry['outcome'];
      notes: string;
    },
  ) => void;
  onDeleteEntry: (id: string) => void;
}

type FilterKey = 'ALL' | 'SIGNAL' | 'REJECTION';

export function SignalJournal({
  entries,
  title = 'Trade Journal',
  priceDigits = 5,
  onUpdateEntry,
  onDeleteEntry,
}: Props) {
  const [filter, setFilter] = useState<FilterKey>('ALL');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState({
    actualEntry: '',
    actualExit: '',
    resultR: '',
    outcome: 'OPEN' as JournalEntry['outcome'],
    notes: '',
  });

  const filtered = useMemo(() => {
    return entries.filter((e) => {
      if (filter === 'SIGNAL') return e.entryType === 'SIGNAL';
      if (filter === 'REJECTION') return e.entryType === 'REJECTION';
      return true;
    });
  }, [entries, filter]);

  const metrics = useMemo(() => {
    const closed = entries.filter(
      (e) =>
        (e.outcome === 'WIN' || e.outcome === 'LOSS' || e.outcome === 'BREAKEVEN') &&
        e.resultR !== null,
    );
    const wins = closed.filter((e) => e.outcome === 'WIN').length;
    const totalR = closed.reduce((acc, e) => acc + (e.resultR ?? 0), 0);
    return {
      totalSaved: entries.length,
      closedCount: closed.length,
      winRate: closed.length > 0 ? (wins / closed.length) * 100 : 0,
      totalR,
    };
  }, [entries]);

  function openEdit(entry: JournalEntry) {
    setEditingId(entry.id);
    setDraft({
      actualEntry: entry.actualEntry !== null ? String(entry.actualEntry) : '',
      actualExit: entry.actualExit !== null ? String(entry.actualExit) : '',
      resultR: entry.resultR !== null ? String(entry.resultR) : '',
      outcome: entry.outcome,
      notes: entry.notes,
    });
  }

  function saveEdit(id: string) {
    const parseNullable = (v: string): number | null => {
      const t = v.trim();
      if (!t) return null;
      const n = Number(t);
      return Number.isFinite(n) ? n : null;
    };
    onUpdateEntry(id, {
      actualEntry: parseNullable(draft.actualEntry),
      actualExit: parseNullable(draft.actualExit),
      resultR: parseNullable(draft.resultR),
      outcome: draft.outcome,
      notes: draft.notes.slice(0, 1000),
    });
    setEditingId(null);
  }

  return (
    <section className="space-y-4">
      {/* Simple 3-Number Summary */}
      <div className="rounded-2xl border border-slate-800 bg-[#111822] p-5 grid grid-cols-3 gap-4 text-center sm:text-left">
        <div>
          <div className="text-xs text-slate-400">Total Return</div>
          <div
            className={`font-mono text-2xl font-bold tabular-nums mt-0.5 ${
              metrics.totalR > 0
                ? 'text-emerald-400'
                : metrics.totalR < 0
                  ? 'text-rose-400'
                  : 'text-slate-100'
            }`}
          >
            {metrics.totalR >= 0 ? `+${metrics.totalR.toFixed(1)}R` : `${metrics.totalR.toFixed(1)}R`}
          </div>
        </div>
        <div>
          <div className="text-xs text-slate-400">Win Rate</div>
          <div className="font-mono text-2xl font-bold tabular-nums text-slate-100 mt-0.5">
            {metrics.closedCount > 0 ? `${metrics.winRate.toFixed(0)}%` : '—'}
          </div>
        </div>
        <div>
          <div className="text-xs text-slate-400">Saved</div>
          <div className="font-mono text-2xl font-bold tabular-nums text-slate-100 mt-0.5">
            {metrics.totalSaved}
          </div>
        </div>
      </div>

      {/* Entries List */}
      <div className="rounded-2xl border border-slate-800 bg-[#111822] p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-800">
          <h2 className="text-base font-semibold text-slate-100">
            {title}
          </h2>

          <div className="flex items-center gap-1 p-1 rounded-xl bg-[#0b1117] border border-slate-800">
            {(['ALL', 'SIGNAL', 'REJECTION'] as FilterKey[]).map((key) => (
              <button
                key={key}
                type="button"
                onClick={() => setFilter(key)}
                className={`min-h-[36px] px-3.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  filter === key
                    ? 'bg-slate-800 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {key === 'ALL' ? 'All' : key === 'SIGNAL' ? 'Signals' : 'Skipped'}
              </button>
            ))}
          </div>
        </div>

        {filtered.length === 0 ? (
          <div className="py-10 text-center space-y-1">
            <p className="text-sm font-medium text-slate-200">No saved entries yet</p>
            <p className="text-xs text-slate-400">
              Tap “Save Signal” or “Save Note” on the Today tab to log a setup here.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-800">
            {filtered.map((entry) => {
              const isEditing = editingId === entry.id;
              return (
                <div key={entry.id} className="py-3.5 space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-x-2 text-sm">
                        <span
                          className={`font-semibold ${
                            entry.decision === 'BUY'
                              ? 'text-emerald-400'
                              : entry.decision === 'SELL'
                                ? 'text-rose-400'
                                : 'text-amber-300'
                          }`}
                        >
                          {entry.decision}
                        </span>
                        <span className="text-slate-500">·</span>
                        <span className="text-slate-300 text-xs">{entry.outcome}</span>
                        {entry.resultR !== null && (
                          <>
                            <span className="text-slate-500">·</span>
                            <span
                              className={`font-mono text-xs font-semibold tabular-nums ${
                                entry.resultR > 0
                                  ? 'text-emerald-400'
                                  : entry.resultR < 0
                                    ? 'text-rose-400'
                                    : 'text-slate-300'
                              }`}
                            >
                              {entry.resultR >= 0 ? `+${entry.resultR.toFixed(2)}R` : `${entry.resultR.toFixed(2)}R`}
                            </span>
                          </>
                        )}
                        {entry.paperTestOnly && (
                          <>
                            <span className="text-slate-500">·</span>
                            <span className="text-xs font-semibold text-amber-300">
                              PAPER TEST ONLY
                            </span>
                          </>
                        )}
                      </div>
                      <p className="text-xs text-slate-300 leading-relaxed">{entry.reason}</p>
                      <div className="text-[11px] text-slate-400 font-mono tabular-nums">
                        {formatHalifaxDateTime(entry.recordedAtIso)} · {entry.ruleVersion}
                        {entry.plannedEntry !== null
                          ? ` · Plan ${priceDigits === 2 ? '$' : ''}${formatPrice(entry.plannedEntry, priceDigits)}`
                          : ''}
                      </div>
                      {entry.notes && (
                        <p className="text-xs text-slate-400 italic">“{entry.notes}”</p>
                      )}
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => (isEditing ? setEditingId(null) : openEdit(entry))}
                        aria-label="Edit entry"
                        className="min-h-[42px] min-w-[42px] inline-flex items-center justify-center rounded-xl border border-slate-800 text-slate-300 hover:border-slate-600 cursor-pointer"
                      >
                        <Pencil className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteEntry(entry.id)}
                        aria-label="Delete entry"
                        className="min-h-[42px] min-w-[42px] inline-flex items-center justify-center rounded-xl border border-slate-800 text-slate-400 hover:text-rose-400 cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  {isEditing && (
                    <div className="rounded-xl border border-slate-700 bg-[#0b1117] p-4 space-y-3">
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                        <label className="space-y-1">
                          <span className="text-[11px] text-slate-400 block">My Entry</span>
                          <input
                            type="number"
                            step="0.00001"
                            value={draft.actualEntry}
                            onChange={(e) => setDraft({ ...draft, actualEntry: e.target.value })}
                            className="w-full min-h-[42px] rounded-lg border border-slate-700 bg-[#111822] px-2.5 font-mono text-xs text-white focus:border-sky-500 focus:outline-none"
                          />
                        </label>
                        <label className="space-y-1">
                          <span className="text-[11px] text-slate-400 block">My Exit</span>
                          <input
                            type="number"
                            step="0.00001"
                            value={draft.actualExit}
                            onChange={(e) => setDraft({ ...draft, actualExit: e.target.value })}
                            className="w-full min-h-[42px] rounded-lg border border-slate-700 bg-[#111822] px-2.5 font-mono text-xs text-white focus:border-sky-500 focus:outline-none"
                          />
                        </label>
                        <label className="space-y-1">
                          <span className="text-[11px] text-slate-400 block">Result (R)</span>
                          <input
                            type="number"
                            step="0.01"
                            value={draft.resultR}
                            onChange={(e) => setDraft({ ...draft, resultR: e.target.value })}
                            className="w-full min-h-[42px] rounded-lg border border-slate-700 bg-[#111822] px-2.5 font-mono text-xs text-white focus:border-sky-500 focus:outline-none"
                          />
                        </label>
                        <label className="space-y-1">
                          <span className="text-[11px] text-slate-400 block">Outcome</span>
                          <select
                            value={draft.outcome}
                            onChange={(e) =>
                              setDraft({ ...draft, outcome: e.target.value as JournalEntry['outcome'] })
                            }
                            className="w-full min-h-[42px] rounded-lg border border-slate-700 bg-[#111822] px-2 text-xs text-white focus:border-sky-500 focus:outline-none"
                          >
                            <option value="OPEN">Open</option>
                            <option value="WIN">Win</option>
                            <option value="LOSS">Loss</option>
                            <option value="BREAKEVEN">Breakeven</option>
                            <option value="SKIPPED">Skipped</option>
                            <option value="REJECTED">Rejected</option>
                          </select>
                        </label>
                      </div>
                      <textarea
                        rows={2}
                        maxLength={1000}
                        value={draft.notes}
                        onChange={(e) => setDraft({ ...draft, notes: e.target.value })}
                        placeholder="Quick note about this trade…"
                        className="w-full rounded-lg border border-slate-700 bg-[#111822] px-3 py-2 text-xs text-white focus:border-sky-500 focus:outline-none"
                      />
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setEditingId(null)}
                          className="min-h-[42px] px-4 rounded-lg border border-slate-700 text-xs text-slate-300 cursor-pointer"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          onClick={() => saveEdit(entry.id)}
                          className="min-h-[42px] px-4 rounded-lg bg-sky-500 text-slate-950 text-xs font-semibold cursor-pointer"
                        >
                          Save
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
