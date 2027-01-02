import test from 'node:test'; import assert from 'node:assert/strict';
import { dedupeHeadlines, headlineSimilarity, normalizeHeadline } from '../shared/headlineDedupe.ts';
test('same story from two sources counts once', () => {
  const r = dedupeHeadlines([
    { title: 'Fed raises rates as inflation stays strong', sourceId: 'a', timeMs: 1000 },
    { title: 'Fed raises rates, inflation remains strong', sourceId: 'b', timeMs: 2000 },
    { title: 'Gold falls on dollar strength', sourceId: 'a', timeMs: 3000 },
  ]);
  assert.equal(r.headlines.length, 2);
  assert.equal(r.duplicates, 1);
  assert.deepEqual(r.headlines[0].alsoFrom, ['a', 'b']);
});
test('similarity and normalize', () => {
  assert.equal(normalizeHeadline('The Fed, Raises!'), 'fed raises');
  assert.ok(headlineSimilarity('gold surge record', 'gold surge record high') > 0.5);
  assert.equal(headlineSimilarity('gold surge', 'oil plunge'), 0);
});
