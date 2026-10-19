import type { SearchEntry } from './model-types';

export type SearchResult = SearchEntry & { score: number };

// Keep ranking complete; bound only the rendered suggestions, independently per type.
export function searchSuggestions(results: SearchResult[], limit = 50) {
  const counts = { table: 0, measure: 0, column: 0 };
  const visible = results.filter(result => ++counts[result.type] <= limit);
  return {
    results: visible,
    groups: (['table', 'measure', 'column'] as const).map(type => ({
      type,
      entries: visible.map((result, index) => ({ result, index })).filter(item => item.result.type === type),
      remaining: Math.max(0, counts[type] - limit),
    })),
  };
}

const normalize = (value: string) =>
  value.trim().toLowerCase().replace(/\s+/g, ' ');

// Tables always lead the suggestions; name quality orders entries within each type.
export function rankSearch(
  entries: SearchEntry[],
  query: string,
  showHidden: boolean,
): SearchResult[] {
  const text = normalize(query);
  if (!text) return [];
  const queryTokens = text.split(' ');
  const typeRank = { table: 0, measure: 1, column: 2 };
  const results: SearchResult[] = [];
  for (const entry of entries) {
    if (!showHidden && entry.hidden) continue;
    const name = normalize(entry.normalizedName || entry.name);
    const nameTokens = name.split(' ');
    const matchesAllTokens = queryTokens.every((token) => name.includes(token));
    if (!matchesAllTokens) continue;

    const everyTokenStartsWord = queryTokens.every((token) =>
      nameTokens.some((nameToken) => nameToken.startsWith(token)),
    );
    const phraseRank =
      name === text
        ? 0
        : name.startsWith(text)
          ? 10
          : everyTokenStartsWord
            ? 20 +
              (queryTokens.length > 1 && !name.startsWith(queryTokens[0])
                ? 2
                : 0)
            : 30;
    const candidate = {
      ...entry,
      score: typeRank[entry.type] * 100 + phraseRank,
    };
    results.push(candidate);
  }
  return results.sort(
    (left, right) =>
      left.score - right.score || left.name.localeCompare(right.name),
  );
}

export type SearchType = SearchResult['type'];

/** Result counts per type, for the filter chips above the suggestions. */
export function countSearchTypes(results: SearchResult[]) {
  const counts: Record<SearchType, number> = { table: 0, measure: 0, column: 0 };
  for (const result of results) counts[result.type]++;
  return counts;
}

/** Narrows results to one type; a filter that no longer matches anything falls back to all results. */
export function filterSearchType(results: SearchResult[], type: SearchType | 'all') {
  if (type === 'all') return { type, results };
  const filtered = results.filter((result) => result.type === type);
  return filtered.length ? { type, results: filtered } : { type: 'all' as const, results };
}
