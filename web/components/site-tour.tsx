'use client';

import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { Boxes, CircleDot, Clock, Columns3, Database, Layers, Orbit, Search, Sigma, Table2, Waypoints, Workflow } from 'lucide-react';
import { TOUR_STEPS, placeCard, type Box, type Size, type TourItemId, type TourStepId } from '@/lib/tour';
import './site-tour.css';

/** A dashed outline, with a label and arrow where there is room for them. */
type Mark = { box: Box; label?: { text: string; x: number; y: number }; arrow?: string };
type Layout = { spot: Box; marks: Mark[]; card: { x: number; y: number } };

const STEP_ICONS: Record<TourStepId, typeof Orbit> = {
  welcome: Orbit,
  model: Boxes,
  graph: CircleDot,
  search: Search,
  relationships: Waypoints,
  table: Table2,
  lineage: Workflow,
};
const ITEM_ICONS: Record<TourItemId, typeof Orbit> = {
  source: Database,
  processing: Clock,
  columns: Columns3,
  measures: Sigma,
  partitions: Layers,
};

const PAD = 6;
const LABEL_HEIGHT = 28;
/** At least as wide as the longest label. */
const LABEL_WIDTH = 176;
/** Narrower than this there is no room beside the side panel for labels and arrows. */
const LABELS_FROM = 1040;

const grow = (box: Box, by: number): Box => ({ x: box.x - by, y: box.y - by, w: box.w + by * 2, h: box.h + by * 2 });
const boxOf = (selector: string): Box | null => {
  const rect = document.querySelector(selector)?.getBoundingClientRect();
  return rect && rect.width && rect.height ? { x: rect.x, y: rect.y, w: rect.width, h: rect.height } : null;
};

/** The part of the page a one-target step points at. */
function targetOf(step: TourStepId): Box | null {
  if (step === 'model') return boxOf('.control-stack .model-picker');
  if (step === 'search') return boxOf('.control-stack .search-wrap');
  if (step === 'lineage') return boxOf('.workspace-switch button:last-of-type');
  const canvas = boxOf('.graph-canvas');
  if (step !== 'graph' || !canvas) return null;
  // The ball of tables follows the height it has, and is wider than tall once it turns.
  const w = Math.min(canvas.w - 32, canvas.h * 0.95);
  const h = Math.min(canvas.h * 0.72, w * 1.1);
  return { x: canvas.x + (canvas.w - w) / 2, y: canvas.y + (canvas.h - h) / 2, w, h };
}

/** The open table's connections lit up at full height, with the card over the dimmed panel beside them. */
function relationshipsLayout(card: Size, view: Size): Layout | null {
  const panel = boxOf('.detail-panel');
  const model = boxOf('.control-stack .model-picker');
  const search = boxOf('.control-stack .search-wrap');
  if (!panel || !model || !search) return null;
  if (panel.x < 40) {
    // On a small screen the panel lies under the graph, and the card goes over it.
    const y = search.y + search.h + 12;
    const cardY = panel.y + 40;
    const box = { x: 16, y, w: view.w - 32, h: Math.max(60, panel.y - 8 - y) };
    const middle = view.w / 2;
    return {
      spot: box,
      marks: [{ box, arrow: `M${middle} ${cardY - 6}V${box.y + box.h + 8}` }],
      card: { x: Math.max(16, middle - card.w / 2), y: cardY },
    };
  }
  const y = model.y - 10;
  const box = { x: 16, y, w: panel.x - 24 - 16, h: view.h - 16 - y };
  const x = panel.x + Math.max(16, Math.min(56, (panel.w - card.w) / 2));
  const middle = box.y + box.h / 2;
  return {
    spot: box,
    marks: [{ box, arrow: `M${x - 6} ${middle}H${box.x + box.w + 8}` }],
    card: { x, y: middle - card.h / 2 },
  };
}

/** The side panel lit up, with its sections outlined and named from the left. */
function tableLayout(card: Size, view: Size): Layout | null {
  const panel = boxOf('.detail-panel');
  if (!panel) return null;
  const bottom = panel.y + panel.h;
  const source = boxOf('.detail-panel .source-line');
  const processed = boxOf('.detail-panel .metric-grid > div:last-child');
  const tabs = boxOf('.detail-panel .field-tabs');
  const list = boxOf('.detail-panel .field-list');
  const partitions = boxOf('.detail-panel .partitions');
  const partitionsBelow = !!partitions && partitions.y + Math.min(partitions.h, 40) > bottom;
  const roomy = view.w >= LABELS_FROM;
  const marks: Mark[] = [];
  const labelEnd = panel.x - 48;
  const add = (box: Box, text: string, labelY: number, arrow: string) =>
    marks.push(roomy ? { box, label: { text, x: labelEnd, y: labelY }, arrow } : { box });

  if (source) {
    const box = grow(source, PAD);
    const y = source.y + source.h / 2;
    add(box, 'Where its data comes from', y, `M${labelEnd} ${y}H${box.x - 4}`);
  }
  if (processed) {
    const box = { x: processed.x + PAD, y: processed.y + PAD, w: processed.w - PAD, h: processed.h - PAD * 2 };
    const y = processed.y + 24;
    // Over the row count, along the gap above the two figures, then down onto the date.
    const over = processed.y - 9;
    const direct = processed.x - panel.x < 60;
    add(box, 'Last processed', y, direct
      ? `M${labelEnd} ${y}H${box.x - 4}`
      : `M${labelEnd} ${y}H${panel.x - 18}V${over}H${box.x + box.w / 2}V${box.y - 3}`);
  }
  if (tabs) {
    const end = list ? list.y + list.h : tabs.y + tabs.h;
    const box = grow({ ...tabs, h: Math.min(end, bottom - (partitionsBelow ? 40 : 14)) - tabs.y }, PAD);
    const y = tabs.y + tabs.h / 2;
    add(box, 'Columns and measures', y, `M${labelEnd} ${y}H${box.x - 4}`);
  }
  if (partitions && !partitionsBelow) {
    const box = grow({ ...partitions, h: Math.min(partitions.h, bottom - partitions.y - PAD) }, PAD / 2);
    const y = partitions.y + Math.min(partitions.h, 48) / 2;
    add(box, 'Partitions', y, `M${labelEnd} ${y}H${box.x - 4}`);
  } else if (partitions && roomy) {
    const y = bottom - 26;
    marks.push({
      box: { x: 0, y: 0, w: 0, h: 0 },
      label: { text: 'Partitions, further down', x: labelEnd, y },
      arrow: `M${labelEnd} ${y}H${panel.x + 34}V${bottom - 5}`,
    });
  }
  let x = (view.w - card.w) / 2;
  let y = panel.y > 40 ? panel.y - card.h - 16 : view.h - card.h - 16;
  if (roomy) {
    // Beside the panel, in the tallest gap between the labels, or left of them when none is tall enough.
    const labels = marks.flatMap(({ label }) => (label ? [label.y] : [])).sort((a, b) => a - b);
    const edges = [panel.y, ...labels, view.h];
    const gaps = edges.slice(1).map((end, at) => ({ middle: (edges[at] + end) / 2, h: end - edges[at] }));
    const gap = gaps.reduce((best, one) => (one.h > best.h ? one : best));
    const fits = gap.h >= card.h + LABEL_HEIGHT + 24;
    x = labelEnd - card.w - (fits ? 0 : LABEL_WIDTH + 16);
    y = fits ? gap.middle - card.h / 2 : (view.h - card.h) / 2;
  }
  return { spot: panel, marks, card: { x: Math.max(16, x), y: Math.max(16, y) } };
}

function layoutOf(step: TourStepId, card: Size): Layout {
  const view = { w: innerWidth, h: innerHeight };
  const middle = { x: (view.w - card.w) / 2, y: (view.h - card.h) / 2 };
  const nowhere = { x: view.w / 2, y: view.h / 2, w: 0, h: 0 };
  if (step === 'relationships' || step === 'table') {
    const open = step === 'table' ? tableLayout(card, view) : relationshipsLayout(card, view);
    return open ?? { spot: nowhere, marks: [], card: middle };
  }
  const target = targetOf(step);
  if (!target) return { spot: nowhere, marks: [], card: middle };
  const box = grow(target, PAD);
  const place = placeCard(box, card, view);
  return { spot: box, marks: [{ box, arrow: place.arrow || undefined }], card: { x: place.x, y: place.y } };
}

type Props = {
  /** Called before a step shows, so the page can open or close the example table. */
  onStep: (step: TourStepId) => void;
  /** `moved`: Back or Forward already changed what the page shows. */
  onClose: (moved?: boolean) => void;
};

/** The short tour: the page dimmed except for one part, and a card about it. The page is not usable meanwhile. */
export function SiteTour({ onStep, onClose }: Props) {
  const [index, setIndex] = useState(0);
  const [layout, setLayout] = useState<Layout | null>(null);
  const card = useRef<HTMLDialogElement>(null);
  const next = useRef<HTMLButtonElement>(null);
  const step = TOUR_STEPS[index];
  const last = index === TOUR_STEPS.length - 1;

  // Followed frame by frame: the panel slides in, its details load, and the window can be resized.
  useEffect(() => {
    let frame = 0;
    let shown = '';
    const follow = () => {
      frame = requestAnimationFrame(follow);
      if (!card.current) return;
      const current = layoutOf(step.id, { w: card.current.offsetWidth, h: card.current.offsetHeight });
      const key = JSON.stringify(current);
      if (key === shown) return;
      shown = key;
      setLayout(current);
    };
    frame = requestAnimationFrame(follow);
    return () => cancelAnimationFrame(frame);
  }, [step.id]);

  const placed = !!layout;
  useEffect(() => {
    if (placed) next.current?.focus({ preventScroll: true });
  }, [placed]);

  const go = (to: number) => {
    if (to < 0) return;
    if (to >= TOUR_STEPS.length) {
      onClose();
      return;
    }
    onStep(TOUR_STEPS[to].id);
    setIndex(to);
  };
  // Every key stays in the tour, so the page's own shortcuts rest until it is closed.
  const onKey = useEffectEvent((event: KeyboardEvent) => {
    event.stopPropagation();
    if (event.key === 'Escape') {
      event.preventDefault();
      onClose();
    } else if (event.key === 'ArrowRight' && !last) {
      event.preventDefault();
      go(index + 1);
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault();
      go(index - 1);
    } else if (event.key === 'Tab') {
      const buttons = [...(card.current?.querySelectorAll('button') ?? [])];
      const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
      event.preventDefault();
      buttons.at((at + (event.shiftKey ? -1 : 1)) % buttons.length)?.focus();
    } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') event.preventDefault();
  });
  // Back or Forward moves the page itself, so the tour makes way.
  const onMoved = useEffectEvent(() => onClose(true));
  useEffect(() => {
    const key = (event: KeyboardEvent) => onKey(event);
    const moved = () => onMoved();
    window.addEventListener('keydown', key, true);
    window.addEventListener('popstate', moved);
    return () => {
      window.removeEventListener('keydown', key, true);
      window.removeEventListener('popstate', moved);
    };
  }, []);

  const spot = layout?.spot;
  const Icon = STEP_ICONS[step.id];
  return (
    <div className="tour">
      {spot && <div className="tour-spot" style={{ left: spot.x, top: spot.y, width: spot.w, height: spot.h }} />}
      {layout && (
        <div key={step.id} aria-hidden="true">
          <svg className="tour-lines">
            <defs>
              <marker id="tour-head" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto">
                <path d="M1 1 L9 5 L1 9" />
              </marker>
            </defs>
            {layout.marks.map((mark, order) => (
              <g key={mark.label?.text ?? order} style={{ animationDelay: `${order * 230}ms` }}>
                {mark.box.w > 0 && (
                  <rect x={mark.box.x} y={mark.box.y} width={mark.box.w} height={mark.box.h} rx="8" />
                )}
                {mark.arrow && <path d={mark.arrow} markerEnd="url(#tour-head)" />}
              </g>
            ))}
          </svg>
          {layout.marks.map(
            (mark, order) =>
              mark.label && (
                <span
                  key={mark.label.text}
                  className="tour-label"
                  style={{
                    right: `calc(100% - ${mark.label.x}px)`,
                    top: mark.label.y - LABEL_HEIGHT / 2,
                    height: LABEL_HEIGHT,
                    animationDelay: `${order * 230}ms`,
                  }}
                >
                  {mark.label.text}
                </span>
              ),
          )}
        </div>
      )}
      <dialog
        open
        ref={card}
        className={`tour-card ${index === 0 ? 'welcome' : ''} ${placed ? 'placed' : ''}`}
        aria-modal="true"
        aria-labelledby="tour-title"
        aria-describedby="tour-text"
        style={layout ? { left: layout.card.x, top: layout.card.y } : undefined}
      >
        <div aria-live="polite">
          <header>
            <Icon size={index === 0 ? 26 : 19} strokeWidth={1.6} aria-hidden="true" />
            <h2 id="tour-title">
              {index === 0 && <small>Welcome to the </small>}
              {step.title}
            </h2>
            {index > 0 && (
              <span className="tour-dots">
                <span>{index} of {TOUR_STEPS.length - 1}</span>
                {TOUR_STEPS.slice(1).map(({ id }) => (
                  <i key={id} className={id === step.id ? 'on' : ''} />
                ))}
              </span>
            )}
          </header>
          <div id="tour-text">
            {step.lines?.map((line) => (
              <p key={line}>{line.split(/\{(.+?)\}/).map((part, at) => (at % 2 ? <kbd key={part}>{part}</kbd> : part))}</p>
            ))}
            {step.items && (
              <ul>
                {step.items.map(({ id, name, text }) => {
                  const ItemIcon = ITEM_ICONS[id];
                  return (
                    <li key={id}>
                      <ItemIcon size={15} strokeWidth={1.7} aria-hidden="true" />
                      <strong>{name}</strong>
                      <span>{text}</span>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
        <div className="tour-buttons">
          {!last && (
            <button type="button" className="tour-skip" onClick={() => onClose()}>
              Skip
            </button>
          )}
          {index > 1 && (
            <button type="button" onClick={() => go(index - 1)}>
              Back
            </button>
          )}
          <button ref={next} type="button" className="tour-next" onClick={() => go(index + 1)}>
            {index === 0 ? 'Show me around' : last ? 'Done' : 'Next'}
          </button>
        </div>
      </dialog>
    </div>
  );
}

/** How long the note after the tour stays, matching its shrinking line in site-tour.css. */
const NOTE_MS = 6600;

/** Says where to find the tour again, then goes away by itself. */
export function TourNote({ onGone }: { onGone: () => void }) {
  const gone = useEffectEvent(onGone);
  useEffect(() => {
    const timer = setTimeout(() => gone(), NOTE_MS);
    return () => clearTimeout(timer);
  }, []);
  return (
    <output className="tour-note">
      You can replay this tour here anytime.
      <i aria-hidden="true" />
    </output>
  );
}
