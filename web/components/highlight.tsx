import { Fragment } from 'react';

/** Marks every occurrence of each search word, merging overlaps. */
export function Highlight({ text, query }: { text: string; query: string }) {
  const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!tokens.length) return <>{text}</>;

  const ranges: Array<[number, number]> = [];
  for (const token of tokens) {
    let start = text.toLowerCase().indexOf(token);
    while (start >= 0) {
      ranges.push([start, start + token.length]);
      start = text.toLowerCase().indexOf(token, start + token.length);
    }
  }
  if (!ranges.length) return <>{text}</>;
  ranges.sort((a, b) => a[0] - b[0] || b[1] - a[1]);
  const merged = ranges.reduce<Array<[number, number]>>((result, range) => {
    const previous = result[result.length - 1];
    if (previous && range[0] <= previous[1])
      previous[1] = Math.max(previous[1], range[1]);
    else result.push([...range]);
    return result;
  }, []);
  return (
    <>
      {merged.map(([start, end], index) => (
        <Fragment key={`${start}-${end}`}>
          {index === 0 && text.slice(0, start)}
          {index > 0 && text.slice(merged[index - 1][1], start)}
          <mark>{text.slice(start, end)}</mark>
          {index === merged.length - 1 && text.slice(end)}
        </Fragment>
      ))}
    </>
  );
}
