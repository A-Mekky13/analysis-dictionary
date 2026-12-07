import assert from 'node:assert/strict';
import test from 'node:test';
import { rankSearch } from '../lib/search.ts';
import {
  loadCalculatedExpression,
  loadDax,
  loadModelOptions,
  loadSearch,
  loadTableDetail,
} from '../lib/model-loader.ts';
import {
  clampVirtualScroll,
  isCurrentFieldReveal,
  matchesIndependentWords,
  resolveVirtualScroll,
  partitionSources,
  sortPartitions,
} from '../lib/catalog-utils.ts';

test('search prioritizes tables and preserves every matching result', () => {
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
      const rank = { table: 0, measure: 100, column: 200 };
      const queryTokens = text.split(' ');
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
                rank[entry.type] +
                (entry.normalizedName === text
                  ? 0
                  : entry.normalizedName.startsWith(text)
                    ? 10
                    : queryTokens.every((token) =>
                          entry.normalizedName
                            .split(' ')
                            .some((nameToken) => nameToken.startsWith(token)),
                        )
                      ? 20
                      : 30),
            }))
            .sort((a, b) => a.score - b.score || a.name.localeCompare(b.name));
      assert.deepEqual(rankSearch(entries, query, showHidden), expected);
    }
  }
});

test('search matches every multiword token independent of order and prefers prefixes', () => {
  const entries = [
    {
      type: 'table',
      name: 'Cash Total Revenue',
      normalizedName: 'cash total revenue',
      tableId: 'a',
      tableName: 'A',
    },
    {
      type: 'table',
      name: 'Revenue Cash',
      normalizedName: 'revenue cash',
      tableId: 'b',
      tableName: 'B',
    },
    {
      type: 'table',
      name: 'Forecast Cashflow Revenue',
      normalizedName: 'forecast cashflow revenue',
      tableId: 'c',
      tableName: 'C',
    },
  ];
  assert.deepEqual(
    rankSearch(entries, 'revenue cash', true).map(({ name }) => name),
    ['Revenue Cash', 'Cash Total Revenue', 'Forecast Cashflow Revenue'],
  );
  assert.deepEqual(
    rankSearch(entries, 'cash rev', true).map(({ name }) => name),
    ['Cash Total Revenue', 'Forecast Cashflow Revenue', 'Revenue Cash'],
  );
});

test('table matches lead field prefix matches and are not capped at eight', () => {
  const entries = [
    ...Array.from({ length: 10 }, (_, index) => ({
      type: 'table',
      name: `CF_FactFeedback ${index}`,
      normalizedName: `cf_factfeedback ${index}`,
      tableId: `table-${index}`,
      tableName: `CF_FactFeedback ${index}`,
      hidden: false,
    })),
    {
      type: 'measure',
      name: 'Feedback Count',
      normalizedName: 'feedback count',
      tableId: 'feedback',
      tableName: 'Feedback',
      hidden: false,
    },
  ];
  const results = rankSearch(entries, 'feedb', true);
  assert.equal(results.length, 11);
  assert.deepEqual(results.slice(0, 10).map(({ type }) => type), [
    ...Array(10).fill('table'),
  ]);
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
      expression: "DISTINCT('Fact'[Key])",
    });
  });
  const controller = new AbortController();
  await loadModelOptions(controller.signal);
  await loadSearch('models/example/search.json');
  const expressions = await loadDax(
    'snapshots/generation/models/example/dax/measure.json',
  );
  const calculatedExpression = await loadCalculatedExpression(
    'snapshots/generation/models/example/dax/calculated.json',
  );
  assert.equal(requests[0].cache, 'no-cache');
  assert.equal(requests[0].signal, controller.signal);
  assert.equal(requests[1].cache, 'no-cache');
  assert.equal(requests[2].cache, 'force-cache');
  assert.equal(expressions.m, 'SUM(Table[Amount])');
  assert.equal(calculatedExpression, "DISTINCT('Fact'[Key])");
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

test('table details preserve optional calculated-expression paths', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async () =>
    Response.json({
      schemaVersion: 2,
      id: 'dim-doctor',
      name: 'Dim Doctor',
      rowCount: null,
      latestProcessedAt: null,
      source: { objectName: null, kind: 'CALCULATED' },
      calculatedExpressionPath: 'snapshots/g/dax/dim-doctor-calculated.json',
      columns: [],
      measures: [],
      partitions: [],
    }),
  );
  const detail = await loadTableDetail('snapshots/g/tables/dim-doctor.json');
  assert.equal(
    detail.calculatedExpressionPath,
    'snapshots/g/dax/dim-doctor-calculated.json',
  );
  fetch.mock.mockImplementation(async () =>
    Response.json({
      schemaVersion: 2,
      id: 'legacy',
      name: 'Legacy calculated',
      rowCount: null,
      latestProcessedAt: null,
      source: { objectName: 'Legacy calculated', kind: 'CALCULATED' },
      columns: [],
      measures: [],
      partitions: [],
    }),
  );
  assert.equal(
    (await loadTableDetail('models/legacy/tables/table.json'))
      .calculatedExpressionPath,
    undefined,
  );
});

test('local field filtering matches independent words without preserving word order', () => {
  assert.equal(matchesIndependentWords('Gross Revenue Amount', 'amount gross'), true);
  assert.equal(matchesIndependentWords('Gross Revenue Amount', 'gross margin'), false);
  assert.equal(matchesIndependentWords('Gross Revenue Amount', '  revenue  '), true);
});

test('partition sorting uses raw values, preserves zero, and leaves missing values last', () => {
  const partitions = [
    { name: 'Unknown', rowCount: null, processedAt: null },
    { name: 'Zero', rowCount: 0, processedAt: '2026-01-03T00:00:00Z' },
    { name: 'Large', rowCount: 1200, processedAt: '2026-01-01T00:00:00Z' },
  ];
  assert.deepEqual(
    sortPartitions(partitions, 'rowCount', 'asc').map((item) => item.name),
    ['Zero', 'Large', 'Unknown'],
  );
  assert.deepEqual(
    sortPartitions(partitions, 'processedAt', 'desc').map((item) => item.name),
    ['Zero', 'Large', 'Unknown'],
  );
});

test('virtualized field scrolling clamps stale offsets and can mount a reveal target', () => {
  assert.equal(clampVirtualScroll(4200, 105, 42, 224), 4186);
  assert.equal(clampVirtualScroll(4200, 101, 42, 224), 4018);
  assert.equal(clampVirtualScroll(2400, 140, 42, 224, 0), 0);
  assert.equal(clampVirtualScroll(0, 140, 42, 224, 999), 5656);
});

test('a virtual-list reveal does not relock ordinary manual scrolling', () => {
  const dimensions = {
    itemCount: 140,
    rowHeight: 42,
    viewportHeight: 224,
  };
  const revealed = resolveVirtualScroll({
    ...dimensions,
    scrollTop: 3100,
    revealIndex: 0,
    shouldReveal: true,
  });
  assert.equal(revealed, 0);
  const manuallyScrolled = resolveVirtualScroll({
    ...dimensions,
    scrollTop: 1680,
    revealIndex: 0,
    shouldReveal: false,
  });
  assert.equal(manuallyScrolled, 1680);
  const repeatedReveal = resolveVirtualScroll({
    ...dimensions,
    scrollTop: manuallyScrolled,
    revealIndex: 0,
    shouldReveal: true,
  });
  assert.equal(repeatedReveal, 0);
});

test('field reveal proceeds only for the selected table', () => {
  assert.equal(isCurrentFieldReveal('sales', 'sales', 'sales'), true);
  assert.equal(isCurrentFieldReveal('sales', 'sales', 'customers'), false);
  assert.equal(isCurrentFieldReveal(undefined, 'sales', 'sales'), false);
});

test('partitions are grouped by the source they load from, the most recently processed first', () => {
  const part = (name, sourceObject, rowCount, processedAt) => ({ name, sourceObject, rowCount, processedAt });
  const sources = partitionSources([
    part('2024', 'dax.FactLeak', 10, '2025-01-01T00:00:00Z'),
    part('App', 'leak.vw_App', 5, '2026-11-01T00:00:00Z'),
    part('Live', 'DAX.FactLeak', 7, '2026-12-06T00:00:00Z'),
    part('Old', 'dax.FactLeak', null, null),
    part('Calc', null, 1, '2026-12-07T00:00:00Z'),
  ]);
  assert.deepEqual(sources, [
    { name: 'dax.FactLeak', partitions: 3, rows: null },
    { name: 'leak.vw_App', partitions: 1, rows: 5 },
  ]);
});
