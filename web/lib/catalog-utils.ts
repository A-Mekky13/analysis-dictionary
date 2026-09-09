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
