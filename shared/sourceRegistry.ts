export type SourceKind = 'price' | 'news' | 'calendar' | 'sentiment';
export interface InfoSource {
  id: string;
  name: string;
  kind: SourceKind;
  envKey?: string;
  baseReliability: number;
  pollSeconds: number;
  enabledByDefault: boolean;
  note: string;
}
export const SOURCE_REGISTRY: InfoSource[] = [
  { id: 'finnhub', name: 'Finnhub', kind: 'price', envKey: 'FINNHUB_API_KEY', baseReliability: 0.85, pollSeconds: 60, enabledByDefault: true, note: 'Existing price and company news feed.' },
  { id: 'marketwatch-rss', name: 'MarketWatch RSS', kind: 'news', baseReliability: 0.7, pollSeconds: 300, enabledByDefault: true, note: 'Existing headline feed, no key needed.' },
  { id: 'biquote-calendar', name: 'Economic calendar', kind: 'calendar', baseReliability: 0.65, pollSeconds: 900, enabledByDefault: true, note: 'Existing calendar feed. Treat times as warning, verify high impact events.' },
  { id: 'tradingview-widgets', name: 'TradingView widgets', kind: 'price', baseReliability: 0.75, pollSeconds: 60, enabledByDefault: true, note: 'Chart display cross-check only, not a signal source by itself.' },
  { id: 'alpha-vantage', name: 'Alpha Vantage', kind: 'news', envKey: 'ALPHA_VANTAGE_API_KEY', baseReliability: 0.8, pollSeconds: 900, enabledByDefault: false, note: 'Optional second news and sentiment source. Free tier is rate limited.' },
  { id: 'newsapi', name: 'NewsAPI', kind: 'news', envKey: 'NEWSAPI_API_KEY', baseReliability: 0.7, pollSeconds: 900, enabledByDefault: false, note: 'Optional broad headline source. Dedupe before scoring.' },
  { id: 'gdelt', name: 'GDELT', kind: 'news', baseReliability: 0.6, pollSeconds: 900, enabledByDefault: false, note: 'Optional global news events, no key needed. Noisy, weight low.' },
  { id: 'fred', name: 'FRED', kind: 'calendar', envKey: 'FRED_API_KEY', baseReliability: 0.9, pollSeconds: 3600, enabledByDefault: false, note: 'Optional official US economic data releases.' },
  { id: 'twelvedata', name: 'Twelve Data', kind: 'price', envKey: 'TWELVE_DATA_API_KEY', baseReliability: 0.8, pollSeconds: 60, enabledByDefault: false, note: 'Optional second price source for cross-checks.' },
];
export function sourcesByKind(kind: SourceKind, registry: InfoSource[] = SOURCE_REGISTRY) {
  return registry.filter((s) => s.kind === kind);
}
export function activeSources(env: Record<string, string | undefined>, registry: InfoSource[] = SOURCE_REGISTRY) {
  return registry.filter((s) => s.enabledByDefault || (s.envKey ? Boolean(env[s.envKey]) : false));
}
export function missingKeySources(env: Record<string, string | undefined>, registry: InfoSource[] = SOURCE_REGISTRY) {
  return registry.filter((s) => s.envKey && !env[s.envKey]).map((s) => ({ id: s.id, envKey: s.envKey as string }));
}
export function sourceCoverage(env: Record<string, string | undefined>) {
  const active = activeSources(env);
  const count = (k: SourceKind) => active.filter((s) => s.kind === k).length;
  const price = count('price'); const news = count('news'); const calendar = count('calendar');
  const gaps: string[] = [];
  if (price < 2) gaps.push('Only one price source active. Add a second price source to cross-check.');
  if (news < 2) gaps.push('Only one news source active. Consensus needs at least two.');
  if (calendar < 1) gaps.push('No calendar source active. News blackout cannot work.');
  return { price, news, calendar, activeIds: active.map((s) => s.id), gaps, ready: gaps.length === 0 };
}
