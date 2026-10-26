import test from 'node:test';
import assert from 'node:assert/strict';
import { readLineageLink, writeLineageLink } from '../lib/lineage-link.ts';

test('lineage links round-trip measure names with spaces and symbols and keep other parameters', () => {
  const url = new URL('http://localhost/?model=finance&table=t1');
  writeLineageLink(url, { measure: 'Revenue % [YTD] & Target', up: 2, down: 3 });
  assert.equal(url.searchParams.get('model'), 'finance');
  assert.deepEqual(readLineageLink(url.search), { measure: 'Revenue % [YTD] & Target', up: 2, down: 3 });
  assert.match(url.search, /measure=Revenue\+%25\+%5BYTD%5D\+%26\+Target/);
});
test('lineage links are ignored unless the lineage view is linked, and bad depths fall back safely', () => {
  assert.equal(readLineageLink('?model=finance&measure=x'), null);
  assert.deepEqual(readLineageLink('?view=lineage'), { measure: '', up: 1, down: 1 });
  assert.deepEqual(readLineageLink('?view=lineage&measure=x&uses=9&usedby=-2'), { measure: 'x', up: 3, down: 1 });
  assert.deepEqual(readLineageLink('?view=lineage&measure=x&uses=abc&usedby=2.5'), { measure: 'x', up: 1, down: 1 });
});
test('clearing a lineage link removes only lineage parameters; an empty selection keeps just the view', () => {
  const url = new URL('http://localhost/?model=m&view=lineage&measure=x&uses=2&usedby=2');
  assert.equal(writeLineageLink(url, null).search, '?model=m');
  assert.equal(writeLineageLink(url, { measure: '', up: 2, down: 2 }).search, '?model=m&view=lineage');
});
test('column links name the table, survive brackets in the column name and replace a measure', () => {
  const url = new URL('http://localhost/?model=m&view=lineage&measure=Old');
  writeLineageLink(url, { measure: '', column: { table: 'Fact Billing', name: 'Revenue [EGP]' }, up: 1, down: 2 });
  assert.equal(url.searchParams.get('measure'), null);
  assert.equal(url.searchParams.get('column'), 'Fact Billing[Revenue [EGP]]');
  assert.deepEqual(readLineageLink(url.search), { measure: '', column: { table: 'Fact Billing', name: 'Revenue [EGP]' }, up: 1, down: 2 });
  assert.deepEqual(readLineageLink('?view=lineage&column=NoBrackets'), { measure: '', up: 1, down: 1 });
  assert.equal(writeLineageLink(url, null).search, '?model=m');
});
