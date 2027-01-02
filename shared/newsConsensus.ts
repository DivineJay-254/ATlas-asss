import { dedupeHeadlines, type SourcedHeadline } from './headlineDedupe.ts';
const POS = ['beats','surge','growth','strong','record','upgrade','rally','gain','hawkish','raises'];
const NEG = ['misses','plunge','weak','downgrade','fall','loss','dovish','cuts','crisis','sanction'];
export function headlineDirection(title: string) {
  const t = title.toLowerCase(); let s = 0;
  for (const w of POS) if (t.includes(w)) s++;
  for (const w of NEG) if (t.includes(w)) s--;
  return Math.sign(s);
}
export function newsConsensus(
  headlines: SourcedHeadline[],
  weights: Record<string, number>,
  nowMs: number,
  maxAgeHours = 12,
) {
  const fresh = headlines.filter((h) => h.timeMs <= nowMs && nowMs - h.timeMs <= maxAgeHours * 3600000);
  const { headlines: unique, duplicates } = dedupeHeadlines(fresh);
  const sources = new Set(unique.flatMap((h) => h.alsoFrom));
  let weighted = 0; let totalWeight = 0; let directional = 0;
  for (const h of unique) {
    const dir = headlineDirection(h.title);
    if (dir === 0) continue;
    const w = Math.max(...h.alsoFrom.map((id) => weights[id] ?? 0.5));
    weighted += dir * w; totalWeight += w; directional++;
  }
  if (directional === 0) return { label: 'NO NEWS', score: 0, agreement: 0, sources: sources.size, unique: unique.length, duplicates, reason: 'No fresh directional headlines. Do not invent sentiment.' };
  if (sources.size < 2) return { label: 'SINGLE SOURCE', score: round(weighted), agreement: 0, sources: sources.size, unique: unique.length, duplicates, reason: 'Only one source. Wait for confirmation before trusting this.' };
  const agreement = totalWeight > 0 ? Math.abs(weighted) / totalWeight : 0;
  const label = agreement < 0.34 ? 'MIXED' : weighted > 0 ? 'BULLISH' : 'BEARISH';
  return {
    label, score: round(weighted), agreement: round(agreement), sources: sources.size,
    unique: unique.length, duplicates,
    reason: `${label} consensus from ${sources.size} sources, ${unique.length} unique stories, agreement ${Math.round(agreement * 100)} percent.`,
  };
}
function round(n: number) { return Math.round(n * 1000) / 1000; }
