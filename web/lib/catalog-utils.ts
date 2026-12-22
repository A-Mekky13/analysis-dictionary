import type { Partition } from './model-types';

export const matchesIndependentWords = (value: string, query: string) => {
  const words = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  const candidate = value.toLocaleLowerCase();
  return words.every((word) => candidate.includes(word));
};

export type PartitionSort = 'name' | 'rowCount' | 'processedAt';
export type SortDirection = 'asc' | 'desc';

export const clampVirtualScroll = (
  scrollTop: number,
  itemCount: number,
  rowHeight: number,
  viewportHeight: number,
  scrollToIndex?: number,
) => {
  const maxScrollTop = Math.max(0, itemCount * rowHeight - viewportHeight);
  const requested =
    scrollToIndex === undefined ? scrollTop : scrollToIndex * rowHeight;
  return Math.max(0, Math.min(maxScrollTop, requested));
};

export const resolveVirtualScroll = ({
  scrollTop,
  itemCount,
  rowHeight,
  viewportHeight,
  revealIndex,
  shouldReveal,
}: {
  scrollTop: number;
  itemCount: number;
  rowHeight: number;
  viewportHeight: number;
  revealIndex?: number;
  shouldReveal?: boolean;
}) =>
  clampVirtualScroll(
    shouldReveal && revealIndex !== undefined ? revealIndex * rowHeight : scrollTop,
    itemCount,
    rowHeight,
    viewportHeight,
  );

export const isCurrentFieldReveal = (
  pendingTableId: string | undefined,
  detailId: string,
  selectedId: string,
) => pendingTableId === detailId && detailId === selectedId;

export const sortPartitions = (
  partitions: Partition[],
  sort: PartitionSort,
  direction: SortDirection,
) => {
  const multiplier = direction === 'asc' ? 1 : -1;
  return [...partitions].sort((left, right) => {
    const leftValue =
      sort === 'name'
        ? left.name
        : sort === 'rowCount'
          ? left.rowCount
          : left.processedAt;
    const rightValue =
      sort === 'name'
        ? right.name
        : sort === 'rowCount'
          ? right.rowCount
          : right.processedAt;
    const leftMissing = leftValue === null;
    const rightMissing = rightValue === null;
    if (leftMissing || rightMissing) {
      if (leftMissing && rightMissing) return left.name.localeCompare(right.name);
      return leftMissing ? 1 : -1;
    }
    const comparison =
      typeof leftValue === 'string' && typeof rightValue === 'string'
        ? leftValue.localeCompare(rightValue)
        : Number(leftValue) - Number(rightValue);
    return comparison * multiplier || left.name.localeCompare(right.name);
  });
};

export type FieldTab = 'columns' | 'measures';

/** Keeps the preferred tab unless it has nothing to show and the other tab does,
 *  e.g. fact tables whose columns are all hidden but whose measures aren't. */
export const resolveFieldTab = (preferred: FieldTab, counts: Record<FieldTab, number>): FieldTab => {
  const other = preferred === 'columns' ? 'measures' : 'columns';
  return counts[preferred] === 0 && counts[other] > 0 ? other : preferred;
};

/** Explains an empty field list: a filter with no matches, fields that are all hidden, or none at all. */
export const fieldEmptyMessage = (tab: FieldTab, filter: string, total: number, hidden: number) => {
  if (filter.trim()) return `No ${tab} match “${filter.trim()}”.`;
  if (hidden > 0 && hidden === total) return `${total === 1 ? `The only ${tab.slice(0, -1)} is` : `All ${total} ${tab} are`} hidden.`;
  return `This table has no ${tab}.`;
};

/** Relationships drawn in the graph: both ends must be visible tables. */
export const countVisibleLinks = (links: { source: string; target: string }[], visibleIds: Set<string>) =>
  links.filter((link) => visibleIds.has(link.source) && visibleIds.has(link.target)).length;

export type PartitionSource = { name: string; partitions: number; rows: number | null };

/** A table's partitions grouped by the object they load from, the most recently processed source first (the
 *  order the source rows picker uses). Partitions with no named source are left out. */
export const partitionSources = (partitions: Partition[]): PartitionSource[] => {
  const groups = new Map<string, PartitionSource & { latest: string }>();
  for (const partition of partitions) {
    const name = partition.sourceObject;
    if (!name) continue;
    const key = name.toLowerCase();
    const group = groups.get(key) ?? { name, partitions: 0, rows: 0, latest: '' };
    group.partitions++;
    group.rows = group.rows === null || partition.rowCount === null ? null : group.rows + partition.rowCount;
    if ((partition.processedAt ?? '') > group.latest) group.latest = partition.processedAt ?? '';
    groups.set(key, group);
  }
  return [...groups.values()]
    .sort((a, b) => (a.latest === b.latest ? 0 : a.latest > b.latest ? -1 : 1))
    .map(({ name, partitions, rows }) => ({ name, partitions, rows }));
};
