export type MarketCategory =
  | 'forex'
  | 'commodities'
  | 'crypto'
  | 'indices'
  | 'stocks'
  | 'bonds';

export type AnalyzeInterval = '5min' | '15min' | '1h' | '1day';

export interface CatalogMarket {
  symbol: string; // Standard display symbol (e.g. EUR/USD, AAPL)
  name: string;
  category: MarketCategory;
  digits: number;
  tvUrl: string;
  note?: string;
  autoTracked?: boolean;
}

export const MARKET_CATEGORIES: Array<{ key: MarketCategory | 'all'; label: string }> = [
  { key: 'all', label: 'All' },
  { key: 'forex', label: 'Forex' },
  { key: 'commodities', label: 'Commodities' },
  { key: 'crypto', label: 'Crypto' },
  { key: 'indices', label: 'Indices' },
  { key: 'stocks', label: 'Stocks' },
  { key: 'bonds', label: 'Bonds' },
];

export const TRADINGVIEW_MARKETS_URL = 'https://www.tradingview.com/markets/';

export const MARKET_CATALOG: CatalogMarket[] = [
  // Forex (10)
  {
    symbol: 'EUR/USD',
    name: 'Euro / US Dollar',
    category: 'forex',
    digits: 5,
    tvUrl: 'https://www.tradingview.com/symbols/EURUSD/',
    autoTracked: true,
    note: 'Auto-tracked 5M signal engine',
  },
  {
    symbol: 'GBP/USD',
    name: 'British Pound / US Dollar',
    category: 'forex',
    digits: 5,
    tvUrl: 'https://www.tradingview.com/symbols/GBPUSD/',
  },
  {
    symbol: 'USD/JPY',
    name: 'US Dollar / Japanese Yen',
    category: 'forex',
    digits: 3,
    tvUrl: 'https://www.tradingview.com/symbols/USDJPY/',
  },
  {
    symbol: 'USD/CAD',
    name: 'US Dollar / Canadian Dollar',
    category: 'forex',
    digits: 5,
    tvUrl: 'https://www.tradingview.com/symbols/USDCAD/',
    note: 'Also used hourly for CAD risk sizing',
  },
  {
    symbol: 'AUD/USD',
    name: 'Australian Dollar / US Dollar',
    category: 'forex',
    digits: 5,
    tvUrl: 'https://www.tradingview.com/symbols/AUDUSD/',
  },
  {
    symbol: 'USD/CHF',
    name: 'US Dollar / Swiss Franc',
    category: 'forex',
    digits: 5,
    tvUrl: 'https://www.tradingview.com/symbols/USDCHF/',
  },
  {
    symbol: 'NZD/USD',
    name: 'New Zealand Dollar / US Dollar',
    category: 'forex',
    digits: 5,
    tvUrl: 'https://www.tradingview.com/symbols/NZDUSD/',
  },
  {
    symbol: 'EUR/GBP',
    name: 'Euro / British Pound',
    category: 'forex',
    digits: 5,
    tvUrl: 'https://www.tradingview.com/symbols/EURGBP/',
  },
  {
    symbol: 'EUR/JPY',
    name: 'Euro / Japanese Yen',
    category: 'forex',
    digits: 3,
    tvUrl: 'https://www.tradingview.com/symbols/EURJPY/',
  },
  {
    symbol: 'GBP/JPY',
    name: 'British Pound / Japanese Yen',
    category: 'forex',
    digits: 3,
    tvUrl: 'https://www.tradingview.com/symbols/GBPJPY/',
  },

  // Commodities (5)
  {
    symbol: 'XAU/USD',
    name: 'Gold Spot / US Dollar',
    category: 'commodities',
    digits: 2,
    tvUrl: 'https://www.tradingview.com/symbols/XAUUSD/',
    autoTracked: true,
    note: 'Auto-tracked 5M paper signal engine',
  },
  {
    symbol: 'XAG/USD',
    name: 'Silver Spot / US Dollar',
    category: 'commodities',
    digits: 3,
    tvUrl: 'https://www.tradingview.com/symbols/XAGUSD/',
  },
  {
    symbol: 'USO',
    name: 'US Oil Fund ETF (WTI proxy)',
    category: 'commodities',
    digits: 2,
    tvUrl: 'https://www.tradingview.com/symbols/AMEX-USO/',
    note: 'ETF proxy for crude oil',
  },
  {
    symbol: 'UNG',
    name: 'US Natural Gas Fund ETF',
    category: 'commodities',
    digits: 2,
    tvUrl: 'https://www.tradingview.com/symbols/AMEX-UNG/',
    note: 'ETF proxy for natural gas',
  },
  {
    symbol: 'CPER',
    name: 'US Copper Index Fund ETF',
    category: 'commodities',
    digits: 2,
    tvUrl: 'https://www.tradingview.com/symbols/AMEX-CPER/',
    note: 'ETF proxy for copper futures',
  },

  // Crypto (6)
  {
    symbol: 'BTC/USD',
    name: 'Bitcoin / US Dollar',
    category: 'crypto',
    digits: 2,
    tvUrl: 'https://www.tradingview.com/symbols/BTCUSD/',
  },
  {
    symbol: 'ETH/USD',
    name: 'Ethereum / US Dollar',
    category: 'crypto',
    digits: 2,
    tvUrl: 'https://www.tradingview.com/symbols/ETHUSD/',
  },
  {
    symbol: 'SOL/USD',
    name: 'Solana / US Dollar',
    category: 'crypto',
    digits: 2,
    tvUrl: 'https://www.tradingview.com/symbols/SOLUSD/',
  },
  {
    symbol: 'XRP/USD',
    name: 'XRP / US Dollar',
    category: 'crypto',
    digits: 4,
    tvUrl: 'https://www.tradingview.com/symbols/XRPUSD/',
  },
  {
    symbol: 'BNB/USD',
    name: 'BNB / US Dollar',
    category: 'crypto',
    digits: 2,
    tvUrl: 'https://www.tradingview.com/symbols/BNBUSD/',
  },
  {
    symbol: 'ADA/USD',
    name: 'Cardano / US Dollar',
    category: 'crypto',
    digits: 4,
    tvUrl: 'https://www.tradingview.com/symbols/ADAUSD/',
  },

  // Indices via ETF benchmarks (7)
  {
    symbol: 'SPY',
    name: 'S&P 500 ETF (SPY)',
    category: 'indices',
    digits: 2,
    tvUrl: 'https://www.tradingview.com/symbols/AMEX-SPY/',
    note: 'Liquid benchmark proxy for S&P 500',
  },
  {
    symbol: 'QQQ',
    name: 'Nasdaq 100 ETF (QQQ)',
    category: 'indices',
    digits: 2,
    tvUrl: 'https://www.tradingview.com/symbols/NASDAQ-QQQ/',
    note: 'Liquid benchmark proxy for Nasdaq 100',
  },
  {
    symbol: 'DIA',
    name: 'Dow Jones Industrial ETF (DIA)',
    category: 'indices',
    digits: 2,
    tvUrl: 'https://www.tradingview.com/symbols/AMEX-DIA/',
    note: 'Benchmark proxy for Dow 30',
  },
  {
    symbol: 'IWM',
    name: 'Russell 2000 ETF (IWM)',
    category: 'indices',
    digits: 2,
    tvUrl: 'https://www.tradingview.com/symbols/AMEX-IWM/',
    note: 'Benchmark proxy for US small caps',
  },
  {
    symbol: 'UUP',
    name: 'US Dollar Index ETF (DXY proxy)',
    category: 'indices',
    digits: 2,
    tvUrl: 'https://www.tradingview.com/symbols/AMEX-UUP/',
    note: 'Useful for EUR/USD and gold correlation',
  },
  {
    symbol: 'EWU',
    name: 'UK Equities ETF (FTSE proxy)',
    category: 'indices',
    digits: 2,
    tvUrl: 'https://www.tradingview.com/symbols/AMEX-EWU/',
  },
  {
    symbol: 'EWG',
    name: 'Germany Equities ETF (DAX proxy)',
    category: 'indices',
    digits: 2,
    tvUrl: 'https://www.tradingview.com/symbols/AMEX-EWG/',
  },

  // Stocks (8)
  {
    symbol: 'AAPL',
    name: 'Apple Inc.',
    category: 'stocks',
    digits: 2,
    tvUrl: 'https://www.tradingview.com/symbols/NASDAQ-AAPL/',
  },
  {
    symbol: 'MSFT',
    name: 'Microsoft Corp.',
    category: 'stocks',
    digits: 2,
    tvUrl: 'https://www.tradingview.com/symbols/NASDAQ-MSFT/',
  },
  {
    symbol: 'NVDA',
    name: 'NVIDIA Corp.',
    category: 'stocks',
    digits: 2,
    tvUrl: 'https://www.tradingview.com/symbols/NASDAQ-NVDA/',
  },
  {
    symbol: 'AMZN',
    name: 'Amazon.com Inc.',
    category: 'stocks',
    digits: 2,
    tvUrl: 'https://www.tradingview.com/symbols/NASDAQ-AMZN/',
  },
  {
    symbol: 'GOOGL',
    name: 'Alphabet Inc.',
    category: 'stocks',
    digits: 2,
    tvUrl: 'https://www.tradingview.com/symbols/NASDAQ-GOOGL/',
  },
  {
    symbol: 'META',
    name: 'Meta Platforms Inc.',
    category: 'stocks',
    digits: 2,
    tvUrl: 'https://www.tradingview.com/symbols/NASDAQ-META/',
  },
  {
    symbol: 'TSLA',
    name: 'Tesla Inc.',
    category: 'stocks',
    digits: 2,
    tvUrl: 'https://www.tradingview.com/symbols/NASDAQ-TSLA/',
  },
  {
    symbol: 'AMD',
    name: 'Advanced Micro Devices',
    category: 'stocks',
    digits: 2,
    tvUrl: 'https://www.tradingview.com/symbols/NASDAQ-AMD/',
  },

  // Bonds via Treasury & Credit ETFs (5)
  {
    symbol: 'TLT',
    name: '20+ Year US Treasury Bond ETF',
    category: 'bonds',
    digits: 2,
    tvUrl: 'https://www.tradingview.com/symbols/NASDAQ-TLT/',
    note: 'Moves opposite long-term US yields',
  },
  {
    symbol: 'IEF',
    name: '7–10 Year US Treasury ETF',
    category: 'bonds',
    digits: 2,
    tvUrl: 'https://www.tradingview.com/symbols/NASDAQ-IEF/',
  },
  {
    symbol: 'SHY',
    name: '1–3 Year US Treasury ETF',
    category: 'bonds',
    digits: 2,
    tvUrl: 'https://www.tradingview.com/symbols/NASDAQ-SHY/',
  },
  {
    symbol: 'HYG',
    name: 'High Yield Corporate Bond ETF',
    category: 'bonds',
    digits: 2,
    tvUrl: 'https://www.tradingview.com/symbols/AMEX-HYG/',
  },
  {
    symbol: 'LQD',
    name: 'Investment Grade Bond ETF',
    category: 'bonds',
    digits: 2,
    tvUrl: 'https://www.tradingview.com/symbols/AMEX-LQD/',
  },
];

export function findCatalogMarket(symbol: string): CatalogMarket | undefined {
  const normalized = symbol.trim().toUpperCase();
  return MARKET_CATALOG.find((m) => m.symbol.toUpperCase() === normalized);
}

export function buildTradingViewUrl(symbol: string): string {
  const found = findCatalogMarket(symbol);
  if (found) return found.tvUrl;
  const clean = symbol.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  return `https://www.tradingview.com/symbols/${encodeURIComponent(clean || 'EURUSD')}/`;
}

export function inferSymbolDigits(symbol: string, lastClose?: number): number {
  const found = findCatalogMarket(symbol);
  if (found) return found.digits;
  if (symbol.toUpperCase().includes('JPY')) return 3;
  if (symbol.includes('/') && lastClose !== undefined && lastClose < 20) return 5;
  if (lastClose !== undefined && lastClose < 2) return 4;
  return 2;
}

const TV_WIDGET_SYMBOL_MAP: Record<string, string> = {
  'EUR/USD': 'FX:EURUSD',
  'GBP/USD': 'FX:GBPUSD',
  'USD/JPY': 'FX:USDJPY',
  'USD/CAD': 'FX:USDCAD',
  'AUD/USD': 'FX:AUDUSD',
  'USD/CHF': 'FX:USDCHF',
  'NZD/USD': 'FX:NZDUSD',
  'EUR/GBP': 'FX:EURGBP',
  'EUR/JPY': 'FX:EURJPY',
  'GBP/JPY': 'FX:GBPJPY',
  'XAU/USD': 'TVC:GOLD',
  'XAG/USD': 'TVC:SILVER',
  USO: 'AMEX:USO',
  UNG: 'AMEX:UNG',
  CPER: 'AMEX:CPER',
  'BTC/USD': 'COINBASE:BTCUSD',
  'ETH/USD': 'COINBASE:ETHUSD',
  'SOL/USD': 'COINBASE:SOLUSD',
  'XRP/USD': 'COINBASE:XRPUSD',
  'BNB/USD': 'CRYPTO:BNBUSD',
  'ADA/USD': 'COINBASE:ADAUSD',
  SPY: 'AMEX:SPY',
  QQQ: 'NASDAQ:QQQ',
  DIA: 'AMEX:DIA',
  IWM: 'AMEX:IWM',
  UUP: 'AMEX:UUP',
  EWU: 'AMEX:EWU',
  EWG: 'AMEX:EWG',
  AAPL: 'NASDAQ:AAPL',
  MSFT: 'NASDAQ:MSFT',
  NVDA: 'NASDAQ:NVDA',
  AMZN: 'NASDAQ:AMZN',
  GOOGL: 'NASDAQ:GOOGL',
  META: 'NASDAQ:META',
  TSLA: 'NASDAQ:TSLA',
  AMD: 'NASDAQ:AMD',
  TLT: 'NASDAQ:TLT',
  IEF: 'NASDAQ:IEF',
  SHY: 'NASDAQ:SHY',
  HYG: 'AMEX:HYG',
  LQD: 'AMEX:LQD',
};

const TV_FEED_ALTERNATIVES: Record<string, string[]> = {
  'XAU/USD': ['TVC:GOLD', 'FOREXCOM:XAUUSD', 'OANDA:XAUUSD', 'EXNESS:XAUUSD'],
  'XAG/USD': ['TVC:SILVER', 'FOREXCOM:XAGUSD', 'OANDA:XAGUSD', 'EXNESS:XAGUSD'],
  'BTC/USD': ['COINBASE:BTCUSD', 'BITSTAMP:BTCUSD', 'BINANCE:BTCUSDT'],
  'ETH/USD': ['COINBASE:ETHUSD', 'BITSTAMP:ETHUSD', 'BINANCE:ETHUSDT'],
  'SOL/USD': ['COINBASE:SOLUSD', 'CRYPTO:SOLUSD', 'BINANCE:SOLUSDT'],
  'XRP/USD': ['COINBASE:XRPUSD', 'BITSTAMP:XRPUSD', 'BINANCE:XRPUSDT'],
  'BNB/USD': ['CRYPTO:BNBUSD', 'BINANCE:BNBUSDT'],
  'ADA/USD': ['COINBASE:ADAUSD', 'CRYPTO:ADAUSD', 'BINANCE:ADAUSDT'],
};

export function buildTradingViewWidgetSymbol(symbol: string): string {
  const upper = symbol.trim().toUpperCase();
  if (TV_WIDGET_SYMBOL_MAP[upper]) return TV_WIDGET_SYMBOL_MAP[upper];
  if (upper.includes(':')) return upper;
  const clean = upper.replace(/[^A-Z0-9]/g, '');
  if (upper.includes('/')) {
    if (/(BNB)/.test(upper)) return `CRYPTO:${clean}`;
    if (/(BTC|ETH|SOL|XRP|ADA|DOGE)/.test(upper)) return `COINBASE:${clean}`;
    return `FX:${clean}`;
  }
  return clean || 'FX:EURUSD';
}

/**
 * Returns alternative TradingView feed prefixes so users can switch immediately
 * if a single broker/exchange feed displays "Data issue" in their region or widget.
 */
export function getTradingViewFeedOptions(symbol: string): string[] {
  const upper = symbol.trim().toUpperCase();
  if (TV_FEED_ALTERNATIVES[upper]) return TV_FEED_ALTERNATIVES[upper];
  const primary = buildTradingViewWidgetSymbol(upper);
  if (primary.startsWith('FX:')) {
    const pair = primary.slice(3);
    return [primary, `EXNESS:${pair}`, `FX_IDC:${pair}`, `OANDA:${pair}`];
  }
  return [primary];
}

