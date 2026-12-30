import { useEffect, useRef, useState } from 'react';
import { ArrowUpRight } from 'lucide-react';
import { type AnalyzeInterval, buildTradingViewUrl } from '../../shared/marketCatalog.ts';

interface Props {
  tvWidgetSymbol: string;
  displaySymbol: string;
  interval: AnalyzeInterval;
  height?: number;
}

function mapIntervalToTvTa(interval: AnalyzeInterval): string {
  switch (interval) {
    case '5min':
      return '5m';
    case '15min':
      return '15m';
    case '1h':
      return '1h';
    case '1day':
      return '1D';
    default:
      return '15m';
  }
}

/**
 * Embeds TradingView's official real-time Technical Analysis gauge widget
 * (Strong Sell / Sell / Neutral / Buy / Strong Buy across oscillators & moving averages).
 */
export function TradingViewTechnicalAnalysis({
  tvWidgetSymbol,
  displaySymbol,
  interval,
  height = 435,
}: Props) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [scriptFailed, setScriptFailed] = useState(false);
  const tvInterval = mapIntervalToTvTa(interval);
  const safeHeight = Math.max(410, height);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    setScriptFailed(false);
    host.innerHTML = '';

    const widgetContainer = document.createElement('div');
    widgetContainer.className = 'tradingview-widget-container__widget';
    widgetContainer.style.width = '100%';
    widgetContainer.style.height = `${safeHeight}px`;
    host.appendChild(widgetContainer);

    const script = document.createElement('script');
    script.src = 'https://s3.tradingview.com/external-embedding/embed-widget-technical-analysis.js';
    script.type = 'text/javascript';
    script.async = true;
    script.onerror = () => setScriptFailed(true);
    script.innerHTML = JSON.stringify({
      interval: tvInterval,
      width: '100%',
      isTransparent: false,
      height: safeHeight,
      symbol: tvWidgetSymbol,
      showIntervalTabs: true,
      displayMode: 'single',
      locale: 'en',
      colorTheme: 'dark',
    });

    host.appendChild(script);
    return () => {
      host.innerHTML = '';
    };
  }, [tvWidgetSymbol, tvInterval, safeHeight]);

  if (scriptFailed) {
    return (
      <div
        className="w-full rounded-xl border border-amber-500/40 bg-[#111822] p-5 flex flex-col items-center justify-center text-center gap-3"
        style={{ height: safeHeight }}
      >
        <p className="text-sm font-semibold text-amber-300">
          TradingView widget blocked in this browser
        </p>
        <p className="text-xs text-slate-400 max-w-xs leading-relaxed">
          An ad-blocker, privacy extension, or network rule prevented s3.tradingview.com from loading.
        </p>
        <a
          href={`${buildTradingViewUrl(displaySymbol)}technicals/`}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 rounded-lg bg-sky-500 text-slate-950 text-xs font-semibold hover:bg-sky-400"
        >
          <span>Open {displaySymbol} Technicals</span>
          <ArrowUpRight className="w-3.5 h-3.5" />
        </a>
      </div>
    );
  }

  return (
    <div
      className="w-full rounded-xl border border-slate-800 bg-[#131722] overflow-hidden"
      style={{ height: safeHeight }}
    >
      <div
        ref={hostRef}
        className="tradingview-widget-container w-full h-full"
        aria-label={`TradingView technical analysis signal gauge for ${displaySymbol}`}
      />
    </div>
  );
}
