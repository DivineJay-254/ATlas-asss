import { useState } from 'react';
import { areBrokerInputsComplete } from '../../shared/engine.ts';
import type { RiskCalculation, RiskConfig, RiskUsageState } from '../../shared/types.ts';

interface Props {
  config: RiskConfig;
  usdcadRate: number | null;
  stopDistanceInput: number;
  calculation: RiskCalculation | null;
  usage: RiskUsageState;
  onConfigChange: (next: RiskConfig) => void;
  onStopDistanceChange: (pips: number) => void;
  onUsdcadRateChange: (rate: number | null) => void;
  onSaveSettings: () => void;
  onClearBrokerSettings: () => void;
}

function parseNullableInput(raw: string, allowZero: boolean): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const n = Number(trimmed);
  if (!Number.isFinite(n)) return null;
  if (allowZero ? n < 0 : n <= 0) return null;
  return n;
}

export function RiskCalculator({
  config,
  usdcadRate,
  stopDistanceInput,
  calculation,
  usage,
  onConfigChange,
  onStopDistanceChange,
  onUsdcadRateChange,
  onSaveSettings,
  onClearBrokerSettings,
}: Props) {
  const [savedNotice, setSavedNotice] = useState(false);

  const brokerComplete = areBrokerInputsComplete(config);

  function handleSave() {
    onSaveSettings();
    setSavedNotice(true);
    setTimeout(() => setSavedNotice(false), 2000);
  }

  const limits = [
    {
      label: 'Trades today',
      value: `${usage.tradesToday} / ${config.maxTradesPerDay}`,
      hit: usage.tradesToday >= config.maxTradesPerDay,
    },
    {
      label: 'Losses in a row',
      value: `${usage.consecutiveLosses} / ${config.maxConsecutiveLosses}`,
      hit: usage.consecutiveLosses >= config.maxConsecutiveLosses,
    },
    {
      label: 'Daily loss',
      value: `${usage.dailyLossPct.toFixed(1)}% / ${config.maxDailyLossPct}%`,
      hit: usage.dailyLossPct >= config.maxDailyLossPct,
    },
    {
      label: 'Weekly loss',
      value: `${usage.weeklyLossPct.toFixed(1)}% / ${config.maxWeeklyLossPct}%`,
      hit: usage.weeklyLossPct >= config.maxWeeklyLossPct,
    },
  ];

  return (
    <section className="space-y-4">
      <div className="rounded-2xl border border-slate-800 bg-[#111822] p-5 sm:p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-slate-800">
          <div>
            <div className="text-xs text-slate-400">Recommended Lot Size</div>
            <div
              className={`font-mono text-4xl font-bold tabular-nums mt-1 ${
                !brokerComplete || usdcadRate === null || !calculation
                  ? 'text-amber-300'
                  : calculation.skip
                    ? 'text-rose-400'
                    : 'text-emerald-400'
              }`}
            >
              {!brokerComplete
                ? 'WAIT'
                : usdcadRate === null
                  ? 'WAIT'
                  : !calculation || calculation.skip
                    ? 'SKIP'
                    : `${calculation.lots.toFixed(2)} lots`}
            </div>
            <p className="text-sm text-slate-300 mt-1">
              {!brokerComplete
                ? 'Enter all 4 broker settings below (spread, commission, minimum lot, lot step) to unlock sizing.'
                : usdcadRate === null
                  ? 'Enter the current USD/CAD rate from TradingView or your broker below to convert CAD risk.'
                  : !calculation || calculation.skip
                    ? calculation?.skipReason ?? 'Lot size is too small for broker minimum.'
                    : `Risking $${calculation.cadRisk.toFixed(2)} CAD (${config.riskPct}%) including ${calculation.costPips.toFixed(1)} pips of spread & commission at USD/CAD ${usdcadRate.toFixed(4)}.`}
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onClearBrokerSettings}
              className="min-h-[44px] px-3.5 rounded-xl border border-slate-800 bg-[#0b1117] text-xs font-medium text-slate-400 hover:text-slate-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Clear Broker
            </button>
            <button
              type="button"
              onClick={handleSave}
              className="min-h-[44px] px-4 rounded-xl bg-sky-500 text-slate-950 text-xs font-semibold hover:bg-sky-400 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {savedNotice ? 'Saved!' : 'Save Settings'}
            </button>
          </div>
        </div>

        {/* Account & Trade Inputs */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <label className="space-y-1.5">
            <span className="text-xs font-medium text-slate-300 block">
              Account Balance (CAD)
            </span>
            <input
              type="number"
              min={0}
              step={100}
              value={config.accountBalanceCad}
              onChange={(e) =>
                onConfigChange({
                  ...config,
                  accountBalanceCad: Math.max(0, Number(e.target.value) || 0),
                })
              }
              className="w-full min-h-[48px] rounded-xl border border-slate-700 bg-[#0b1117] px-3.5 font-mono text-base tabular-nums text-white focus:border-sky-500 focus:outline-none"
            />
          </label>

          <label className="space-y-1.5">
            <span className="text-xs font-medium text-slate-300 block">
              Stop Distance (pips)
            </span>
            <input
              type="number"
              min={0}
              step={0.1}
              value={stopDistanceInput}
              onChange={(e) => onStopDistanceChange(Math.max(0, Number(e.target.value) || 0))}
              className="w-full min-h-[48px] rounded-xl border border-slate-700 bg-[#0b1117] px-3.5 font-mono text-base tabular-nums text-white focus:border-sky-500 focus:outline-none"
            />
          </label>

          <label className="space-y-1.5">
            <span className="text-xs font-medium text-slate-300 block">
              Risk Per Trade (%)
            </span>
            <input
              type="number"
              min={0.05}
              max={5}
              step={0.05}
              value={config.riskPct}
              onChange={(e) =>
                onConfigChange({
                  ...config,
                  riskPct: Math.min(5, Math.max(0.05, Number(e.target.value) || 0.5)),
                })
              }
              className="w-full min-h-[48px] rounded-xl border border-slate-700 bg-[#0b1117] px-3.5 font-mono text-base tabular-nums text-white focus:border-sky-500 focus:outline-none"
            />
          </label>

          <label className="space-y-1.5">
            <span className="text-xs font-medium text-slate-300 block">
              USD/CAD Rate (TradingView) *
            </span>
            <input
              type="number"
              min={0.5}
              max={3}
              step={0.0001}
              placeholder="e.g. 1.3950"
              value={usdcadRate ?? ''}
              onChange={(e) => onUsdcadRateChange(parseNullableInput(e.target.value, false))}
              className={`w-full min-h-[48px] rounded-xl border bg-[#0b1117] px-3.5 font-mono text-base tabular-nums text-white placeholder:text-slate-600 focus:border-sky-500 focus:outline-none ${
                usdcadRate === null ? 'border-amber-500/50' : 'border-slate-700'
              }`}
            />
          </label>
        </div>

        {/* Required Broker Inputs (always visible, empty until entered) */}
        <div className="pt-4 border-t border-slate-800 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-slate-100">
                Your Broker Settings (required — no broker feed)
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                Enter all 4 values from your broker platform for accurate CAD lot sizing.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  onConfigChange({
                    ...config,
                    volumeMin: 0.01,
                    volumeStep: 0.01,
                  })
                }
                className="min-h-[32px] px-2.5 rounded-lg border border-amber-500/40 bg-amber-500/10 text-[11px] font-semibold text-amber-300 hover:bg-amber-500/20 transition-colors cursor-pointer whitespace-nowrap"
              >
                Fill Exness Lot Specs (0.01)
              </button>
              <span className="text-xs font-mono text-slate-400 tabular-nums">
                USD/CAD: {usdcadRate !== null ? usdcadRate.toFixed(4) : 'Not set'}
              </span>
            </div>
          </div>

          <p className="text-[11px] text-slate-400 leading-relaxed">
            Exness guide: Standard &amp; Pro use <span className="text-slate-200">0</span> commission (enter live spread). Raw Spread is up to <span className="text-slate-200">$7/lot (~0.7 pips)</span> round-turn. Verify exact live spread &amp; commission in your Exness terminal.
          </p>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <label className="space-y-1">
              <span className="text-xs text-slate-300 block">Spread (pips) *</span>
              <input
                type="number"
                min={0}
                max={20}
                step={0.1}
                placeholder="e.g. 0.4"
                value={config.assumedSpreadPips ?? ''}
                onChange={(e) =>
                  onConfigChange({
                    ...config,
                    assumedSpreadPips: parseNullableInput(e.target.value, true),
                  })
                }
                className={`w-full min-h-[46px] rounded-xl border bg-[#0b1117] px-3 font-mono text-sm tabular-nums text-white placeholder:text-slate-600 focus:border-sky-500 focus:outline-none ${
                  config.assumedSpreadPips === null ? 'border-amber-500/50' : 'border-slate-700'
                }`}
              />
            </label>

            <label className="space-y-1">
              <span className="text-xs text-slate-300 block">Commission (pips) *</span>
              <input
                type="number"
                min={0}
                max={20}
                step={0.1}
                placeholder="e.g. 0.5"
                value={config.commissionPips ?? ''}
                onChange={(e) =>
                  onConfigChange({
                    ...config,
                    commissionPips: parseNullableInput(e.target.value, true),
                  })
                }
                className={`w-full min-h-[46px] rounded-xl border bg-[#0b1117] px-3 font-mono text-sm tabular-nums text-white placeholder:text-slate-600 focus:border-sky-500 focus:outline-none ${
                  config.commissionPips === null ? 'border-amber-500/50' : 'border-slate-700'
                }`}
              />
            </label>

            <label className="space-y-1">
              <span className="text-xs text-slate-300 block">Minimum Lot *</span>
              <input
                type="number"
                min={0.001}
                max={100}
                step={0.01}
                placeholder="e.g. 0.01"
                value={config.volumeMin ?? ''}
                onChange={(e) =>
                  onConfigChange({
                    ...config,
                    volumeMin: parseNullableInput(e.target.value, false),
                  })
                }
                className={`w-full min-h-[46px] rounded-xl border bg-[#0b1117] px-3 font-mono text-sm tabular-nums text-white placeholder:text-slate-600 focus:border-sky-500 focus:outline-none ${
                  config.volumeMin === null ? 'border-amber-500/50' : 'border-slate-700'
                }`}
              />
            </label>

            <label className="space-y-1">
              <span className="text-xs text-slate-300 block">Lot Step *</span>
              <input
                type="number"
                min={0.001}
                max={10}
                step={0.01}
                placeholder="e.g. 0.01"
                value={config.volumeStep ?? ''}
                onChange={(e) =>
                  onConfigChange({
                    ...config,
                    volumeStep: parseNullableInput(e.target.value, false),
                  })
                }
                className={`w-full min-h-[46px] rounded-xl border bg-[#0b1117] px-3 font-mono text-sm tabular-nums text-white placeholder:text-slate-600 focus:border-sky-500 focus:outline-none ${
                  config.volumeStep === null ? 'border-amber-500/50' : 'border-slate-700'
                }`}
              />
            </label>
          </div>
        </div>

        {calculation && calculation.costPctOfStop > 10 && !calculation.skip && (
          <p className="text-xs text-amber-300">
            Heads up: trading costs ({calculation.costPips.toFixed(1)}p) are {calculation.costPctOfStop.toFixed(1)}% of your stop, above the 10% safety rule.
          </p>
        )}
      </div>

      {/* Safety Limits Card */}
      <div className="rounded-2xl border border-slate-800 bg-[#111822] p-5 space-y-3">
        <h3 className="text-sm font-semibold text-slate-100">Safety Limits</h3>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-sm">
          {limits.map((item) => (
            <div key={item.label}>
              <div className="text-xs text-slate-400">{item.label}</div>
              <div
                className={`font-mono font-semibold tabular-nums mt-0.5 ${
                  item.hit ? 'text-rose-400' : 'text-slate-100'
                }`}
              >
                {item.value}
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
