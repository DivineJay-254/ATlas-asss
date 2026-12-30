import { useEffect, useRef, useState } from 'react';
import { ArrowUpRight } from 'lucide-react';

interface Props {
  feedMode?: 'all_symbols' | 'market';
  market?: 'forex' | 'crypto' | 'stock' | 'bond' | 'index' | 'futures';
}

/**
 * Embeds TradingView's official real-time Top Stories / Breaking News timeline widget.
 * Updates directly from TradingView with zero API rate limits.
 */
export function TradingViewNewsTimeline({
  feedMode = 'market',
  market = 'forex',
}: Props) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [scriptFailed, setScriptFailed] = useState(false);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    setScriptFailed(false);
    host.innerHTML = '';

    const widgetContainer = document.createElement('div');
    widgetContainer.className = 'tradingview-widget-container__widget';
    widgetContainer.style.width = '100%';
    widgetContainer.style.height = '480px';
    host.appendChild(widgetContainer);

    const script = document.createElement('script');
    script.src = 'https://s3.tradingview.com/external-embedding/embed-widget-timeline.js';
    script.type = 'text/javascript';
    script.async = true;
    script.onerror = () => setScriptFailed(true);
    script.innerHTML = JSON.stringify({
      feedMode,
      market,
      isTransparent: false,
      displayMode: 'regular',
      width: '100%',
      height: 480,
      colorTheme: 'dark',
      locale: 'en',
    });

    host.appendChild(script);
    return () => {
      host.innerHTML = '';
    };
  }, [feedMode, market]);

  if (scriptFailed) {
    return (
      <div className="rounded-2xl border border-amber-500/40 bg-[#111822] p-5 flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-amber-200">
          TradingView live news widget was blocked by a browser extension or network rule.
        </p>
        <a
          href="https://www.tradingview.com/news/"
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 min-h-[36px] px-3 rounded-lg bg-sky-500 text-slate-950 text-xs font-semibold hover:bg-sky-400"
        >
          <span>Open TradingView News</span>
          <ArrowUpRight className="w-3.5 h-3.5" />
        </a>
      </div>
    );
  }

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between text-xs text-slate-400 px-1">
        <span>Live TradingView Breaking News Stream</span>
        <span>Real-time updates · No API limits</span>
      </div>
      <div className="w-full h-[480px] rounded-2xl border border-slate-800 bg-[#131722] overflow-hidden">
        <div
          ref={hostRef}
          className="tradingview-widget-container w-full h-full"
          aria-label="TradingView live breaking news timeline"
        />
      </div>
    </div>
  );
}
