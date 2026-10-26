import test from 'node:test';
import assert from 'node:assert/strict';
import { changedFields, changeKey, changesInWindow, daxDiff, describeChangeCount, groupChanges, windowStart } from '../lib/model-changes.ts';

const latest = '2026-10-26T08:00:00+00:00';
const entry = (at, kind, change, table, name, extra = {}) => ({ at, kind, change, table, name, ...extra });
const log = {
  trackedSince: '2026-10-10T08:00:00+00:00',
  entries: [
    entry(latest, 'measure', 'changed', 'Fact Billing', 'Credit Revenue', { before: 'SUM([A])', after: 'SUM([B])' }),
    entry(latest, 'relationship', 'added', 'Fact Billing', 'Dim Account'),
    entry('2026-10-22T08:00:00+00:00', 'column', 'added', 'Fact Billing', 'Credit_Amount'),
    entry('2026-10-22T08:00:00+00:00', 'measure', 'removed', 'Fact Billing', 'Old Leakage %'),
    entry('2026-10-12T08:00:00+00:00', 'measure', 'changed', 'Fact Billing', 'Credit Revenue', { detail: 'now hidden' }),
  ],
};

test('change windows: the last extraction, then days counted back from it', () => {
  assert.deepEqual(changesInWindow(log, latest, 'last').map((change) => change.name), ['Credit Revenue', 'Dim Account']);
  assert.equal(changesInWindow(log, latest, '7').length, 4);
  assert.equal(changesInWindow(log, latest, '30').length, 5);
  assert.equal(changesInWindow({ trackedSince: latest, entries: [] }, latest, '30').length, 0);
});

test('a day window starts no earlier than the history does', () => {
  assert.deepEqual(windowStart(log, latest, '7'), { at: '2026-10-19T08:00:00.000Z', trackingStarted: false });
  assert.deepEqual(windowStart(log, latest, '30'), { at: log.trackedSince, trackingStarted: true });
});

test('changes group into measures, tables and columns, then relationships, skipping empty groups', () => {
  assert.deepEqual(groupChanges(log.entries).map((group) => [group.id, group.entries.length]), [['measures', 3], ['tables', 1], ['relationships', 1]]);
  assert.deepEqual(groupChanges(log.entries.slice(2, 3)).map((group) => group.id), ['tables']);
  assert.equal(describeChangeCount(1), '1 change');
  assert.equal(describeChangeCount(4), '4 changes');
});

test('changed fields keep the newest change per field and skip removals', () => {
  const fields = changedFields(log.entries);
  assert.equal(fields.get(changeKey('measure', 'fact billing', 'CREDIT REVENUE')).after, 'SUM([B])');
  assert.ok(fields.has(changeKey('column', 'Fact Billing', 'Credit_Amount')));
  assert.ok(!fields.has(changeKey('measure', 'Fact Billing', 'Old Leakage %')));
  assert.equal(fields.size, 2);
});

test('DAX diffs show removed lines before added ones and collapse long unchanged stretches', () => {
  assert.deepEqual(daxDiff('SUM([A])', 'SUM([B])'), [{ type: 'del', text: 'SUM([A])' }, { type: 'add', text: 'SUM([B])' }]);
  const before = 'VAR a = 1\nVAR b = 2\nVAR c = 3\nVAR d = 4\nVAR e = 5\nVAR f = 6\nRETURN\n    a';
  const after = before.replace('VAR f = 6', 'VAR f = 7');
  const diff = daxDiff(before, after);
  assert.deepEqual(diff[0], { type: 'gap', count: 3 });
  assert.deepEqual(diff.filter((line) => line.type === 'del' || line.type === 'add'), [{ type: 'del', text: 'VAR f = 6' }, { type: 'add', text: 'VAR f = 7' }]);
  assert.deepEqual(daxDiff(undefined, 'SUM([A])'), [{ type: 'add', text: 'SUM([A])' }]);
  assert.deepEqual(daxDiff('SUM([A])', undefined), [{ type: 'del', text: 'SUM([A])' }]);
});
