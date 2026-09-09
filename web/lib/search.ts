import type { SearchEntry } from './model-types';

export type SearchResult = SearchEntry & { score: number };

const MAX_RESULTS = 8;

const normalize = (value: string) =>
  value.trim().toLowerCase().replace(/\s+/g, ' ');

// Keep only the best eight, preserving the previous exact/prefix/type/name order.
export function rankSearch(
  entries: SearchEntry[],
  query: string,
  showHidden: boolean,
): SearchResult[] {
  const text = normalize(query);
  if (!text) return [];
  const queryTokens = text.split(' ');
  const typeRank = { table: 0, measure: 1, column: 2 };
  const best: SearchResult[] = [];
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
      score: phraseRank + typeRank[entry.type],
    };
    const index = best.findIndex(
      (other) =>
        candidate.score < other.score ||
        (candidate.score === other.score &&
          candidate.name.localeCompare(other.name) < 0),
    );
    if (index >= 0) best.splice(index, 0, candidate);
    else if (best.length < 8) best.push(candidate);
    if (best.length > MAX_RESULTS) best.pop();
  }
  return best;
}
