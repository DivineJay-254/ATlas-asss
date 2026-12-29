import { useMemo, useState } from 'react';
import { formatHalifaxTime, formatPrice } from '../../shared/time.ts';
import type { Candle, GoldEvaluation, SignalEvaluation } from '../../shared/types.ts';

interface Props {
  candles: Candle[];
  evaluation: SignalEvaluation | GoldEvaluation;
  spotPrice?: number | null;
}

export function CandlestickChart({ candles, evaluation, spotPrice = null }: Props) {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const isGold = 'market' in evaluation && evaluation.market === 'XAUUSD';
  const digits = isGold ? 2 : 5;
  const pairCode = isGold ? 'XAU/USD' : 'EUR/USD';
  const paperTestOnly = isGold && evaluation.paperTestOnly;

  const closedCandles = useMemo(
    () => candles.filter((c) => c.closed).slice(-48),
    [candles],
  );

  const isUnavailable = evaluation.dataStatus === 'UNAVAILABLE';
  const signal = !isUnavailable ? evaluation.activeSignal : null;

  const geometry = useMemo(() => {
    if (closedCandles.length === 0 || isUnavailable) return null;

    const width = 880;
    const height = 340;
    const padLeft = 14;
    const padRight = 76;
    const padTop = 20;
    const padBottom = 32;
    const chartW = width - padLeft - padRight;
    const chartH = height - padTop - padBottom;

    let minPrice = Math.min(...closedCandles.map((c) => c.low));
    let maxPrice = Math.max(...closedCandles.map((c) => c.high));

    const nearPad = isGold ? Math.max(8, (maxPrice - minPrice) * 0.45) : 0.004;
    const lvlPad = isGold ? Math.max(6, (maxPrice - minPrice) * 0.35) : 0.0025;
    const maxTargetSpan = isGold ? Math.max(25, (maxPrice - minPrice) * 2.5) : 0.0065;

    if (
      spotPrice !== null &&
      spotPrice >= minPrice - nearPad &&
      spotPrice <= maxPrice + nearPad
    ) {
      minPrice = Math.min(minPrice, spotPrice);
      maxPrice = Math.max(maxPrice, spotPrice);
    }

    for (const lvl of evaluation.liquidityLevels) {
      if (lvl.price >= minPrice - lvlPad && lvl.price <= maxPrice + lvlPad) {
        minPrice = Math.min(minPrice, lvl.price);
        maxPrice = Math.max(maxPrice, lvl.price);
      }
    }

    if (signal) {
      minPrice = Math.min(minPrice, signal.stop, signal.entry);
      maxPrice = Math.max(maxPrice, signal.entry);
      const targetSpan = Math.abs(signal.target - signal.entry);
      if (targetSpan <= maxTargetSpan) {
        maxPrice = Math.max(maxPrice, signal.target);
        minPrice = Math.min(minPrice, signal.target);
      }
    }

    const span = Math.max(isGold ? 0.5 : 0.0005, maxPrice - minPrice);
    const padPrice = span * 0.1;
    const yMin = minPrice - padPrice;
    const yMax = maxPrice + padPrice;
    const yRange = yMax - yMin;

    const priceToY = (p: number) =>
      padTop + ((yMax - p) / yRange) * chartH;

    const stepX = chartW / Math.max(1, closedCandles.length);
    const candleBodyW = Math.max(3, Math.min(11, stepX * 0.62));
    const idxToX = (idx: number) => padLeft + idx * stepX + stepX / 2;

    const ticks: number[] = [];
    const tickCount = 5;
    for (let i = 0; i <= tickCount; i += 1) {
      ticks.push(yMin + (yRange * i) / tickCount);
    }

    return {
      width,
      height,
      padLeft,
      padRight,
      padTop,
      padBottom,
      chartW,
      chartH,
      yMin,
      yMax,
      priceToY,
      idxToX,
      candleBodyW,
      stepX,
      ticks,
    };
  }, [closedCandles, evaluation.liquidityLevels, isUnavailable, signal, spotPrice]);

  if (isUnavailable || !geometry) {
    return (
      <section className="rounded-xl border border-slate-800 bg-[#111822] p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-4 border-b border-slate-800">
          <h2 className="text-base font-semibold text-slate-100">
            5M Price Chart & Levels
          </h2>
          <span className="text-xs font-mono text-slate-400">
            {pairCode} · {evaluation.priceLabel}
            {paperTestOnly ? ' · PAPER TEST ONLY' : ''}
          </span>
        </div>
        <div className="h-[240px] flex flex-col items-center justify-center text-center gap-2">
          <p className="text-sm font-semibold text-rose-400">
            DATA UNAVAILABLE
          </p>
          <p className="text-xs text-slate-400 max-w-sm">
            Active signal overlays and price levels are hidden until both fresh closed 5M prices and the economic calendar are available.
          </p>
        </div>
      </section>
    );
  }

  const activeCandle =
    hoveredIdx !== null && closedCandles[hoveredIdx]
      ? closedCandles[hoveredIdx]
      : closedCandles[closedCandles.length - 1];

  const timeToIndex = (timeMs: number): number => {
    const exact = closedCandles.findIndex((c) => c.time === timeMs);
    if (exact >= 0) return exact;
    return closedCandles.findIndex((c) => c.time >= timeMs);
  };

  const targetOutOfRange =
    signal && (signal.target > geometry.yMax || signal.target < geometry.yMin);

  return (
    <section className="rounded-xl border border-slate-800 bg-[#111822] p-4 sm:p-5 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-800">
        <div>
          <h2 className="text-base font-semibold text-slate-100">
            5M Price Chart & Levels
          </h2>
          <p className="text-xs text-slate-400 mt-0.5">
            {pairCode} · {evaluation.dataSource} · Closed candles only · {evaluation.priceLabel}
            {paperTestOnly ? ' · PAPER TEST ONLY' : ''}
          </p>
        </div>
        <div className="font-mono text-xs tabular-nums text-slate-300 flex flex-wrap items-center gap-x-3 gap-y-1">
          <span>{formatHalifaxTime(activeCandle.time)}</span>
          <span>O {formatPrice(activeCandle.open, digits)}</span>
          <span>H {formatPrice(activeCandle.high, digits)}</span>
          <span>L {formatPrice(activeCandle.low, digits)}</span>
          <span>C {formatPrice(activeCandle.close, digits)}</span>
        </div>
      </div>

      <div className="relative w-full overflow-x-auto">
        <svg
          viewBox={`0 0 ${geometry.width} ${geometry.height}`}
          className="w-full min-w-[540px] h-auto select-none block"
          onMouseLeave={() => setHoveredIdx(null)}
          role="img"
          aria-label="EUR/USD 5-minute candlestick chart with liquidity levels and active signal zones"
        >
          {geometry.ticks.map((tick) => {
            const y = geometry.priceToY(tick);
            return (
              <g key={tick}>
                <line
                  x1={geometry.padLeft}
                  x2={geometry.width - geometry.padRight}
                  y1={y}
                  y2={y}
                  stroke="#1e293b"
                  strokeWidth={1}
                />
                <text
                  x={geometry.width - geometry.padRight + 6}
                  y={y + 4}
                  fill="#94a3b8"
                  fontSize="10.5"
                  fontFamily="IBM Plex Mono, monospace"
                >
                  {formatPrice(tick, digits)}
                </text>
              </g>
            );
          })}

          {evaluation.liquidityLevels.map((lvl) => {
            if (lvl.price < geometry.yMin || lvl.price > geometry.yMax) return null;
            const y = geometry.priceToY(lvl.price);
            const isAsian = lvl.kind.startsWith('ASIAN');
            const color = isAsian ? '#38bdf8' : '#64748b';
            return (
              <g key={`${lvl.kind}-${lvl.time}`}>
                <line
                  x1={geometry.padLeft}
                  x2={geometry.width - geometry.padRight}
                  y1={y}
                  y2={y}
                  stroke={color}
                  strokeWidth={1}
                  strokeDasharray="4 4"
                  opacity={0.7}
                />
                <text
                  x={geometry.padLeft + 4}
                  y={y - 4}
                  fill={color}
                  fontSize="10"
                  fontFamily="IBM Plex Mono, monospace"
                >
                  {lvl.kind.replace('_', ' ')} {formatPrice(lvl.price, digits)}
                </text>
              </g>
            );
          })}

          {signal && (() => {
            const startIdx = Math.max(0, timeToIndex(signal.fvg.startTime));
            const x1 = geometry.idxToX(startIdx) - geometry.candleBodyW / 2;
            const x2 = geometry.width - geometry.padRight;
            const yTop = geometry.priceToY(Math.max(signal.fvg.lower, signal.fvg.upper));
            const yBot = geometry.priceToY(Math.min(signal.fvg.lower, signal.fvg.upper));
            return (
              <rect
                x={x1}
                y={yTop}
                width={Math.max(10, x2 - x1)}
                height={Math.max(3, yBot - yTop)}
                fill={signal.direction === 'BUY' ? '#10b981' : '#f43f5e'}
                opacity={0.14}
              />
            );
          })()}

          {signal && (
            <g>
              <line
                x1={geometry.padLeft}
                x2={geometry.width - geometry.padRight}
                y1={geometry.priceToY(signal.entry)}
                y2={geometry.priceToY(signal.entry)}
                stroke="#38bdf8"
                strokeWidth={1.6}
              />
              <rect
                x={geometry.width - geometry.padRight + 1}
                y={geometry.priceToY(signal.entry) - 9}
                width={73}
                height={18}
                rx={3}
                fill="#0284c7"
              />
              <text
                x={geometry.width - geometry.padRight + 5}
                y={geometry.priceToY(signal.entry) + 4}
                fill="#f8fafc"
                fontSize="10"
                fontFamily="IBM Plex Mono, monospace"
                fontWeight="600"
              >
                E {formatPrice(signal.entry, digits)}
              </text>

              <line
                x1={geometry.padLeft}
                x2={geometry.width - geometry.padRight}
                y1={geometry.priceToY(signal.stop)}
                y2={geometry.priceToY(signal.stop)}
                stroke="#f43f5e"
                strokeWidth={1.4}
                strokeDasharray="6 3"
              />
              <rect
                x={geometry.width - geometry.padRight + 1}
                y={geometry.priceToY(signal.stop) - 9}
                width={73}
                height={18}
                rx={3}
                fill="#be123c"
              />
              <text
                x={geometry.width - geometry.padRight + 5}
                y={geometry.priceToY(signal.stop) + 4}
                fill="#f8fafc"
                fontSize="10"
                fontFamily="IBM Plex Mono, monospace"
                fontWeight="600"
              >
                S {formatPrice(signal.stop, digits)}
              </text>

              {!targetOutOfRange && (
                <>
                  <line
                    x1={geometry.padLeft}
                    x2={geometry.width - geometry.padRight}
                    y1={geometry.priceToY(signal.target)}
                    y2={geometry.priceToY(signal.target)}
                    stroke="#10b981"
                    strokeWidth={1.5}
                    strokeDasharray="6 3"
                  />
                  <rect
                    x={geometry.width - geometry.padRight + 1}
                    y={geometry.priceToY(signal.target) - 9}
                    width={73}
                    height={18}
                    rx={3}
                    fill="#047857"
                  />
                  <text
                    x={geometry.width - geometry.padRight + 5}
                    y={geometry.priceToY(signal.target) + 4}
                    fill="#f8fafc"
                    fontSize="10"
                    fontFamily="IBM Plex Mono, monospace"
                    fontWeight="600"
                  >
                    T {formatPrice(signal.target, digits)}
                  </text>
                </>
              )}
            </g>
          )}

          {closedCandles.map((candle, idx) => {
            const x = geometry.idxToX(idx);
            const bullish = candle.close >= candle.open;
            const color = bullish ? '#10b981' : '#f43f5e';
            const yHigh = geometry.priceToY(candle.high);
            const yLow = geometry.priceToY(candle.low);
            const yOpen = geometry.priceToY(candle.open);
            const yClose = geometry.priceToY(candle.close);
            const bodyTop = Math.min(yOpen, yClose);
            const bodyHeight = Math.max(1.5, Math.abs(yClose - yOpen));
            const isHovered = hoveredIdx === idx;

            return (
              <g
                key={candle.time}
                onMouseEnter={() => setHoveredIdx(idx)}
                onTouchStart={() => setHoveredIdx(idx)}
                className="cursor-crosshair"
              >
                <rect
                  x={x - geometry.stepX / 2}
                  y={geometry.padTop}
                  width={geometry.stepX}
                  height={geometry.chartH}
                  fill={isHovered ? '#1e293b' : 'transparent'}
                  opacity={isHovered ? 0.45 : 0}
                />
                <line
                  x1={x}
                  x2={x}
                  y1={yHigh}
                  y2={yLow}
                  stroke={color}
                  strokeWidth={1.3}
                />
                <rect
                  x={x - geometry.candleBodyW / 2}
                  y={bodyTop}
                  width={geometry.candleBodyW}
                  height={bodyHeight}
                  fill={color}
                  rx={1}
                />
              </g>
            );
          })}

          {spotPrice !== null && spotPrice >= geometry.yMin && spotPrice <= geometry.yMax && (() => {
            const ySpot = geometry.priceToY(spotPrice);
            return (
              <g>
                <line
                  x1={geometry.padLeft}
                  x2={geometry.width - geometry.padRight}
                  y1={ySpot}
                  y2={ySpot}
                  stroke="#e2e8f0"
                  strokeWidth={1}
                  strokeDasharray="2 3"
                  opacity={0.8}
                />
                <rect
                  x={geometry.width - geometry.padRight + 1}
                  y={ySpot - 8}
                  width={73}
                  height={16}
                  rx={3}
                  fill="#334155"
                />
                <text
                  x={geometry.width - geometry.padRight + 5}
                  y={ySpot + 3.5}
                  fill="#f8fafc"
                  fontSize="9.5"
                  fontFamily="IBM Plex Mono, monospace"
                  fontWeight="600"
                >
                  {formatPrice(spotPrice, digits)}
                </text>
              </g>
            );
          })()}

          {signal && (() => {
            const swIdx = timeToIndex(signal.sweep.sweepTime);
            if (swIdx < 0) return null;
            const x = geometry.idxToX(swIdx);
            const y = geometry.priceToY(signal.sweep.sweepPrice);
            return (
              <g>
                <circle cx={x} cy={y} r={4} fill="#f59e0b" />
                <text
                  x={x}
                  y={signal.direction === 'BUY' ? y + 14 : y - 8}
                  textAnchor="middle"
                  fill="#fbbf24"
                  fontSize="9.5"
                  fontFamily="IBM Plex Mono, monospace"
                >
                  SWEEP
                </text>
              </g>
            );
          })()}

          {[0, Math.floor(closedCandles.length / 3), Math.floor((closedCandles.length * 2) / 3), closedCandles.length - 1].map((idx) => {
            const candle = closedCandles[idx];
            if (!candle) return null;
            return (
              <text
                key={`t-${candle.time}`}
                x={geometry.idxToX(idx)}
                y={geometry.height - 10}
                textAnchor="middle"
                fill="#94a3b8"
                fontSize="10"
                fontFamily="IBM Plex Mono, monospace"
              >
                {formatHalifaxTime(candle.time)}
              </text>
            );
          })}
        </svg>
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-400 pt-1">
        <span>Bullish: emerald</span>
        <span aria-hidden="true">·</span>
        <span>Bearish: rose</span>
        {signal && (
          <>
            <span aria-hidden="true">·</span>
            <span className="font-mono text-sky-400">
              Entry {formatPrice(signal.entry, digits)}
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-mono text-rose-400">
              Stop {formatPrice(signal.stop, digits)}
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-mono text-emerald-400">
              Target {formatPrice(signal.target, digits)} ({signal.targetLabel})
              {targetOutOfRange ? ' · off-scale' : ''}
            </span>
          </>
        )}
      </div>
    </section>
  );
}
