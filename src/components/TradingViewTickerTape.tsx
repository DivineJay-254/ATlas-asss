import { useEffect, useRef } from 'react';

const TICKER_SYMBOLS = [
  { proName: 'FX:EURUSD', title: 'EUR/USD' },
  { proName: 'TVC:GOLD', title: 'XAU/USD' },
  { proName: 'FX:GBPUSD', title: 'GBP/USD' },
  { proName: 'FX:USDJPY', title: 'USD/JPY' },
  { proName: 'FX:USDCAD', title: 'USD/CAD' },
  { proName: 'COINBASE:BTCUSD', title: 'BTC/USD' },
  { proName: 'COINBASE:ETHUSD', title: 'ETH/USD' },
  { proName: 'AMEX:SPY', title: 'SPY' },
  { proName: 'NASDAQ:QQQ', title: 'QQQ' },
  { proName: 'NASDAQ:AAPL', title: 'AAPL' },
  { proName: 'NASDAQ:NVDA', title: 'NVDA' },
];

export function TradingViewTickerTape() {
  const hostRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    host.innerHTML = '';

    const widgetContainer = document.createElement('div');
    widgetContainer.className = 'tradingview-widget-container__widget';
    host.appendChild(widgetContainer);

    const script = document.createElement('script');
    script.src = 'https://s3.tradingview.com/external-embedding/embed-widget-ticker-tape.js';
    script.type = 'text/javascript';
    script.async = true;
    script.innerHTML = JSON.stringify({
      symbols: TICKER_SYMBOLS,
      showSymbolLogo: true,
      isTransparent: false,
      displayMode: 'adaptive',
      colorTheme: 'dark',
      locale: 'en',
    });

    host.appendChild(script);
    return () => {
      host.innerHTML = '';
    };
  }, []);

  return (
    <div
      className="w-full overflow-hidden border-b border-slate-800/70 bg-[#0b1117]"
      aria-label="TradingView live ticker tape"
    >
      <div ref={hostRef} className="tradingview-widget-container w-full min-h-[46px]" />
    </div>
  );
}
