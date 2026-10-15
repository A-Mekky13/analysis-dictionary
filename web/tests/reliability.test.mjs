import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequestCache } from '../lib/request-cache.ts';
import { rankSearch, searchSuggestions } from '../lib/search.ts';
import { formatDate } from '../lib/date-format.ts';
import { copyToClipboard } from '../lib/clipboard.ts';

test('suggestions bound each category without losing ranking or keyboard indexes', () => {
  const entries = ['table', 'measure', 'column'].flatMap(type => Array.from({length: 100}, (_, i) => ({type, name: `Revenue ${i}`, normalizedName: `revenue ${i}`, tableId: `${i}`, tableName: 'Sales'})));
  const ranked = rankSearch(entries, 'rev', false);
  const {results, groups} = searchSuggestions(ranked);
  assert.equal(results.length, 150);
  for (const group of groups) {
    assert.equal(group.remaining, 50);
    assert.deepEqual(group.entries.map(x => x.result), ranked.filter(x => x.type === group.type).slice(0, 50));
    for (const {result, index} of group.entries) assert.equal(results[index], result);
  }
  assert.equal(searchSuggestions([]).results.length, 0);
});

test('shared immutable requests survive one reader cancelling and retain fulfilled values', async () => {
  const read = createRequestCache();
  let finish, calls = 0;
  const loader = () => { calls++; return new Promise(resolve => { finish = resolve; }); };
  const controller = new AbortController();
  const first = read('generation/model/file', loader, controller.signal);
  const second = read('generation/model/file', loader);
  await Promise.resolve();
  controller.abort();
  await assert.rejects(first, {name: 'AbortError'});
  finish({expression: '42'});
  assert.deepEqual(await second, {expression: '42'});
  assert.deepEqual(await read('generation/model/file', loader), {expression: '42'});
  assert.equal(calls, 1);
});

test('failed requests retry, generations stay isolated, and completed cache is bounded', async () => {
  const read = createRequestCache(2);
  await assert.rejects(read('old/model/file', () => Promise.reject(new Error('offline'))));
  assert.equal(await read('old/model/file', async () => 'old'), 'old');
  assert.equal(await read('new/model/file', async () => 'new'), 'new');
  await read('third', async () => 'third');
  let reloaded = false;
  await read('old/model/file', async () => { reloaded = true; return 'old'; });
  assert.equal(reloaded, true);
  const controller = new AbortController(); controller.abort();
  await assert.rejects(read('cancelled', () => { throw new Error('must not run'); }, controller.signal), {name: 'AbortError'});
});

test('invalid or missing dates remain readable without throwing', () => {
  for (const value of [null, '', 'not-a-date']) assert.equal(formatDate(value), 'Unavailable');
  assert.match(formatDate('2026-10-15T10:30:00Z', 'UTC'), /15 Oct 2026, 10:30/);
});

test('clipboard fallback works inside a modal, restores focus and handles rejection', async () => {
  const originals = Object.fromEntries(['navigator', 'document', 'HTMLElement'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  let removed = false, focused = false, selected = false, appended = false;
  class Element { isConnected = true; focus() { focused = true; } }
  const textarea = {style: {}, select() { selected = true; }, remove() { removed = true; }};
  const dialog = {appendChild(node) { assert.equal(node, textarea); appended = true; }};
  const document = {activeElement: new Element(), getSelection: () => null, createElement: () => textarea, querySelector: () => dialog, execCommand: () => true};
  try {
    Object.defineProperty(globalThis, 'navigator', {configurable: true, value: {clipboard: {writeText: async () => { throw new Error('denied'); }}}});
    Object.defineProperty(globalThis, 'document', {configurable: true, value: document});
    Object.defineProperty(globalThis, 'HTMLElement', {configurable: true, value: Element});
    assert.equal(await copyToClipboard('Revenue :=\n42'), true);
    assert.equal(textarea.value, 'Revenue :=\n42');
    assert.ok(appended && selected && removed && focused);
    document.execCommand = () => { throw new Error('denied'); };
    assert.equal(await copyToClipboard('42'), false);
  } finally {
    for (const [key, descriptor] of Object.entries(originals)) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  }
});
