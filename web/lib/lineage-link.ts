import { MAX_LINEAGE_DEPTH } from './measure-lineage.ts';

/** Lineage state carried in the page URL, so a view can be shared or bookmarked.
 *  `measure` is the measure name: readable, and unique within a model. A column is named with its table
 *  (`column=Fact Billing[Amount]`), since column names repeat across tables. */
export type LineageLink = { measure: string; column?: { table: string; name: string }; up: number; down: number };

const KEYS = ['view', 'measure', 'column', 'uses', 'usedby'] as const;
const depth = (value: string | null) => {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= 1 ? Math.min(MAX_LINEAGE_DEPTH, parsed) : 1;
};

/** `?view=lineage&measure=Total+Leakage&uses=2&usedby=1`; returns null unless the Lineage view was linked. */
export function readLineageLink(search: string): LineageLink | null {
  const params = new URLSearchParams(search);
  if (params.get('view') !== 'lineage') return null;
  const link: LineageLink = { measure: params.get('measure') ?? '', up: depth(params.get('uses')), down: depth(params.get('usedby')) };
  const column = params.get('column');
  // "Table[Column]": the table ends at the first "[" (column names may contain brackets, table names here don't).
  const open = column?.indexOf('[') ?? -1;
  if (column && open > 0 && column.endsWith(']'))
    return { ...link, measure: '', column: { table: column.slice(0, open), name: column.slice(open + 1, -1) } };
  return link;
}

/** Writes (or, with null, removes) the Lineage parameters, leaving others such as `model` intact. */
export function writeLineageLink(url: URL, link: LineageLink | null) {
  for (const key of KEYS) url.searchParams.delete(key);
  if (!link) return url;
  url.searchParams.set('view', 'lineage');
  if (link.column) {
    url.searchParams.set('column', `${link.column.table}[${link.column.name}]`);
    url.searchParams.set('uses', String(link.up));
    url.searchParams.set('usedby', String(link.down));
  } else if (link.measure) {
    url.searchParams.set('measure', link.measure);
    url.searchParams.set('uses', String(link.up));
    url.searchParams.set('usedby', String(link.down));
  }
  return url;
}
