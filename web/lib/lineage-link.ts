import { MAX_LINEAGE_DEPTH } from './measure-lineage.ts';

/** Lineage state carried in the page URL, so a view can be shared or bookmarked.
 *  `measure` is the measure name: readable, and unique within a model. */
export type LineageLink = { measure: string; up: number; down: number };

const KEYS = ['view', 'measure', 'uses', 'usedby'] as const;
const depth = (value: string | null) => {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= 1 ? Math.min(MAX_LINEAGE_DEPTH, parsed) : 1;
};

/** `?view=lineage&measure=Total+Leakage&uses=2&usedby=1`; returns null unless the Lineage view was linked. */
export function readLineageLink(search: string): LineageLink | null {
  const params = new URLSearchParams(search);
  if (params.get('view') !== 'lineage') return null;
  return { measure: params.get('measure') ?? '', up: depth(params.get('uses')), down: depth(params.get('usedby')) };
}

/** Writes (or, with null, removes) the Lineage parameters, leaving others such as `model` intact. */
export function writeLineageLink(url: URL, link: LineageLink | null) {
  for (const key of KEYS) url.searchParams.delete(key);
  if (!link) return url;
  url.searchParams.set('view', 'lineage');
  if (link.measure) {
    url.searchParams.set('measure', link.measure);
    url.searchParams.set('uses', String(link.up));
    url.searchParams.set('usedby', String(link.down));
  }
  return url;
}
