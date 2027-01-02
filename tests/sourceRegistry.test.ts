import test from 'node:test'; import assert from 'node:assert/strict';
import { SOURCE_REGISTRY, activeSources, missingKeySources, sourceCoverage } from '../shared/sourceRegistry.ts';
test('registry has price news calendar', () => {
  const kinds = new Set(SOURCE_REGISTRY.map((s) => s.kind));
  assert.ok(kinds.has('price') && kinds.has('news') && kinds.has('calendar'));
});
test('optional sources need keys, no fake active', () => {
  const active = activeSources({});
  assert.ok(!active.some((s) => s.id === 'newsapi'));
  assert.ok(missingKeySources({}).some((s) => s.envKey === 'NEWSAPI_API_KEY'));
  assert.ok(activeSources({ NEWSAPI_API_KEY: 'x' }).some((s) => s.id === 'newsapi'));
});
test('coverage reports gaps honestly', () => {
  const c = sourceCoverage({});
  assert.ok(c.gaps.length > 0);
  const full = sourceCoverage({ TWELVE_DATA_API_KEY: 'x', NEWSAPI_API_KEY: 'x' });
  assert.equal(full.ready, true);
});
