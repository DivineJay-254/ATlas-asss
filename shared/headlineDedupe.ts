export interface SourcedHeadline { title: string; sourceId: string; timeMs: number; currency?: string; symbol?: string; url?: string; }
const STOP = new Set(['the','a','an','as','to','of','in','on','for','and','with','at','by','is','are','says','say']);
export function normalizeHeadline(title: string) {
  return title.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter((w) => w && !STOP.has(w)).join(' ');
}
export function headlineTokens(title: string) { return new Set(normalizeHeadline(title).split(' ').filter(Boolean)); }
export function headlineSimilarity(a: string, b: string) {
  const ta = headlineTokens(a); const tb = headlineTokens(b);
  if (ta.size === 0 || tb.size === 0) return 0;
  let both = 0; for (const w of ta) if (tb.has(w)) both++;
  return both / (ta.size + tb.size - both);
}
export function dedupeHeadlines(headlines: SourcedHeadline[], threshold = 0.6) {
  const kept: (SourcedHeadline & { alsoFrom: string[] })[] = [];
  let duplicates = 0;
  const sorted = [...headlines].sort((a, b) => a.timeMs - b.timeMs);
  for (const h of sorted) {
    const match = kept.find((k) => headlineSimilarity(k.title, h.title) >= threshold);
    if (match) { duplicates++; if (!match.alsoFrom.includes(h.sourceId)) match.alsoFrom.push(h.sourceId); }
    else kept.push({ ...h, alsoFrom: [h.sourceId] });
  }
  return { headlines: kept, duplicates, input: headlines.length };
}
