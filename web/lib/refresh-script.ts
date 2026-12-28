import type { Partition } from './model-types.ts';

export type RefreshType = 'full' | 'dataOnly' | 'calculate' | 'automatic' | 'clearValues';

/** The refresh types offered, Full first; `note` warns about what a type leaves behind. */
export const REFRESH_TYPES: { type: RefreshType; label: string; note?: string }[] = [
  { type: 'full', label: 'Full' },
  { type: 'dataOnly', label: 'Data only', note: 'Run a Calculate refresh afterwards to rebuild calculations.' },
  { type: 'calculate', label: 'Calculate' },
  { type: 'automatic', label: 'Automatic' },
  { type: 'clearValues', label: 'Clear values', note: 'Empties the data until the next refresh.' },
];

/** The TMSL refresh command for a whole table, or for only the partitions named. It carries no server name. */
export function refreshScript(database: string, table: string, type: RefreshType = 'full', partitions: string[] = []): string {
  const target = { database, table };
  const objects = partitions.length ? partitions.map((partition) => ({ ...target, partition })) : [target];
  return JSON.stringify({ refresh: { type, objects } }, null, 2);
}

/** Partitions with the newest processed first, never-processed ones last; ties go by name, latest period first. */
export function newestPartitions(partitions: Partition[]): Partition[] {
  return [...partitions].sort((left, right) =>
    (right.processedAt ?? '').localeCompare(left.processedAt ?? '')
    || right.name.localeCompare(left.name, undefined, { numeric: true }));
}
