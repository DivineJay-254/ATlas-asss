import { useEffect, useRef } from 'react';

const OVERVIEW_TABS = [
  {
    title: 'Forex',
    symbols: [
      { s: 'FX:EURUSD', d: 'EUR/USD' },
      { s: 'FX:GBPUSD', d: 'GBP/USD' },
      { s: 'FX:USDJPY', d: 'USD/JPY' },
      { s: 'FX:USDCAD', d: 'USD/CAD' },
      { s: 'FX:AUDUSD', d: 'AUD/USD' },
      { s: 'FX:USDCHF', d: 'USD/CHF' },
      { s: 'FX:NZDUSD', d: 'NZD/USD' },
      { s: 'FX:EURGBP', d: 'EUR/GBP' },
      { s: 'FX:EURJPY', d: 'EUR/JPY' },
      { s: 'FX:GBPJPY', d: 'GBP/JPY' },
    ],
  },
  {
    title: 'Commodities',
    symbols: [
      { s: 'TVC:GOLD', d: 'Gold (XAU/USD)' },
      { s: 'TVC:SILVER', d: 'Silver (XAG/USD)' },
      { s: 'AMEX:USO', d: 'Oil ETF (USO)' },
      { s: 'AMEX:UNG', d: 'Nat Gas ETF (UNG)' },
      { s: 'AMEX:CPER', d: 'Copper ETF (CPER)' },
    ],
  },
  {
    title: 'Crypto',
    symbols: [
      { s: 'COINBASE:BTCUSD', d: 'Bitcoin (BTC/USD)' },
      { s: 'COINBASE:ETHUSD', d: 'Ethereum (ETH/USD)' },
      { s: 'COINBASE:SOLUSD', d: 'Solana (SOL/USD)' },
      { s: 'COINBASE:XRPUSD', d: 'XRP (XRP/USD)' },
      { s: 'CRYPTO:BNBUSD', d: 'BNB (BNB/USD)' },
      { s: 'COINBASE:ADAUSD', d: 'Cardano (ADA/USD)' },
    ],
  },
  {
    title: 'Indices',
    symbols: [
      { s: 'AMEX:SPY', d: 'S&P 500 (SPY)' },
      { s: 'NASDAQ:QQQ', d: 'Nasdaq 100 (QQQ)' },
      { s: 'AMEX:DIA', d: 'Dow 30 (DIA)' },
      { s: 'AMEX:IWM', d: 'Russell 2000 (IWM)' },
      { s: 'AMEX:UUP', d: 'US Dollar (UUP)' },
      { s: 'AMEX:EWU', d: 'UK FTSE (EWU)' },
      { s: 'AMEX:EWG', d: 'Germany DAX (EWG)' },
    ],
  },
  {
    title: 'Stocks',
    symbols: [
      { s: 'NASDAQ:AAPL', d: 'Apple (AAPL)' },
      { s: 'NASDAQ:MSFT', d: 'Microsoft (MSFT)' },
      { s: 'NASDAQ:NVDA', d: 'NVIDIA (NVDA)' },
      { s: 'NASDAQ:AMZN', d: 'Amazon (AMZN)' },
      { s: 'NASDAQ:GOOGL', d: 'Alphabet (GOOGL)' },
      { s: 'NASDAQ:META', d: 'Meta (META)' },
      { s: 'NASDAQ:TSLA', d: 'Tesla (TSLA)' },
      { s: 'NASDAQ:AMD', d: 'AMD (AMD)' },
    ],
  },
  {
    title: 'Bonds',
    symbols: [
      { s: 'NASDAQ:TLT', d: '20+ Yr Treasury (TLT)' },
      { s: 'NASDAQ:IEF', d: '7-10 Yr Treasury (IEF)' },
      { s: 'NASDAQ:SHY', d: '1-3 Yr Treasury (SHY)' },
      { s: 'AMEX:HYG', d: 'High Yield (HYG)' },
      { s: 'AMEX:LQD', d: 'Inv Grade (LQD)' },
    ],
  },
];

/**
 * Embeds TradingView's official live Market Overview quotes table across all 6 asset classes.
 */
export function TradingViewMarketOverview() {
  const hostRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    host.innerHTML = '';

    const widgetContainer = document.createElement('div');
    widgetContainer.className = 'tradingview-widget-container__widget';
    widgetContainer.style.width = '100%';
    widgetContainer.style.height = '100%';
    host.appendChild(widgetContainer);

    const script = document.createElement('script');
    script.src = 'https://s3.tradingview.com/external-embedding/embed-widget-market-overview.js';
    script.type = 'text/javascript';
    script.async = true;
    script.innerHTML = JSON.stringify({
      colorTheme: 'dark',
      dateRange: '1D',
      showChart: true,
      locale: 'en',
      width: '100%',
      height: 500,
      largeChartUrl: '',
      isTransparent: false,
      showSymbolLogo: true,
      showFloatingTooltip: false,
      plotLineColorGrowing: 'rgba(16, 185, 129, 1)',
      plotLineColorFalling: 'rgba(244, 63, 94, 1)',
      gridLineColor: 'rgba(30, 41, 59, 0.5)',
      scaleFontColor: 'rgba(148, 163, 184, 1)',
      belowLineFillColorGrowing: 'rgba(16, 185, 129, 0.12)',
      belowLineFillColorFalling: 'rgba(244, 63, 94, 0.12)',
      belowLineFillColorGrowingBottom: 'rgba(16, 185, 129, 0)',
      belowLineFillColorFallingBottom: 'rgba(244, 63, 94, 0)',
      symbolActiveColor: 'rgba(56, 189, 248, 0.15)',
      tabs: OVERVIEW_TABS,
    });

    host.appendChild(script);
    return () => {
      host.innerHTML = '';
    };
  }, []);

  return (
    <div className="w-full h-[500px] sm:h-[520px] rounded-2xl border border-slate-800 bg-[#111822] overflow-hidden p-1">
      <div
        ref={hostRef}
        className="tradingview-widget-container w-full h-full"
        aria-label="TradingView live market quotes overview"
      />
    </div>
  );
}
