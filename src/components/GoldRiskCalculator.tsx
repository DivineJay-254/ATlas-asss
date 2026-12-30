import { useState } from 'react';
import { areGoldBrokerInputsComplete } from '../../shared/goldEngine.ts';
import type { GoldConfig, GoldRiskCalculation, RiskUsageState } from '../../shared/types.ts';

interface Props {
  config: GoldConfig;
  usdcadRate: number | null;
  atr5M: number | null;
  stopDistanceUsdInput: number;
  calculation: GoldRiskCalculation | null;
  usage: RiskUsageState;
  onConfigChange: (next: GoldConfig) => void;
  onStopDistanceChange: (usd: number) => void;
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

function parsePositive(raw: string, fallback: number): number {
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.min(5, n) : fallback;
}

export function GoldRiskCalculator({
  config,
  usdcadRate,
  atr5M,
  stopDistanceUsdInput,
  calculation,
  usage,
  onConfigChange,
  onStopDistanceChange,
  onUsdcadRateChange,
  onSaveSettings,
  onClearBrokerSettings,
}: Props) {
  const [savedNotice, setSavedNotice] = useState(false);

  const brokerComplete = areGoldBrokerInputsComplete(config);

  function handleSave() {
    onSaveSettings();
    setSavedNotice(true);
    setTimeout(() => setSavedNotice(false), 2000);
  }

  const limits = [
    {
      label: 'Trades today (both)',
      value: `${usage.tradesToday} / ${config.maxTradesPerDay}`,
      hit: usage.tradesToday >= config.maxTradesPerDay,
    },
    {
      label: 'Losses in a row (both)',
      value: `${usage.consecutiveLosses} / ${config.maxConsecutiveLosses}`,
      hit: usage.consecutiveLosses >= config.maxConsecutiveLosses,
    },
    {
      label: 'Daily loss (both)',
      value: `${usage.dailyLossPct.toFixed(1)}% / ${config.maxDailyLossPct}%`,
      hit: usage.dailyLossPct >= config.maxDailyLossPct,
    },
    {
      label: 'Weekly loss (both)',
      value: `${usage.weeklyLossPct.toFixed(1)}% / ${config.maxWeeklyLossPct}%`,
      hit: usage.weeklyLossPct >= config.maxWeeklyLossPct,
    },
  ];

  return (
    <section className="space-y-4">
      <div className="rounded-2xl border border-slate-800 bg-[#111822] p-5 sm:p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-slate-800">
          <div>
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
              <span>Recommended Gold Lot Size</span>
              {config.paperTestOnly && (
                <span className="font-semibold text-amber-300">· PAPER TEST ONLY</span>
              )}
            </div>
            <div
              className={`font-mono text-4xl font-bold tabular-nums mt-1 ${
                !brokerComplete || usdcadRate === null || !calculation
                  ? 'text-amber-300'
                  : calculation.skip
                    ? 'text-rose-400'
                    : 'text-emerald-400'
              }`}
            >
              {!brokerComplete || usdcadRate === null
                ? 'WAIT'
                : !calculation || calculation.skip
                  ? 'SKIP'
                  : `${calculation.lots.toFixed(2)} lots`}
            </div>
            <p className="text-sm text-slate-300 mt-1">
              {!brokerComplete
                ? 'Enter all 5 gold broker settings below (contract size, min lot, lot step, spread, commission) to unlock sizing.'
                : usdcadRate === null
                  ? 'Enter the current USD/CAD rate from TradingView or your broker below to convert CAD risk to USD.'
                  : !calculation || calculation.skip
                    ? calculation?.skipReason ?? 'Minimum gold lot exceeds allowed risk.'
                    : `Risking $${calculation.cadRisk.toFixed(2)} CAD ($${calculation.usdRisk.toFixed(2)} USD at ${usdcadRate.toFixed(4)}) including $${calculation.costUsdPerOz.toFixed(2)}/oz costs.`}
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
              {savedNotice ? 'Saved!' : 'Save Gold Settings'}
            </button>
          </div>
        </div>

        {/* Account & Stop Inputs */}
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
              Stop Distance (USD/oz)
            </span>
            <input
              type="number"
              min={0}
              step={0.1}
              value={stopDistanceUsdInput}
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

        {/* Required Gold Broker Specs */}
        <div className="pt-4 border-t border-slate-800 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-slate-100">
                XAU/USD Broker Specs (required — no broker feed)
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                Calculated in USD and converted from CAD risk. Enter all 5 broker fields below.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  onConfigChange({
                    ...config,
                    contractSize: 100,
                    volumeMin: 0.01,
                    volumeStep: 0.01,
                  })
                }
                className="min-h-[32px] px-2.5 rounded-lg border border-amber-500/40 bg-amber-500/10 text-[11px] font-semibold text-amber-300 hover:bg-amber-500/20 transition-colors cursor-pointer whitespace-nowrap"
              >
                Fill Exness Gold Specs (100 oz)
              </button>
              <span className="text-xs font-mono text-slate-400 tabular-nums">
                USD/CAD: {usdcadRate !== null ? usdcadRate.toFixed(4) : 'Not set'}
              </span>
            </div>
          </div>

          <p className="text-[11px] text-slate-400 leading-relaxed">
            Exness XAU/USD guide: contract size is <span className="text-slate-200">100 oz</span>, min lot <span className="text-slate-200">0.01</span>, step <span className="text-slate-200">0.01</span>. Enter your exact live spread (USD/oz) and round-turn commission (Standard/Pro: $0; Raw/Zero: check your Exness contract specs).
          </p>

          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
            <label className="space-y-1">
              <span className="text-xs text-slate-300 block">Contract Size (oz) *</span>
              <input
                type="number"
                min={1}
                step={1}
                placeholder="e.g. 100"
                value={config.contractSize ?? ''}
                onChange={(e) =>
                  onConfigChange({
                    ...config,
                    contractSize: parseNullableInput(e.target.value, false),
                  })
                }
                className={`w-full min-h-[46px] rounded-xl border bg-[#0b1117] px-3 font-mono text-sm tabular-nums text-white placeholder:text-slate-600 focus:border-sky-500 focus:outline-none ${
                  config.contractSize === null ? 'border-amber-500/50' : 'border-slate-700'
                }`}
              />
            </label>

            <label className="space-y-1">
              <span className="text-xs text-slate-300 block">Minimum Lot *</span>
              <input
                type="number"
                min={0.001}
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

            <label className="space-y-1">
              <span className="text-xs text-slate-300 block">Spread (USD/oz) *</span>
              <input
                type="number"
                min={0}
                step={0.05}
                placeholder="e.g. 0.25"
                value={config.spreadUsd ?? ''}
                onChange={(e) =>
                  onConfigChange({
                    ...config,
                    spreadUsd: parseNullableInput(e.target.value, true),
                  })
                }
                className={`w-full min-h-[46px] rounded-xl border bg-[#0b1117] px-3 font-mono text-sm tabular-nums text-white placeholder:text-slate-600 focus:border-sky-500 focus:outline-none ${
                  config.spreadUsd === null ? 'border-amber-500/50' : 'border-slate-700'
                }`}
              />
            </label>

            <label className="space-y-1">
              <span className="text-xs text-slate-300 block">Commission ($/lot) *</span>
              <input
                type="number"
                min={0}
                step={0.5}
                placeholder="e.g. 7.00"
                value={config.commissionUsdPerLot ?? ''}
                onChange={(e) =>
                  onConfigChange({
                    ...config,
                    commissionUsdPerLot: parseNullableInput(e.target.value, true),
                  })
                }
                className={`w-full min-h-[46px] rounded-xl border bg-[#0b1117] px-3 font-mono text-sm tabular-nums text-white placeholder:text-slate-600 focus:border-sky-500 focus:outline-none ${
                  config.commissionUsdPerLot === null ? 'border-amber-500/50' : 'border-slate-700'
                }`}
              />
            </label>
          </div>
        </div>

        {/* Editable ATR(14) Thresholds */}
        <div className="pt-4 border-t border-slate-800 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-slate-100">
                5M ATR({config.atrPeriod}) Thresholds (untested starting values)
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                Editable multipliers replacing pips for XAU/USD.
                {atr5M !== null ? ` Current 5M ATR(${config.atrPeriod}): $${atr5M.toFixed(2)}.` : ' Read current ATR directly on your TradingView chart.'}
              </p>
            </div>

            <label className="inline-flex items-center gap-2 text-xs text-slate-200 cursor-pointer shrink-0">
              <input
                type="checkbox"
                checked={config.paperTestOnly}
                onChange={(e) =>
                  onConfigChange({
                    ...config,
                    paperTestOnly: e.target.checked,
                  })
                }
                className="w-4 h-4 accent-amber-400 cursor-pointer"
              />
              <span>Mark signals “PAPER TEST ONLY”</span>
            </label>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <label className="space-y-1">
              <span className="text-xs text-slate-300 block">Sweep (× ATR)</span>
              <input
                type="number"
                min={0.01}
                max={5}
                step={0.05}
                value={config.sweepAtrMult}
                onChange={(e) =>
                  onConfigChange({
                    ...config,
                    sweepAtrMult: parsePositive(e.target.value, 0.1),
                  })
                }
                className="w-full min-h-[44px] rounded-xl border border-slate-700 bg-[#0b1117] px-3 font-mono text-sm tabular-nums text-white focus:border-sky-500 focus:outline-none"
              />
            </label>

            <label className="space-y-1">
              <span className="text-xs text-slate-300 block">FVG min (× ATR)</span>
              <input
                type="number"
                min={0.01}
                max={5}
                step={0.05}
                value={config.fvgAtrMult}
                onChange={(e) =>
                  onConfigChange({
                    ...config,
                    fvgAtrMult: parsePositive(e.target.value, 0.2),
                  })
                }
                className="w-full min-h-[44px] rounded-xl border border-slate-700 bg-[#0b1117] px-3 font-mono text-sm tabular-nums text-white focus:border-sky-500 focus:outline-none"
              />
            </label>

            <label className="space-y-1">
              <span className="text-xs text-slate-300 block">Stop buffer (× ATR)</span>
              <input
                type="number"
                min={0.01}
                max={5}
                step={0.05}
                value={config.stopAtrMult}
                onChange={(e) =>
                  onConfigChange({
                    ...config,
                    stopAtrMult: parsePositive(e.target.value, 0.25),
                  })
                }
                className="w-full min-h-[44px] rounded-xl border border-slate-700 bg-[#0b1117] px-3 font-mono text-sm tabular-nums text-white focus:border-sky-500 focus:outline-none"
              />
            </label>

            <label className="space-y-1">
              <span className="text-xs text-slate-300 block">Entry slip (× ATR)</span>
              <input
                type="number"
                min={0.01}
                max={5}
                step={0.05}
                value={config.entryToleranceAtrMult}
                onChange={(e) =>
                  onConfigChange({
                    ...config,
                    entryToleranceAtrMult: parsePositive(e.target.value, 0.1),
                  })
                }
                className="w-full min-h-[44px] rounded-xl border border-slate-700 bg-[#0b1117] px-3 font-mono text-sm tabular-nums text-white focus:border-sky-500 focus:outline-none"
              />
            </label>
          </div>
        </div>

        {calculation && calculation.costPctOfStop > 10 && !calculation.skip && (
          <p className="text-xs text-amber-300">
            Heads up: gold costs (${calculation.costUsdPerOz.toFixed(2)}/oz) are {calculation.costPctOfStop.toFixed(1)}% of your stop, above the 10% safety rule.
          </p>
        )}
      </div>

      {/* Combined Safety Limits across BOTH markets */}
      <div className="rounded-2xl border border-slate-800 bg-[#111822] p-5 space-y-3">
        <h3 className="text-sm font-semibold text-slate-100">
          Combined Safety Limits (EUR/USD + XAU/USD)
        </h3>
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
