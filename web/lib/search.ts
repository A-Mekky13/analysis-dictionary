import type { SearchEntry } from './model-types';

export type SearchResult = SearchEntry & { score: number };

// Keep only the best eight, preserving the previous exact/prefix/type/name order.
export function rankSearch(
  entries: SearchEntry[],
  query: string,
  showHidden: boolean,
): SearchResult[] {
  const text = query.trim().toLowerCase();
  if (!text) return [];
  const typeRank = { table: 0, measure: 1, column: 2 };
  const best: SearchResult[] = [];
  for (const entry of entries) {
    if ((!showHidden && entry.hidden) || !entry.normalizedName.includes(text))
      continue;
    const candidate = {
      ...entry,
      score:
        (entry.normalizedName === text
          ? 0
          : entry.normalizedName.startsWith(text)
            ? 10
            : 20) + typeRank[entry.type],
    };
    const index = best.findIndex(
      (other) =>
        candidate.score < other.score ||
        (candidate.score === other.score &&
          candidate.name.localeCompare(other.name) < 0),
    );
    if (index >= 0) best.splice(index, 0, candidate);
    else if (best.length < 8) best.push(candidate);
    if (best.length > 8) best.pop();
  }
  return best;
}
