import assert from 'node:assert/strict';
import test from 'node:test';
import { rankSearch } from '../lib/search.ts';
import { loadModelOptions, loadSearch, loadDax } from '../lib/model-loader.ts';

test('bounded search preserves ranking and hidden filtering over a large index', () => {
  const entries = Array.from({ length: 12000 }, (_, i) => ({
    type: ['table', 'measure', 'column'][i % 3],
    name:
      ['Sales', 'Sales total', 'Net sales', 'Other'][i % 4] +
      (i % 9 ? ` ${i}` : ''),
    tableId: `table-${i % 410}`,
    tableName: `Table ${i % 410}`,
    hidden: i % 7 === 0,
  })).map((entry) => ({ ...entry, normalizedName: entry.name.toLowerCase() }));
  for (const query of ['', 'Sales', ' sales ', 'total', 'missing']) {
    for (const showHidden of [false, true]) {
      const text = query.trim().toLowerCase();
      const rank = { table: 0, measure: 1, column: 2 };
      const expected = !text
        ? []
        : entries
            .filter(
              (entry) =>
                (showHidden || !entry.hidden) &&
                entry.normalizedName.includes(text),
            )
            .map((entry) => ({
              ...entry,
              score:
                (entry.normalizedName === text
                  ? 0
                  : entry.normalizedName.startsWith(text)
                    ? 10
                    : 20) + rank[entry.type],
            }))
            .sort((a, b) => a.score - b.score || a.name.localeCompare(b.name))
            .slice(0, 8);
      assert.deepEqual(rankSearch(entries, query, showHidden), expected);
    }
  }
});

test('loader revalidates mutable snapshots and caches immutable generations', async (t) => {
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    requests.push({ url, ...options });
    return Response.json({
      schemaVersion: 2,
      models: [],
      entries: [],
      expressions: { m: 'SUM(Table[Amount])' },
    });
  });
  const controller = new AbortController();
  await loadModelOptions(controller.signal);
  await loadSearch('models/example/search.json');
  const expressions = await loadDax(
    'snapshots/generation/models/example/dax/measure.json',
  );
  assert.equal(requests[0].cache, 'no-cache');
  assert.equal(requests[0].signal, controller.signal);
  assert.equal(requests[1].cache, 'no-cache');
  assert.equal(requests[2].cache, 'force-cache');
  assert.equal(expressions.m, 'SUM(Table[Amount])');
});

test('loader rejects HTTP and schema errors instead of returning sample data', async (t) => {
  const fetch = t.mock.method(
    globalThis,
    'fetch',
    async () => new Response('', { status: 503 }),
  );
  await assert.rejects(loadModelOptions(), /503/);
  fetch.mock.mockImplementation(async () =>
    Response.json({ schemaVersion: 1 }),
  );
  await assert.rejects(loadModelOptions(), /Unsupported snapshot version/);
});

test('compact search expands table references and preserves legacy entries', async (t) => {
  const expected = {
    type: 'measure',
    name: 'Net sales',
    normalizedName: 'net sales',
    tableId: 'sales',
    tableName: 'Sales',
    hidden: true,
  };
  const fetch = t.mock.method(globalThis, 'fetch', async () =>
    Response.json({
      schemaVersion: 2,
      tables: [{ id: 'sales', name: 'Sales' }],
      entries: [{ type: 'measure', name: 'Net sales', table: 0, hidden: true }],
    }),
  );
  assert.deepEqual(await loadSearch('snapshots/g/search.json'), [expected]);
  fetch.mock.mockImplementation(async () =>
    Response.json({ schemaVersion: 2, entries: [expected] }),
  );
  assert.deepEqual(await loadSearch('models/old/search.json'), [expected]);
});
