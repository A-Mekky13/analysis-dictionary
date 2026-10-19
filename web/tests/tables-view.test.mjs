import test from 'node:test';
import assert from 'node:assert/strict';
import { countVisibleLinks, fieldEmptyMessage, resolveFieldTab } from '../lib/catalog-utils.ts';
import { countSearchTypes, filterSearchType } from '../lib/search.ts';

test('the field tab falls back to the other tab only when the preferred one is empty', () => {
  assert.equal(resolveFieldTab('columns', { columns: 0, measures: 69 }), 'measures');
  assert.equal(resolveFieldTab('columns', { columns: 4, measures: 69 }), 'columns');
  assert.equal(resolveFieldTab('measures', { columns: 4, measures: 0 }), 'columns');
  assert.equal(resolveFieldTab('columns', { columns: 0, measures: 0 }), 'columns');
});

test('empty field lists say whether a filter, hidden fields or an empty table is the reason', () => {
  assert.equal(fieldEmptyMessage('columns', ' amount ', 40, 40), 'No columns match “amount”.');
  assert.equal(fieldEmptyMessage('columns', '', 40, 40), 'All 40 columns are hidden.');
  assert.equal(fieldEmptyMessage('measures', '', 1, 1), 'The only measure is hidden.');
  assert.equal(fieldEmptyMessage('measures', '', 0, 0), 'This table has no measures.');
});

test('visible relationship counts skip links that touch a hidden table', () => {
  const links = [{ source: 'a', target: 'b' }, { source: 'a', target: 'hidden' }, { source: 'b', target: 'c' }];
  assert.equal(countVisibleLinks(links, new Set(['a', 'b', 'c'])), 2);
});

test('search type filters count every result and fall back to all when a type has no matches', () => {
  const results = [
    { type: 'table', name: 'Fact Billing' },
    { type: 'measure', name: 'Billing Total Revenue' },
    { type: 'measure', name: 'Billing No. of Cases' },
  ];
  assert.deepEqual(countSearchTypes(results), { table: 1, measure: 2, column: 0 });
  assert.deepEqual(filterSearchType(results, 'measure').results.map((result) => result.name), ['Billing Total Revenue', 'Billing No. of Cases']);
  assert.equal(filterSearchType(results, 'column').type, 'all');
  assert.equal(filterSearchType(results, 'column').results.length, 3);
});
