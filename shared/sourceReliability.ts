export interface SourceStats {
  sourceId: string;
  checks: number;
  upChecks: number;
  avgLagSeconds: number;
  headlines: number;
  duplicateHeadlines: number;
  confirmedCalls: number;
  correctCalls: number;
}
export function reliabilityScore(stats: SourceStats, baseReliability = 0.7) {
  if (stats.checks <= 0) return { score: baseReliability, grade: grade(baseReliability), weight: baseReliability, reason: 'No track record yet. Using base reliability.' };
  const uptime = stats.upChecks / stats.checks;
  const lagPenalty = Math.min(0.3, Math.max(0, (stats.avgLagSeconds - 120) / 3600));
  const dupeRate = stats.headlines > 0 ? stats.duplicateHeadlines / stats.headlines : 0;
  const accuracy = stats.confirmedCalls >= 10 ? stats.correctCalls / stats.confirmedCalls : baseReliability;
  const raw = 0.35 * uptime + 0.4 * accuracy + 0.25 * baseReliability - lagPenalty - 0.15 * dupeRate;
  const score = Math.max(0, Math.min(1, raw));
  return {
    score: round(score), grade: grade(score), weight: round(score),
    reason: `Uptime ${Math.round(uptime * 100)} percent, accuracy ${stats.confirmedCalls >= 10 ? Math.round(accuracy * 100) + ' percent' : 'not proven yet'}, duplicate rate ${Math.round(dupeRate * 100)} percent.`,
  };
}
function grade(score: number) { return score >= 0.85 ? 'A' : score >= 0.7 ? 'B' : score >= 0.55 ? 'C' : 'D'; }
function round(n: number) { return Math.round(n * 1000) / 1000; }
export function rankSources(statsList: SourceStats[], bases: Record<string, number> = {}) {
  return statsList
    .map((s) => ({ sourceId: s.sourceId, ...reliabilityScore(s, bases[s.sourceId] ?? 0.7) }))
    .sort((a, b) => b.score - a.score);
}
