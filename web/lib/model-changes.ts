import type { ModelChange, ModelChanges } from './model-types.ts';
import { formatDax } from './dax-format.ts';

export type ChangeWindow = 'last' | '7' | '30';
export const CHANGE_WINDOWS: Array<{ id: ChangeWindow; label: string }> = [
  { id: 'last', label: 'Last extraction' },
  { id: '7', label: '7 days' },
  { id: '30', label: '30 days' },
];
const DAY = 24 * 60 * 60 * 1000;

/** Changes inside a window. "Last extraction" is what the latest run found; the others count back from it. */
export const changesInWindow = (changes: ModelChanges, capturedAt: string, window: ChangeWindow) => {
  const latest = Date.parse(capturedAt);
  if (window === 'last') return changes.entries.filter((entry) => Date.parse(entry.at) === latest);
  const from = latest - Number(window) * DAY;
  return changes.entries.filter((entry) => Date.parse(entry.at) > from);
};

/** Where a day window really starts: history may begin later than the window does. */
export const windowStart = (changes: ModelChanges, capturedAt: string, window: Exclude<ChangeWindow, 'last'>) => {
  const from = Date.parse(capturedAt) - Number(window) * DAY;
  const tracked = Date.parse(changes.trackedSince);
  return tracked > from ? { at: changes.trackedSince, trackingStarted: true } : { at: new Date(from).toISOString(), trackingStarted: false };
};

export const describeChangeCount = (count: number) => `${count} change${count === 1 ? '' : 's'}`;

const GROUPS = [
  { id: 'measures', title: 'Measures', kinds: ['measure'] },
  { id: 'tables', title: 'Tables and columns', kinds: ['table', 'column'] },
  { id: 'relationships', title: 'Relationships', kinds: ['relationship'] },
] as const;
export const groupChanges = (entries: ModelChange[]) =>
  GROUPS.map((group) => ({ id: group.id, title: group.title, entries: entries.filter((entry) => (group.kinds as readonly string[]).includes(entry.kind)) }))
    .filter((group) => group.entries.length > 0);

/** Fields that still exist and changed in the window, newest change first; removals have nothing to mark. */
export const changeKey = (kind: 'column' | 'measure', table: string, name: string) => `${kind}\u001f${table.toLowerCase()}\u001f${name.toLowerCase()}`;
export const changedFields = (entries: ModelChange[]) => {
  const fields = new Map<string, ModelChange>();
  for (const entry of entries) {
    if (entry.change === 'removed' || (entry.kind !== 'column' && entry.kind !== 'measure')) continue;
    const key = changeKey(entry.kind, entry.table, entry.name);
    if (!fields.has(key)) fields.set(key, entry);
  }
  return fields;
};

export type DiffLine = { type: 'same' | 'add' | 'del'; text: string } | { type: 'gap'; count: number };

/** Line diff of two DAX formulas, formatted first so layout-only edits don't drown the real ones.
 *  Long unchanged stretches collapse to a gap, keeping `context` lines around each change. */
export const daxDiff = (before: string | undefined, after: string | undefined, context = 2): DiffLine[] => {
  const a = before === undefined ? [] : formatDax(before).split('\n');
  const b = after === undefined ? [] : formatDax(after).split('\n');
  let lines: Array<{ type: 'same' | 'add' | 'del'; text: string }>;
  if (a.length * b.length > 250_000) {
    // Too large to align cheaply: show the whole formula out and in.
    lines = [...a.map((text) => ({ type: 'del' as const, text })), ...b.map((text) => ({ type: 'add' as const, text }))];
  } else {
    // Longest common subsequence, walked from the start.
    const lengths = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1));
    for (let i = a.length - 1; i >= 0; i--)
      for (let j = b.length - 1; j >= 0; j--)
        lengths[i][j] = a[i] === b[j] ? lengths[i + 1][j + 1] + 1 : Math.max(lengths[i + 1][j], lengths[i][j + 1]);
    lines = [];
    let i = 0;
    let j = 0;
    while (i < a.length || j < b.length) {
      if (i < a.length && j < b.length && a[i] === b[j]) { lines.push({ type: 'same', text: a[i] }); i++; j++; }
      // Removed lines before added ones, as diffs usually read.
      else if (i < a.length && (j >= b.length || lengths[i + 1][j] >= lengths[i][j + 1])) lines.push({ type: 'del', text: a[i++] });
      else lines.push({ type: 'add', text: b[j++] });
    }
  }
  const keep = lines.map((line, index) => line.type !== 'same' ||
    lines.slice(Math.max(0, index - context), index + context + 1).some((near) => near.type !== 'same'));
  const result: DiffLine[] = [];
  lines.forEach((line, index) => {
    if (keep[index]) result.push(line);
    else if (result.at(-1)?.type === 'gap') (result.at(-1) as { count: number }).count++;
    else result.push({ type: 'gap', count: 1 });
  });
  return result;
};
