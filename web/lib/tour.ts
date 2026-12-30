import type { ModelLink, ModelTable } from './model-types.ts';

/** The short tour for new users: its words, when it is offered, and where its card goes. */
export type TourStepId = 'welcome' | 'model' | 'graph' | 'search' | 'relationships' | 'table' | 'lineage';
export type TourItemId = 'source' | 'processing' | 'columns' | 'measures' | 'partitions';
/** `{Ctrl}` in a line is drawn as a key. */
export type TourStep = {
  id: TourStepId;
  title: string;
  lines?: string[];
  items?: { id: TourItemId; name: string; text: string }[];
};

export const TOUR_STEPS: TourStep[] = [
  {
    id: 'welcome',
    title: 'Analysis Dictionary',
    lines: ['See what’s inside our data models: tables, measures and how they connect.', 'Want a quick look around?'],
  },
  { id: 'model', title: 'Models', lines: ['Switch between models here.'] },
  {
    id: 'graph',
    title: 'Every sphere is a table',
    lines: ['Drag to rotate, scroll to zoom.', 'Click one to open its details and relationships.'],
  },
  { id: 'search', title: 'Just search', lines: ['Find any table, measure or column.', 'Press {Ctrl} {K} to jump here.'] },
  {
    id: 'relationships',
    title: 'Relationships',
    lines: ['Opening a table shows every table it connects to.', 'Click a connected table to open it.'],
  },
  {
    id: 'table',
    title: 'Table details',
    items: [
      { id: 'source', name: 'Source', text: 'Where its data comes from' },
      { id: 'processing', name: 'Processing', text: 'When it last ran' },
      { id: 'columns', name: 'Columns', text: 'Names and types' },
      { id: 'measures', name: 'Measures', text: 'Click for the formula' },
      { id: 'partitions', name: 'Partitions', text: 'How the table is split' },
    ],
  },
  { id: 'lineage', title: 'Measure lineage', lines: ['See what a measure is calculated from, and what depends on it.'] },
];

export const TOUR_SEEN_KEY = 'analysis-dictionary:tour-seen';

/** Offered once per browser, and never to someone following a link to a table, a measure or the sample data. */
export function offersTour(search: string, seen: string | null): boolean {
  const params = new URLSearchParams(search);
  return seen !== '1' && !params.has('table') && !params.has('view') && !params.has('demo');
}

export function shouldOfferTour(): boolean {
  try {
    return offersTour(location.search, localStorage.getItem(TOUR_SEEN_KEY));
  } catch {
    // With storage blocked the tour would come back on every visit, so it waits to be asked for.
    return false;
  }
}

export function rememberTour() {
  try {
    localStorage.setItem(TOUR_SEEN_KEY, '1');
  } catch {
    // Remembering is a convenience only.
  }
}

/** The table the tour opens: the visible one with the most relationships, a fact table when there is one. */
export function tourTable(tables: ModelTable[], links: ModelLink[]): string {
  const count = new Map<string, number>();
  const visible = tables.filter((table) => !table.hidden);
  for (const link of links)
    for (const id of [link.source, link.target]) count.set(id, (count.get(id) ?? 0) + 1);
  const facts = visible.filter((table) => table.kind === 'fact');
  const pool = facts.length ? facts : visible;
  return pool.reduce<ModelTable | null>(
    (best, table) => (!best || (count.get(table.id) ?? 0) > (count.get(best.id) ?? 0) ? table : best),
    null,
  )?.id ?? '';
}

export type Box = { x: number; y: number; w: number; h: number };
export type Size = { w: number; h: number };
export type CardPlace = { x: number; y: number; arrow: string };

const MARGIN = 16;
/** Between a card and what it points at: room for the arrow. */
const GAP = 48;
const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));

/** Puts the card beside its target with an arrow back to it: right, else below, else left; failing all three it
 *  sits at the bottom with no arrow, in the right corner when the window is wide enough to leave the target in view. */
export function placeCard(target: Box, card: Size, view: Size): CardPlace {
  const midX = target.x + target.w / 2;
  const midY = target.y + target.h / 2;
  const y = clamp(midY - Math.min(48, card.h / 2), MARGIN, view.h - card.h - MARGIN);
  const x = clamp(midX - card.w / 2, MARGIN, view.w - card.w - MARGIN);
  const lineY = clamp(midY, y + 20, y + card.h - 20);
  if (target.x + target.w + GAP + card.w + MARGIN <= view.w) {
    const left = target.x + target.w + GAP;
    return { x: left, y, arrow: `M${left - 6} ${lineY}H${target.x + target.w + 8}` };
  }
  if (target.y + target.h + GAP + card.h + MARGIN <= view.h) {
    const top = target.y + target.h + GAP;
    const lineX = clamp(midX, x + 20, x + card.w - 20);
    return { x, y: top, arrow: `M${lineX} ${top - 6}V${target.y + target.h + 8}` };
  }
  if (target.x - GAP - card.w >= MARGIN) {
    const left = target.x - GAP - card.w;
    return { x: left, y, arrow: `M${left + card.w + 6} ${lineY}H${target.x - 8}` };
  }
  const wide = view.w >= card.w * 3;
  return { x: wide ? view.w - card.w - MARGIN : x, y: view.h - card.h - MARGIN, arrow: '' };
}
