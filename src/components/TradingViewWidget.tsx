import { useEffect, useRef } from 'react';
import type { AnalyzeInterval } from '../../shared/marketCatalog.ts';

interface Props {
  tvWidgetSymbol: string;
  displaySymbol: string;
  interval: AnalyzeInterval;
}

function mapIntervalToTradingView(interval: AnalyzeInterval): string {
  switch (interval) {
    case '5min':
      return '5';
    case '15min':
      return '15';
    case '1h':
      return '60';
    case '1day':
      return 'D';
    default:
      return '15';
  }
}

/**
 * Embeds TradingView's official free Advanced Real-Time Chart widget.
 */
export function TradingViewWidget({ tvWidgetSymbol, displaySymbol, interval }: Props) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const tvInterval = mapIntervalToTradingView(interval);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    // Clear previous embed cleanly whenever symbol or interval changes
    host.innerHTML = '';

    const widgetContainer = document.createElement('div');
    widgetContainer.className = 'tradingview-widget-container__widget';
    widgetContainer.style.height = '100%';
    widgetContainer.style.width = '100%';
    host.appendChild(widgetContainer);

    const script = document.createElement('script');
    script.src = 'https://s3.tradingview.com/external-embedding/embed-widget-advanced-chart.js';
    script.type = 'text/javascript';
    script.async = true;
    script.innerHTML = JSON.stringify({
      autosize: true,
      symbol: tvWidgetSymbol,
      interval: tvInterval,
      timezone: 'America/Halifax',
      theme: 'dark',
      style: '1',
      locale: 'en',
      backgroundColor: 'rgba(11, 17, 23, 1)',
      gridColor: 'rgba(30, 41, 59, 0.55)',
      allow_symbol_change: true,
      calendar: false,
      hide_top_toolbar: false,
      hide_legend: false,
      save_image: false,
      support_host: 'https://www.tradingview.com',
    });

    host.appendChild(script);

    return () => {
      host.innerHTML = '';
    };
  }, [tvWidgetSymbol, tvInterval]);

  return (
    <div className="space-y-1.5">
      <div className="w-full h-[380px] sm:h-[420px] rounded-xl border border-slate-800 bg-[#0b1117] overflow-hidden relative">
        <div
          ref={hostRef}
          className="tradingview-widget-container w-full h-full"
          aria-label={`TradingView real-time chart for ${displaySymbol}`}
        />
      </div>
      <p className="text-[11px] text-slate-400 px-0.5 leading-snug">
        Real-time TradingView Chart ({tvWidgetSymbol}) — powered directly by TradingView with no API limits.
      </p>
    </div>
  );
}
