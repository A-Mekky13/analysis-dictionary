import test from 'node:test';
import assert from 'node:assert/strict';
import { isNumericType, nextSort, partitionCount, partitionLabel, partitionRuns, rowsPageHref, rowsQuery, sortRows } from '../lib/source-rows.ts';

test('header clicks cycle ascending, descending, then the order the rows came in', () => {
  let sort = nextSort(null, 2);
  assert.deepEqual(sort, { column: 2, direction: 'asc' });
  sort = nextSort(sort, 2);
  assert.deepEqual(sort, { column: 2, direction: 'desc' });
  assert.equal(nextSort(sort, 2), null);
  assert.deepEqual(nextSort(sort, 0), { column: 0, direction: 'asc' });
});

test('sorting keeps row numbers, compares numbers as numbers, and puts NULLs last both ways', () => {
  const rows = [['10'], [null], ['9'], ['100']];
  const up = sortRows(rows, { column: 0, direction: 'asc' }, true);
  assert.deepEqual(up.map((item) => item.row[0]), ['9', '10', '100', null]);
  assert.deepEqual(up.map((item) => item.number), [3, 1, 4, 2]);
  const down = sortRows(rows, { column: 0, direction: 'desc' }, true);
  assert.deepEqual(down.map((item) => item.row[0]), ['100', '10', '9', null]);
  assert.deepEqual(sortRows(rows, null, true).map((item) => item.number), [1, 2, 3, 4]);
});

test('text sorts ignore case and read digits naturally', () => {
  const rows = [['b'], ['Item 10'], ['A'], ['Item 2']];
  assert.deepEqual(sortRows(rows, { column: 0, direction: 'asc' }, false).map((item) => item.row[0]), ['A', 'b', 'Item 2', 'Item 10']);
});

test('numeric SQL types are recognised', () => {
  assert.ok(['int', 'bigint', 'decimal', 'money', 'float', 'BIT'].every(isNumericType));
  assert.ok(!['nvarchar', 'date', 'datetime', 'uniqueidentifier'].some(isNumericType));
});

test('partitions become runs of neighbours in the table order', () => {
  const part = (name, index, rows = 10) => ({ name, index, rows, processedAt: null });
  const runs = partitionRuns([part('Sep 2025', 5), part('Year 2005', 0), part('Year 2006', 1), part('Oct 2025', 6, null), part('Aug 2025', 3)]);
  assert.deepEqual(runs, [
    { first: 'Year 2005', last: 'Year 2006', count: 2, rows: 20 },
    { first: 'Aug 2025', last: 'Aug 2025', count: 1, rows: 10 },
    { first: 'Sep 2025', last: 'Oct 2025', count: 2, rows: null },
  ]);
  assert.equal(partitionCount([{ partitions: [1, 2] }, { partitions: [3] }]), 3);
});

test('links carry what to query, never rows', () => {
  assert.equal(rowsPageHref('CRM Dashboard', 'crm--dim', 'dax.X'), '/source-rows?model=CRM+Dashboard&table=crm--dim&source=dax.X');
  assert.equal(rowsPageHref('M', 't'), '/source-rows?model=M&table=t');
  assert.equal(rowsQuery({ model: 'M', table: 't', wait: 'long', run: 'abc12345' }), 'model=M&table=t&wait=long&run=abc12345');
});

test('running time reads in seconds, then minutes', async () => {
  const { formatElapsed } = await import('../lib/source-rows.ts');
  assert.equal(formatElapsed(42), '42 s');
  assert.equal(formatElapsed(65), '1:05');
  assert.equal(formatElapsed(300), '5:00');
});

test('table and view names are picked out of messages, without the sentence full stop', async () => {
  const { messageParts } = await import('../lib/source-rows.ts');
  const parts = messageParts('OPDDAX.FactClinicsApologies_N is in DWH but cannot run: it reads OPD_STG_DB.SMH.FactDoctorApology, which no longer exists.');
  assert.deepEqual(parts.filter((part) => part.name).map((part) => part.text), ['OPDDAX.FactClinicsApologies_N', 'OPD_STG_DB.SMH.FactDoctorApology']);
  assert.equal(parts.map((part) => part.text).join(''), 'OPDDAX.FactClinicsApologies_N is in DWH but cannot run: it reads OPD_STG_DB.SMH.FactDoctorApology, which no longer exists.');
  assert.deepEqual(messageParts('No source is recorded for this table.'), [{ text: 'No source is recorded for this table.', name: false }]);
});

test('a pop-out link hands over its run, and only a recent, well-formed one is joined', async () => {
  const { readResume, rowsPageHref } = await import('../lib/source-rows.ts');
  const now = 1_800_000_000_000;
  const href = rowsPageHref('M', 't', 'dax.X', { run: 'abcd-1234-ef', started: now - 70_000, patient: true });
  assert.equal(href, `/source-rows?model=M&table=t&source=dax.X&run=abcd-1234-ef&started=${now - 70_000}&patient=1`);
  assert.deepEqual(readResume(new URL(href, 'http://x').searchParams, now), { run: 'abcd-1234-ef', started: now - 70_000, patient: true });
  assert.equal(readResume(new URLSearchParams('run=abcd-1234-ef&started=1'), now), null, 'too old');
  assert.equal(readResume(new URLSearchParams(`run=bad id!&started=${now}`), now), null, 'malformed id');
  assert.equal(readResume(new URLSearchParams('model=M&table=t'), now), null, 'no run');
});

test('the grid shows the model\'s columns unless asked for all, and everything when nothing maps', async () => {
  const { shownColumns } = await import('../lib/source-rows.ts');
  const col = (name, modelName = null) => ({ name, type: 'int', modelName });
  const columns = [col('Key', 'Key'), col('Audit'), col('Amount', 'Net Amount')];
  assert.deepEqual(shownColumns(columns, false), [0, 2]);
  assert.deepEqual(shownColumns(columns, true), [0, 1, 2]);
  assert.deepEqual(shownColumns([col('a'), col('b')], false), [0, 1]);
});

test('partition names drop the table name in front, spaces and case aside', () => {
  assert.equal(partitionLabel('FactServiceLeakage Year 2024', 'Fact Service Leakage'), 'Year 2024');
  assert.equal(partitionLabel('Fact Service Leakage App', 'Fact Service Leakage'), 'App');
  assert.equal(partitionLabel('Fact Service Leakage - Today', 'Fact Service Leakage'), 'Today');
  assert.equal(partitionLabel('Fact Service Leakage', 'Fact Service Leakage'), 'Fact Service Leakage');
  assert.equal(partitionLabel('Fact Billings 2025', 'Fact Billing'), 'Fact Billings 2025');
  assert.equal(partitionLabel('Year 2005', 'Fact Billing'), 'Year 2005');
});
