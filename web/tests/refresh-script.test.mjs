import test from 'node:test';
import assert from 'node:assert/strict';
import { REFRESH_TYPES, newestPartitions, refreshScript } from '../lib/refresh-script.ts';

test('the default script fully refreshes the whole table', () => {
  assert.deepEqual(JSON.parse(refreshScript('Sales', 'Fact Orders')), {
    refresh: { type: 'full', objects: [{ database: 'Sales', table: 'Fact Orders' }] },
  });
  assert.equal(REFRESH_TYPES[0].type, 'full');
});

test('chosen partitions are each named, with the chosen type', () => {
  assert.deepEqual(JSON.parse(refreshScript('Sales', 'Fact Orders', 'dataOnly', ['2026-11', '2026-12'])), {
    refresh: {
      type: 'dataOnly',
      objects: [
        { database: 'Sales', table: 'Fact Orders', partition: '2026-11' },
        { database: 'Sales', table: 'Fact Orders', partition: '2026-12' },
      ],
    },
  });
});

test('names with quotes and backslashes stay valid JSON', () => {
  const [target] = JSON.parse(refreshScript('A "B"', 'C\\D')).refresh.objects;
  assert.deepEqual(target, { database: 'A "B"', table: 'C\\D' });
});

test('partitions list newest processed first, then latest name, unprocessed last', () => {
  const part = (name, processedAt) => ({ name, processedAt, rowCount: null });
  const input = [part('P2', '2026-01-01'), part('Never', null), part('P10', '2026-01-01'), part('P1', '2026-02-01')];
  assert.deepEqual(newestPartitions(input).map((item) => item.name), ['P1', 'P10', 'P2', 'Never']);
  assert.equal(input[0].name, 'P2');
});
