import test from 'node:test'; import assert from 'node:assert/strict';
import { reliabilityScore, rankSources } from '../shared/sourceReliability.ts';
const good = { sourceId: 'a', checks: 100, upChecks: 99, avgLagSeconds: 60, headlines: 100, duplicateHeadlines: 5, confirmedCalls: 50, correctCalls: 40 };
const bad = { sourceId: 'b', checks: 100, upChecks: 60, avgLagSeconds: 3600, headlines: 100, duplicateHeadlines: 80, confirmedCalls: 50, correctCalls: 20 };
test('reliable source scores higher', () => {
  assert.ok(reliabilityScore(good, 0.85).score > reliabilityScore(bad, 0.6).score);
  assert.equal(rankSources([bad, good])[0].sourceId, 'a');
});
test('no track record uses base, not fake proof', () => {
  const r = reliabilityScore({ ...good, checks: 0 }, 0.7);
  assert.equal(r.score, 0.7);
  assert.match(r.reason, /No track record/);
});
