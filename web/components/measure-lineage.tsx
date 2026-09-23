'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  Code,
  Copy,
  Maximize2,
  Minus,
  Plus,
  Search,
  X,
} from 'lucide-react';
import { loadDax, loadLineage, loadTableDetail } from '@/lib/model-loader';
import {
  lineageNeighborhood,
  lineageNodeId,
  visibleLineage,
} from '@/lib/measure-lineage';
import type {
  LineageNode,
  LineageSnapshot,
  ModelTable,
} from '@/lib/model-types';
import { DaxCode } from './dax-code';
import { FloatingDax } from './floating-dax';
import './measure-lineage.css';

type Props = {
  path?: string;
  initialId: string;
  initialName: string;
  motionReduced: boolean;
  tables: ModelTable[];
  preferredTableId?: string;
  showHidden: boolean;
  onShowHiddenChange: (value: boolean) => void;
  onSelect: (node: LineageNode) => void;
};
type Positioned = LineageNode & { x: number; y: number; opacity: number };
type Frame = {
  nodes: Positioned[];
  edges: { source: string; target: string }[];
  width: number;
  height: number;
};
const empty: Frame = { nodes: [], edges: [], width: 800, height: 400 };

export function MeasureLineage({
  path,
  initialId,
  motionReduced,
  tables,
  preferredTableId,
  showHidden,
  onShowHiddenChange,
  onSelect,
}: Props) {
  const viewport = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const [data, setData] = useState<LineageSnapshot>();
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const root = initialId;
  const [up, setUp] = useState(1),
    [down, setDown] = useState(1);
  const [query, setQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [hover, setHover] = useState('');
  const [drawer, setDrawer] = useState(false);
  const [dax, setDax] = useState('');
  const [daxError, setDaxError] = useState('');
  const [daxRetry, setDaxRetry] = useState(0);
  const [copied, setCopied] = useState(false);
  const [size, setSize] = useState({ width: 1000, height: 600 });
  const [scale, setScale] = useState(1);
  const [history, setHistory] = useState<
    { node: LineageNode; up: number; down: number }[]
  >([]);
  const [frame, setFrame] = useState<Frame>(empty);
  const frameRef = useRef(frame);

  useEffect(() => {
    const el = viewport.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) =>
      setSize({
        width: entry.contentRect.width,
        height: entry.contentRect.height,
      }),
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    const keyboard = (event: KeyboardEvent) => {
      if (
        (event.ctrlKey || event.metaKey) &&
        event.key.toLowerCase() === 'k' &&
        viewport.current?.getClientRects().length
      ) {
        event.preventDefault();
        search.current?.focus();
        setSearchOpen(true);
      }
    };
    window.addEventListener('keydown', keyboard);
    return () => window.removeEventListener('keydown', keyboard);
  }, []);
  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();

    loadLineage(path, controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) setData(value);
      })
      .catch(() => {
        if (!controller.signal.aborted) setError('Lineage could not load.');
      });
    return () => controller.abort();
  }, [path, retry]);
  const visibleData = useMemo(
    () => (data ? visibleLineage(data, showHidden) : undefined),
    [data, showHidden],
  );
  const current = visibleData?.nodes.find((node) => node.id === root);
  const view = useMemo(
    () =>
      visibleData
        ? lineageNeighborhood(visibleData, root, up, down)
        : undefined,
    [visibleData, root, up, down],
  );
  const target = useMemo<Frame>(() => {
    if (!view?.nodes.length) return empty;
    const levels = [...new Set(view.nodes.map((n) => n.level))].sort(
      (a, b) => a - b,
    );
    const height = Math.max(
      340,
      ...levels.map(
        (level) => view.nodes.filter((n) => n.level === level).length * 94 + 80,
      ),
    );
    return {
      width: levels.length * 290 + 60,
      height,
      edges: view.edges,
      nodes: view.nodes.map((node) => {
        const peers = view.nodes.filter((n) => n.level === node.level);
        return {
          ...node,
          opacity: 1,
          x: levels.indexOf(node.level) * 290 + 60,
          y:
            (height - peers.length * 94) / 2 +
            peers.findIndex((n) => n.id === node.id) * 94,
        };
      }),
    };
  }, [view]);
  useEffect(() => {
    const from = {
      ...frameRef.current,
      nodes: frameRef.current.nodes.filter((n) => showHidden || !n.hidden),
    };
    if (motionReduced || !from.nodes.length) {
      frameRef.current = target;
      setFrame(target);
      return;
    }
    const old = new Map(from.nodes.map((n) => [n.id, n]));
    const next = new Map(target.nodes.map((n) => [n.id, n]));
    const ids = new Set([...old.keys(), ...next.keys()]);
    const edges = [
      ...new Map(
        [...from.edges, ...target.edges].map((e) => [
          JSON.stringify([e.source, e.target]),
          e,
        ]),
      ).values(),
    ];
    const start = performance.now();
    let raf = 0;
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / 250),
        ease = t * t * (3 - 2 * t);
      const nodes = [...ids].map((id) => {
        const a = old.get(id) ?? { ...next.get(id)!, opacity: 0 };
        const b = next.get(id) ?? { ...a, opacity: 0 };
        return {
          ...b,
          x: a.x + (b.x - a.x) * ease,
          y: a.y + (b.y - a.y) * ease,
          opacity: a.opacity + (b.opacity - a.opacity) * ease,
        };
      });
      const value =
        t === 1
          ? target
          : {
              nodes,
              edges,
              width: from.width + (target.width - from.width) * ease,
              height: from.height + (target.height - from.height) * ease,
            };
      frameRef.current = value;
      setFrame(value);
      if (t < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, motionReduced, showHidden]);
  useEffect(() => {
    if (!drawer || !current) return;
    const controller = new AbortController();

    (async () => {
      await Promise.resolve();
      if (controller.signal.aborted) return;
      setDax('');
      setDaxError('');
      setCopied(false);
      const table = tables.find((t) => t.id === current.tableId);
      if (!table) throw new Error();
      const detail = table.detailPath
        ? await loadTableDetail(table.detailPath, controller.signal)
        : table;
      const measure = detail.measures?.find(
        (m) => lineageNodeId(table.id, m.id) === current.id,
      );
      if (!measure) throw new Error();
      const text = measure.daxPath
        ? (await loadDax(measure.daxPath, controller.signal))[measure.id]
        : measure.expression;
      if (text === undefined) throw new Error();
      if (!controller.signal.aborted) setDax(text);
    })().catch(() => {
      if (!controller.signal.aborted) setDaxError('DAX could not load.');
    });
    return () => controller.abort();
  }, [drawer, current, tables, daxRetry]);
  const focus = (node: LineageNode) => {
    if (current && node.id !== root)
      setHistory((h) => [...h.slice(-49), { node: current, up, down }]);
    onSelect(node);
    setQuery('');
    setSearchOpen(false);
    setHover('');
  };
  const results = useMemo(() => {
    const words = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
    return (visibleData?.nodes ?? [])
      .filter((n) =>
        words.every((w) =>
          (n.name + ' ' + n.tableName).toLowerCase().includes(w),
        ),
      )
      .sort(
        (a, b) =>
          Number(b.tableId === preferredTableId) -
            Number(a.tableId === preferredTableId) ||
          a.name.localeCompare(b.name),
      )
      .slice(0, 30);
  }, [visibleData, query, preferredTableId]);
  const related = new Set([
    hover,
    ...frame.edges
      .filter((e) => e.source === hover || e.target === hover)
      .flatMap((e) => [e.source, e.target]),
  ]);
  const zoomTo = (value: number, center = false) => {
    const next = Math.max(0.15, Math.min(2.5, value));
    const el = viewport.current;
    if (!el) return;
    const worldX =
      (el.scrollLeft +
        size.width / 2 -
        Math.max(size.width, frame.width * scale) / 2) /
      scale;
    const worldY =
      (el.scrollTop +
        size.height / 2 -
        Math.max(size.height, frame.height * scale + 100) / 2 -
        20) /
      scale;
    setScale(next);
    requestAnimationFrame(() =>
      el.scrollTo({
        left: center
          ? 0
          : worldX * next +
            Math.max(size.width, frame.width * next) / 2 -
            size.width / 2,
        top: center
          ? 0
          : worldY * next +
            Math.max(size.height, frame.height * next + 100) / 2 +
            20 -
            size.height / 2,
        behavior: 'instant',
      }),
    );
  };
  const previous = history.findLastIndex((h) => showHidden || !h.node.hidden);
  const depthControl = (
    side: 'Uses' | 'Used by',
    value: number,
    update: (v: number) => void,
  ) => (
    <div className="lineage-depth">
      <span>
        {side}
        <small>
          {value} {value === 1 ? 'level' : 'levels'}
        </small>
      </span>
      <button
        disabled={value === 1}
        aria-label={side + ': collapse one generation'}
        title="Collapse one generation"
        onClick={() => update(value - 1)}
      >
        <Minus size={15} />
      </button>
      <button
        disabled={value === 3}
        aria-label={side + ': expand one generation'}
        title="Expand one generation"
        onClick={() => update(value + 1)}
      >
        <Plus size={15} />
      </button>
    </div>
  );
  return (
    <section
      className={'lineage-workspace ' + (motionReduced ? 'motion-reduced' : '')}
      aria-label="Measure lineage"
    >
      <div className="lineage-toolbar">
        <button
          aria-label="Previous measure"
          title="Previous measure"
          disabled={previous < 0}
          onClick={() => {
            const entry = history[previous];
            setHistory((h) => h.slice(0, previous));
            setUp(entry.up);
            setDown(entry.down);
            onSelect(entry.node);
            setHover('');
          }}
        >
          <ArrowLeft size={17} />
        </button>
        <div className="lineage-search">
          <Search size={16} />
          <input
            ref={search}
            aria-label="Search measures for lineage"
            placeholder="Find a measure…"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSearchOpen(true);
            }}
            onFocus={() => setSearchOpen(true)}
            onBlur={(e) => {
              if (!e.currentTarget.parentElement?.contains(e.relatedTarget))
                setSearchOpen(false);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') setSearchOpen(false);
              if (e.key === 'Enter' && results[0]) focus(results[0]);
            }}
          />
          {searchOpen && (
            <div
              className="lineage-results"
              onBlur={(e) => {
                if (!e.currentTarget.parentElement?.contains(e.relatedTarget))
                  setSearchOpen(false);
              }}
            >
              {results.map((n) => (
                <button key={n.id} onClick={() => focus(n)}>
                  <strong>{n.name}</strong>
                  <small>{n.tableName}</small>
                </button>
              ))}
              {!results.length && <p>No measures found.</p>}
            </div>
          )}
        </div>
        <label className="lineage-hidden">
          <input
            type="checkbox"
            checked={showHidden}
            onChange={(e) => onShowHiddenChange(e.target.checked)}
          />
          Show hidden objects
        </label>
      </div>
      <div className="lineage-stage">
        <div className="lineage-zoom" aria-label="Lineage zoom controls">
          <button
            title="Zoom out"
            aria-label="Zoom out"
            disabled={scale <= 0.15}
            onClick={() => zoomTo(scale / 1.2)}
          >
            <Minus size={17} />
          </button>
          <button
            title="Zoom in"
            aria-label="Zoom in"
            disabled={scale >= 2.5}
            onClick={() => zoomTo(scale * 1.2)}
          >
            <Plus size={17} />
          </button>
          <button
            title="Fit view"
            aria-label="Fit view"
            onClick={() =>
              zoomTo(
                Math.min(
                  1,
                  (size.width - 40) / frame.width,
                  (size.height - 100) / frame.height,
                ),
                true,
              )
            }
          >
            <Maximize2 size={17} />
          </button>
        </div>
        {current && (
          <div className="lineage-depth-controls">
            {depthControl('Uses', up, setUp)}
            {depthControl('Used by', down, setDown)}
          </div>
        )}
        <div
          ref={viewport}
          className="lineage-viewport"
          aria-label="Lineage diagram; scroll to explore"
        >
          {!path || data?.status === 'unavailable' ? (
            <p className="lineage-message">
              Run the updated extractor to capture measure lineage.
            </p>
          ) : error ? (
            <p className="lineage-message" role="alert">
              {error}{' '}
              <button
                onClick={() => {
                  setError('');
                  setRetry((v) => v + 1);
                }}
              >
                Retry
              </button>
            </p>
          ) : !data ? (
            <p className="lineage-message">Loading lineage…</p>
          ) : !current ? (
            <div className="lineage-message">
              <Code size={30} />
              <h2>Choose a measure to explore</h2>
              <p>Search above to open its lineage.</p>
            </div>
          ) : (
            <div
              className="lineage-board-space"
              style={{
                width: Math.max(size.width, frame.width * scale),
                height: Math.max(size.height, frame.height * scale + 100),
              }}
            >
              <div
                className="lineage-board"
                style={{
                  width: frame.width,
                  height: frame.height,
                  transform: 'translate(-50%, -50%) scale(' + scale + ')',
                }}
              >
                <svg
                  width={frame.width}
                  height={frame.height}
                  aria-hidden="true"
                >
                  <defs>
                    <marker
                      id="lineage-arrow"
                      viewBox="0 0 10 10"
                      refX="9"
                      refY="5"
                      markerWidth="5"
                      markerHeight="5"
                      orient="auto-start-reverse"
                    >
                      <path d="M 0 0 L 10 5 L 0 10 z" fill="currentColor" />
                    </marker>
                  </defs>
                  {frame.edges.map((e) => {
                    const a = frame.nodes.find((n) => n.id === e.source),
                      b = frame.nodes.find((n) => n.id === e.target);
                    if (!a || !b) return null;
                    const forward = b.x > a.x,
                      x1 = a.x + (forward ? 220 : 0),
                      x2 = b.x + (forward ? 0 : 220),
                      bend = forward ? 40 : -40;
                    return (
                      <path
                        key={JSON.stringify([e.source, e.target])}
                        d={
                          'M' +
                          x1 +
                          ',' +
                          (a.y + 36) +
                          ' C' +
                          (x1 + bend) +
                          ',' +
                          (a.y + 36) +
                          ' ' +
                          (x2 - bend) +
                          ',' +
                          (b.y + 36) +
                          ' ' +
                          x2 +
                          ',' +
                          (b.y + 36)
                        }
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.4"
                        markerEnd="url(#lineage-arrow)"
                        opacity={
                          Math.min(a.opacity, b.opacity) *
                          (hover && e.source !== hover && e.target !== hover
                            ? 0.15
                            : 1)
                        }
                      />
                    );
                  })}
                </svg>
                {frame.nodes
                  .filter((n) => showHidden || !n.hidden)
                  .map((n) => (
                    <div
                      key={n.id}
                      className={
                        'lineage-node-position ' +
                        (n.id === root ? 'is-root' : '')
                      }
                      style={{
                        transform: 'translate(' + n.x + 'px,' + n.y + 'px)',
                        opacity:
                          n.opacity * (hover && !related.has(n.id) ? 0.25 : 1),
                        pointerEvents: n.opacity < 0.5 ? 'none' : undefined,
                      }}
                    >
                      <button
                        className={
                          'lineage-node ' + (n.id === root ? 'is-root' : '')
                        }
                        onClick={() => focus(n)}
                        onMouseEnter={() => setHover(n.id)}
                        onMouseLeave={() => setHover('')}
                        onFocus={() => setHover(n.id)}
                        onBlur={() => setHover('')}
                        aria-current={n.id === root ? 'true' : undefined}
                        aria-label={'Explore ' + n.tableName + ': ' + n.name}
                        title={n.tableName + ' · ' + n.name}
                      >
                        <small>
                          {n.tableName}
                          {n.hidden ? ' · Hidden' : ''}
                        </small>
                        <strong>{n.name}</strong>
                      </button>
                      {n.id === root && (
                        <button
                          className="lineage-open-dax"
                          title="View DAX"
                          aria-label="View DAX"
                          aria-expanded={drawer}
                          onClick={() => setDrawer((v) => !v)}
                        >
                          <Code size={16} />
                        </button>
                      )}
                    </div>
                  ))}
              </div>
            </div>
          )}
        </div>
        {current && view && (!view.edges.length || view.omitted > 0) && (
          <div className="lineage-status">
            {view.omitted > 0
              ? view.omitted +
                ' more measures outside this view. Explore a connected measure to continue.'
              : 'No connections found.'}
          </div>
        )}
      </div>
      {drawer && current && (
        <FloatingDax
          onClose={() => setDrawer(false)}
          header={
            <>
              <strong>{current.name}</strong>
              <button
                title={copied ? 'Copied' : 'Copy measure definition'}
                aria-label={copied ? 'Copied' : 'Copy measure definition'}
                disabled={!dax}
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(
                      current.name + ' :=\n' + dax,
                    );
                    setCopied(true);
                  } catch {
                    setDaxError(
                      'Copy failed. Select the formula to copy it manually.',
                    );
                  }
                }}
              >
                {copied ? <Check size={15} /> : <Copy size={15} />}
              </button>
              <button aria-label="Close DAX" onClick={() => setDrawer(false)}>
                <X size={18} />
              </button>
            </>
          }
        >
          {daxError && (
            <p role="alert">
              {daxError}{' '}
              <button onClick={() => setDaxRetry((v) => v + 1)}>Retry</button>
            </p>
          )}
          <pre>
            {dax ? <DaxCode code={dax} /> : daxError ? '' : 'Loading DAX…'}
          </pre>
        </FloatingDax>
      )}
    </section>
  );
}
