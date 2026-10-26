'use client';

import { useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  ArrowLeft,
  Focus,
  Eye,
  EyeOff,
  FileCode2,
  Code,
  Maximize2,
  Minus,
  Plus,
  Search,
  X,
} from 'lucide-react';
import { loadDax, loadLineage, loadTableDetail } from '@/lib/model-loader';
import {
  lineageNeighborhood,
  searchLineageMeasures,
  lineageHoverTrace,
  lineageNodeId,
  visibleLineage,
  groupLineageLeaves,
  orderLineagePeers, lineageEdgePath, lineagePeerIndents, lineageRouteSlots, isFocusedLineageEdge, lineageBypassPath,
  lineageCameraTarget, MAX_LINEAGE_DEPTH, lineageDegrees, mostUsedMeasures, pushRecentMeasure, findLineageMeasure,
  findLineageColumn, isColumnNode, describeLineageCount,
} from '@/lib/measure-lineage';
import { Highlight } from './highlight';
import type {
  LineageNode,
  LineageSnapshot,
  ModelTable,
} from '@/lib/model-types';
import { copyToClipboard } from '@/lib/clipboard';
import { DaxCode } from './dax-code';
import { CopyFeedback, CodeLoading } from './ui-motion';
import { FloatingDax } from './floating-dax';
import { DaxReadingDialog } from './dax-reading-dialog';
import './measure-lineage.css';
import { useDiagramZoom } from '@/lib/use-diagram-zoom';
import { FitToScreenIcon } from './fit-to-screen-icon';

type Props = {
  active: boolean;
  path?: string;
  modelId: string;
  initialId: string;
  initialName: string;
  /** Set when the linked node is a column, which is identified by table and name. */
  initialColumnTable?: string;
  initialUp?: number;
  initialDown?: number;
  motionReduced: boolean;
  tables: ModelTable[];
  preferredTableId?: string;
  showHidden: boolean;
  /** Rendered in the toolbar so the model can be changed without leaving Lineage. */
  modelPicker?: ReactNode;
  onShowHiddenChange: (value: boolean) => void;
  onSelect: (node: LineageNode) => void;
  onDepthChange?: (up: number, down: number) => void;
  /** A linked measure name matched nothing in this model. */
  onNameUnresolved?: () => void;
  /** Leave the selected measure and return to the starting page. */
  onClear?: () => void;
};
type Positioned = LineageNode & {
  level: number;
  x: number;
  y: number;
  opacity: number;
  height: number;
  members?: LineageNode[];
};
type Frame = {
  nodes: Positioned[];
  edges: { source: string; target: string }[];
  width: number;
  height: number;
};
const empty: Frame = { nodes: [], edges: [], width: 800, height: 400 };

export function MeasureLineage({
  active,
  path,
  modelId,
  initialId,
  initialName,
  initialColumnTable,
  initialUp = 1,
  initialDown = 1,
  motionReduced,
  tables,
  preferredTableId,
  showHidden,
  modelPicker,
  onShowHiddenChange,
  onSelect,
  onDepthChange,
  onNameUnresolved,
  onClear,
}: Props) {
  const viewport = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const pan = useRef<{ id: number; x: number; y: number; left: number; top: number; moved: boolean; time: number; vx: number; vy: number; lastX: number; lastY: number } | null>(null);
  const momentum = useRef(0);
  const stopMomentum = () => { cancelAnimationFrame(momentum.current); momentum.current = 0; };
  useEffect(() => { stopMomentum(); return stopMomentum; }, [active, initialId, motionReduced]);
  const coast = (vx: number, vy: number) => {
    stopMomentum();
    if (motionReduced) return;
    let last = performance.now();
    const tick = (now: number) => {
      const el = viewport.current;
      if (!el) return;
      const dt = Math.min(32, now - last);
      last = now;
      const x = el.scrollLeft, y = el.scrollTop;
      el.scrollBy({ left: -vx * dt, top: -vy * dt, behavior: 'instant' });
      if (el.scrollLeft === x) vx = 0;
      if (el.scrollTop === y) vy = 0;
      const decay = Math.exp(-dt / 110);
      vx *= decay; vy *= decay;
      if (Math.hypot(vx, vy) > 0.015) momentum.current = requestAnimationFrame(tick);
    };
    momentum.current = requestAnimationFrame(tick);
  };
  const [panning, setPanning] = useState(false);
  const lastCanvasClick = useRef<{ x: number; y: number; time: number } | null>(null);
  const [data, setData] = useState<LineageSnapshot>();
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const root = initialId;
  const [expandedGroups, setExpandedGroups] = useState<ReadonlySet<string>>(
    new Set(),
  );
  const [up, setUpState] = useState(initialUp),
    [down, setDownState] = useState(initialDown);
  const setUp = (value: number) => { setUpState(value); onDepthChange?.(value, down); };
  const setDown = (value: number) => { setDownState(value); onDepthChange?.(up, value); };
  const [focusSelected, setFocusSelected] = useState(true);
  const [query, setQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [hover, setHover] = useState('');
  const [drawer, setDrawer] = useState(false);
  const [dax, setDax] = useState('');
  const [daxError, setDaxError] = useState('');
  const [daxRetry, setDaxRetry] = useState(0);
  const [copyError, setCopyError] = useState('');
  const copyController = useRef<AbortController | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    copyController.current = controller;
    return () => controller.abort();
  }, [root, drawer]);
  const [copied, setCopied] = useState(false);
  useEffect(() => { if (!copied) return; const timer = setTimeout(() => setCopied(false), 1400); return () => clearTimeout(timer); }, [copied]);
  const [readingView, setReadingView] = useState(false);
  const [size, setSize] = useState({ width: 1000, height: 600 });
  const [scale, setScale] = useState(1);
  const [history, setHistory] = useState<LineageNode[]>([]);
  const [frame, setFrame] = useState<Frame>(empty);
  const frameRef = useRef(frame);
  const centeredRoot = useRef('');
  const enteringView = useRef(true);
  const scaleRef = useRef(scale);
  const pendingCamera = useRef<{ left: number; top: number; completedRoot?: string } | null>(null);
  useLayoutEffect(() => {
    scaleRef.current = scale;
    if (active && pendingCamera.current && viewport.current?.clientWidth) {
      const { left, top, completedRoot } = pendingCamera.current;
      viewport.current.scrollTo({ left, top, behavior: 'instant' });
      if (completedRoot) centeredRoot.current = completedRoot;
      pendingCamera.current = null;
    }
  }, [frame, scale, active]);
  useLayoutEffect(() => {
    if (!active) {
      centeredRoot.current = '';
      enteringView.current = true;
      pendingCamera.current = null;
      return;
    }
    const el = viewport.current;
    if (el) setSize({ width: el.clientWidth, height: el.clientHeight });
  }, [active]);

  useEffect(() => {
    const el = viewport.current;
    if (!el) return;
    const observer = new ResizeObserver(() =>
      setSize({
        width: el.clientWidth,
        height: el.clientHeight,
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
  // Shared links name the measure (names are unique within a model), or a column with its table; resolve
  // it to its ID once lineage has loaded. Search all nodes so a hidden one can still be linked.
  useEffect(() => {
    if (!data || initialId || !initialName) return;
    const node = initialColumnTable
      ? findLineageColumn(data.nodes, initialColumnTable, initialName)
      : findLineageMeasure(data.nodes, initialName);
    if (!node) return onNameUnresolved?.();
    if (node.hidden && !showHidden) onShowHiddenChange(true);
    onSelect(node);
  }, [data, initialId, initialName, initialColumnTable, showHidden, onNameUnresolved, onShowHiddenChange, onSelect]);
  const view = useMemo(
    () =>
      visibleData
        ? lineageNeighborhood(visibleData, root, up, down)
        : undefined,
    [visibleData, root, up, down],
  );
  const target = useMemo<Frame>(() => {
    if (!view?.nodes.length) return empty;
    const grouped = groupLineageLeaves(view, expandedGroups);
    grouped.nodes = orderLineagePeers(grouped.nodes, grouped.edges);
    const levels = [...new Set(grouped.nodes.map((n) => n.level))].sort(
      (a, b) => a - b,
    );
    const indents = lineagePeerIndents(grouped.nodes,grouped.edges);
    const columns = new Map<number,number>();
    let boardWidth=60;
    for(const level of levels) {
      columns.set(level,boardWidth);
      const ids=new Set(grouped.nodes.filter(n=>n.level===level).map(n=>n.id));
      const lanes=grouped.edges.filter(e=>ids.has(e.source)&&ids.has(e.target)).length;
      boardWidth+=290+lanes*14+Math.max(0,...grouped.nodes.filter(n=>n.level===level).map(n=>indents.get(n.id)??0));
    }
    const rowGaps=new Map(levels.map(level=>[level,22+8*Math.max(0,...grouped.nodes.filter(n=>n.level===level).map(n=>grouped.edges.filter(e=>e.target===n.id).length-1))]));
    const totals = new Map(
      levels.map((level) => [
        level,
        grouped.nodes
          .filter((n) => n.level === level)
          .reduce((sum, n) => sum + n.height + (rowGaps.get(level) ?? 22), 0),
      ]),
    );
    const height = Math.max(340, ...[...totals.values()].map((h) => h + 80));
    return {
      width: boardWidth,
      height,
      edges: grouped.edges,
      nodes: grouped.nodes.map((node) => {
        const peers = grouped.nodes.filter((n) => n.level === node.level);
        const before = peers
          .slice(
            0,
            peers.findIndex((n) => n.id === node.id),
          )
          .reduce((sum, n) => sum + n.height + (rowGaps.get(node.level) ?? 22), 0);
        return {
          ...node,
          opacity: 1,
          x: columns.get(node.level)! + (indents.get(node.id) ?? 0),
          y: (height - totals.get(node.level)!) / 2 + before,
        };
      }),
    };
  }, [view, expandedGroups]);
  useLayoutEffect(() => {
    const visibleViewport = viewport.current;
    if (!active || !visibleViewport?.clientWidth || !visibleViewport.clientHeight ||
        size.width !== visibleViewport.clientWidth || size.height !== visibleViewport.clientHeight) return;
    const from = {
      ...frameRef.current,
      nodes: frameRef.current.nodes.filter((n) => showHidden || !n.hidden),
    };
    const el = viewport.current;
    const node = target.nodes.find(n => n.id === root);
    const shouldCenter = !!(node && el?.clientWidth && centeredRoot.current !== root);
    const fromScale = scaleRef.current;
    let toScale = fromScale;
    let toX = 0, toY = 0;
    const fromX = (el?.scrollLeft ?? 0) / fromScale;
    const fromY = ((el?.scrollTop ?? 40) - 40) / fromScale;
    if (shouldCenter && node && el) {
      const camera = lineageCameraTarget(target.nodes, node, { width: el.clientWidth, height: el.clientHeight });
      toX = camera.x;
      toY = camera.y;
      toScale = camera.scale;
      el.scrollTo({ left: el.scrollLeft, top: el.scrollTop, behavior: 'instant' });
      // Tooltips are anchored to where a card was; the selection is about to move it.
      window.dispatchEvent(new Event('ui-tooltips:hide'));
    }
    // Same measure, new layout (depth, hidden objects, groups): keep the selected card fixed on
    // screen. The board's top-left never moves within its scroll space, so scrolling by the
    // card's own movement is enough.
    const anchorFrom = shouldCenter ? undefined : from.nodes.find(n => n.id === root);
    const anchorLeft = el?.scrollLeft ?? 0, anchorTop = el?.scrollTop ?? 0;
    const moveCamera = (ease: number) => {
      if (!shouldCenter) {
        if (!anchorFrom || !node) return;
        pendingCamera.current = {
          left: anchorLeft + (node.x - anchorFrom.x) * ease * fromScale,
          top: anchorTop + (node.y - anchorFrom.y) * ease * fromScale,
        };
        return;
      }
      const zoom = fromScale + (toScale - fromScale) * ease;
      setScale(zoom);
      pendingCamera.current = {
        left: (fromX + (toX - fromX) * ease) * zoom,
        top: (fromY + (toY - fromY) * ease) * zoom + 40,
        completedRoot: ease === 1 ? root : undefined,
      };
    };
    if (motionReduced || !from.nodes.length || enteringView.current) {
      enteringView.current = false;
      moveCamera(1);
      frameRef.current = target;
      setFrame({ ...target });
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
      moveCamera(ease);
      frameRef.current = value;
      setFrame(value);
      if (t < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, motionReduced, showHidden, root, size, active]);
  useEffect(() => {
    if (!drawer || !current || isColumnNode(current)) return;
    const controller = new AbortController();

    (async () => {
      await Promise.resolve();
      if (controller.signal.aborted) return;
      setDax('');
      setDaxError('');
      setCopyError('');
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
      setHistory((h) => [...h.slice(-49), current]);
    onSelect(node);
    setQuery('');
    setSearchOpen(false);
    setHover('');
  };
  // Back to the starting page. The measure joins the back history, so ← returns to it.
  const deselect = () => {
    if (!current || !onClear) return;
    setHistory((h) => [...h.slice(-49), current]);
    setDrawer(false);
    setSearchOpen(false);
    setQuery('');
    setHover('');
    // The board unmounts, so coming back must re-centre rather than keep an old scroll.
    centeredRoot.current = '';
    window.dispatchEvent(new Event('ui-tooltips:hide'));
    onClear();
  };
  const copyDefinition = async () => {
    if (!current || !dax) return;
    const signal = copyController.current?.signal;
    const ok = await copyToClipboard(current.name + ' :=\n' + dax);
    if (signal?.aborted) return;
    setCopied(ok);
    setCopyError(ok ? '' : 'Copy failed. Select the formula to copy it manually.');
  };
  // Escape closes whatever is open first; only with nothing open does it deselect.
  const onEscape = useEffectEvent((event: KeyboardEvent) => {
    if (event.key !== 'Escape' || event.defaultPrevented || readingView) return;
    if (drawer) return setDrawer(false);
    if (searchOpen) return setSearchOpen(false);
    if (document.querySelector('dialog[open]')) return;
    deselect();
  });
  useEffect(() => {
    if (!active) return;
    const escape = (event: KeyboardEvent) => onEscape(event);
    window.addEventListener('keydown', escape);
    return () => window.removeEventListener('keydown', escape);
  }, [active]);
  const results = useMemo(
    () => searchLineageMeasures(visibleData?.nodes ?? [], query, preferredTableId),
    [visibleData, query, preferredTableId],
  );
  const degrees = useMemo(() => (visibleData ? lineageDegrees(visibleData) : new Map()), [visibleData]);
  // Per-viewer convenience only: storage can be unavailable, so every access is guarded.
  const recentKey = 'analysis-dictionary:lineage-recent:' + modelId;
  const [recentIds, setRecentIds] = useState<string[]>(() => {
    try {
      const stored: unknown = JSON.parse(localStorage.getItem(recentKey) ?? '[]');
      return Array.isArray(stored) ? stored.filter((id): id is string => typeof id === 'string') : [];
    } catch {
      return [];
    }
  });
  const [recorded, setRecorded] = useState('');
  if (current && current.id !== recorded) {
    setRecorded(current.id);
    setRecentIds((previous) => pushRecentMeasure(previous, current.id));
  }
  useEffect(() => {
    try { localStorage.setItem(recentKey, JSON.stringify(recentIds)); } catch { /* storage unavailable */ }
  }, [recentKey, recentIds]);
  // The starting page is always three rows of three: one row of recent measures (when there
  // are any) and most-used measures for the rest, so it fits without scrolling.
  const recent = useMemo(() => {
    const byId = new Map((visibleData?.nodes ?? []).map((node) => [node.id, node]));
    return recentIds.flatMap((id) => byId.get(id) ?? []).slice(0, 3);
  }, [recentIds, visibleData]);
  const suggestions = useMemo(() => {
    if (!visibleData) return [];
    const shown = new Set(recent.map((node) => node.id));
    return mostUsedMeasures(visibleData, degrees, Infinity)
      .filter((node) => !shown.has(node.id))
      .slice(0, recent.length ? 6 : 9);
  }, [visibleData, degrees, recent]);
  const describe = (node: LineageNode) => {
    const degree = degrees.get(node.id);
    if (isColumnNode(node)) return degree?.usedBy ? `read by ${degree.usedBy}` : 'Not read by measures';
    if (!degree || (!degree.uses && !degree.usedBy)) return 'No lineage';
    return [degree.uses && `uses ${degree.uses}`, degree.usedBy && `used by ${degree.usedBy}`].filter(Boolean).join(' · ');
  };
  /** Table line under a name; columns say so, since they look like measures otherwise. */
  const nodeContext = (node: LineageNode) => (isColumnNode(node) ? 'Column · ' : '') + node.tableName;
  const suggestionButton = (node: LineageNode) => (
    <button key={node.id} type="button" onClick={() => focus(node)}>
      <strong>{node.name}</strong>
      <small>{nodeContext(node)}</small>
      <span className="lineage-degree">{describe(node)}</span>
    </button>
  );
  const positions = new Map(frame.nodes.map(node => [node.id, node]));
  const columnRights = new Map<number,number>();
  for(const node of frame.nodes) columnRights.set(node.level, Math.max(columnRights.get(node.level) ?? 0,node.x+220));
  const routeSlots = lineageRouteSlots(frame.nodes, frame.edges);
  const focusedEdges = frame.edges.filter(edge => { const a=positions.get(edge.source), b=positions.get(edge.target); return a && b && (!focusSelected || isFocusedLineageEdge(a.level,b.level)); });
  const hoverTrace = lineageHoverTrace(focusedEdges, hover);
  const related = hoverTrace.nodes;
  const zoomTo = (value: number, center = false) => {
    stopMomentum();
    const next = Math.max(0.15, Math.min(2.5, value));
    const el = viewport.current;
    if (!el) return;
    const worldX =
      (el.scrollLeft +
        size.width / 2 -
        (size.width + frame.width * scale) / 2) /
      scale;
    const worldY =
      (el.scrollTop +
        size.height / 2 -
        (size.height + frame.height * scale + 40) / 2 -
        20) /
      scale;
    setScale(next);
    requestAnimationFrame(() =>
      el.scrollTo({
        left: center
          ? frame.width * next / 2
          : worldX * next +
            (size.width + frame.width * next) / 2 -
            size.width / 2,
        top: center
          ? frame.height * next / 2 + 40
          : worldY * next +
            (size.height + frame.height * next + 40) / 2 +
            20 -
            size.height / 2,
        behavior: 'instant',
      }),
    );
  };
  useDiagramZoom(active && !readingView, factor => zoomTo(scale * factor));
  const fitScale = Math.max(0.15, Math.min(1, (size.width - 40) / frame.width, (size.height - 100) / frame.height));
  const toggleCanvasZoom = (clientX: number, clientY: number) => {
    const el = viewport.current;
    if (!el) return;
    if (scale > fitScale + 0.01) {
      zoomTo(fitScale, true);
      return;
    }
    const rect = el.getBoundingClientRect();
    // Coordinates relative to the board's top-left, before changing scale.
    const x = (el.scrollLeft + clientX - rect.left - size.width / 2) / scale;
    const y = (el.scrollTop + clientY - rect.top - size.height / 2 - 40) / scale;
    // Keep the zoom step proportional to the diagram, even for tall branches.
    const next = Math.min(1.5, fitScale * 1.65);
    setScale(next);
    requestAnimationFrame(() => el.scrollTo({
      left: x * next,
      top: y * next + 40,
      behavior: 'instant',
    }));
  };
  const previous = history.findLastIndex((h) => showHidden || !h.hidden);
  const depthControl = (
    side: 'Uses' | 'Used by',
    value: number,
    update: (v: number) => void,
    depth: { available: number; more: boolean; count: number; columns: number },
  ) => {
    // The chosen depth is kept across measures, but only what exists is shown.
    const shown = Math.min(value, depth.available);
    const atMaximum = shown === MAX_LINEAGE_DEPTH && depth.more;
    const summary = !depth.available
      ? side === 'Uses' ? 'No dependencies' : 'Not used elsewhere'
      : `${describeLineageCount(depth.count - depth.columns, depth.columns)} · ${shown} ${shown === 1 ? 'level' : 'levels'}` +
        (atMaximum ? ' (max)' : '');
    return (
      <div className={'lineage-depth' + (depth.available ? '' : ' is-empty')}>
        <span>
          {side}
          <small>{summary}</small>
        </span>
        <button
          disabled={shown <= 1}
          aria-label={side + ': collapse one generation'}
          title="Collapse one generation"
          onClick={() => update(shown - 1)}
        >
          <Minus size={15} />
        </button>
        <button
          disabled={shown >= depth.available}
          aria-label={side + ': expand one generation'}
          title={
            atMaximum ? `Showing the ${MAX_LINEAGE_DEPTH}-level maximum. Explore a connected measure to go further.`
              : shown >= depth.available ? 'No further generations' : 'Expand one generation'
          }
          onClick={() => update(shown + 1)}
        >
          <Plus size={15} />
        </button>
      </div>
    );
  };
  return (
    <section
      className={'lineage-workspace ' + (motionReduced ? 'motion-reduced' : '')}
      aria-label="Measure lineage"
      onPointerDownCapture={stopMomentum}
    >
      <div className="lineage-toolbar">
        {expandedGroups.size > 0 && <button aria-label="Restore compact groups" title="Restore compact groups" onClick={() => setExpandedGroups(new Set())}><Minus size={16}/></button>}
        <button
          aria-label="Previous measure"
          title="Previous measure"
          disabled={previous < 0}
          onClick={() => {
            const entry = history[previous];
            setHistory((h) => h.slice(0, previous));
            onSelect(entry);
            setHover('');
          }}
        >
          <ArrowLeft size={17} />
        </button>
        {modelPicker}
        <div className="lineage-search">
          <Search size={16} />
          {current && onClear && (
            <span className="lineage-selected">
              <span>{current.name}</span>
              <button
                type="button"
                aria-label={'Clear ' + current.name + ' and return to the starting page'}
                title="Back to the starting page (Esc)"
                onClick={deselect}
              >
                <X size={13} />
              </button>
            </span>
          )}
          <input
            ref={search}
            aria-label="Search measures and columns for lineage"
            placeholder={current ? 'Find another measure or column…' : 'Find a measure or column…'}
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
              if (e.key === 'Escape' && searchOpen) {
                // Handled here: the page-level Escape must not also deselect the measure.
                e.preventDefault();
                setSearchOpen(false);
              }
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
                  <strong><Highlight text={n.name} query={query} /></strong>
                  <small>{nodeContext(n)}</small>
                  <span className="lineage-degree">{describe(n)}</span>
                </button>
              ))}
              {!results.length && <output className="lineage-search-empty">No measures or columns found.</output>}
            </div>
          )}
        </div>
        <div className="lineage-options">
          <button type="button" aria-label="Focus selected measure" aria-pressed={focusSelected}
            title="Focus selected measure: hide same-level and bypass connections"
            onClick={() => setFocusSelected(value => !value)}><Focus size={18} /></button>
          <button type="button" aria-label="Show hidden objects" aria-pressed={showHidden}
            title="Show hidden objects" onClick={() => onShowHiddenChange(!showHidden)}>
            {showHidden ? <Eye size={18} /> : <EyeOff size={18} />}
          </button>
        </div>
      </div>
      {current && view && (
        // Outside the canvas so the controls never sit on top of cards.
        <div className="lineage-depth-controls">
          {depthControl('Uses', up, setUp, view.depth.up)}
          {depthControl('Used by', down, setDown, view.depth.down)}
        </div>
      )}
      <div className="lineage-stage">
        {current && <div className="lineage-zoom" aria-label="Lineage zoom controls">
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
            title="Fit to screen"
            aria-label="Fit to screen"
            onClick={() => zoomTo(fitScale, true)}
          >
            <FitToScreenIcon />
          </button>
        </div>}
        <div
          ref={viewport}
          className={'lineage-viewport' + (current ? ' can-pan' : '') + (panning ? ' is-panning' : '')}
          aria-label="Lineage diagram; drag empty space or scroll to explore"
          onWheel={stopMomentum}
          onPointerDown={event => {
            stopMomentum();
            if (event.pointerType === 'touch' || event.button !== 0 || !current ||
                (event.target as HTMLElement).closest('button, input, a, .lineage-leaf-group')) return;
            const el = event.currentTarget;
            if (el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight) return;
            // Cancel any automatic centering before handing control to the user.
            el.scrollTo({ left: el.scrollLeft, top: el.scrollTop, behavior: 'instant' });
            pan.current = { id: event.pointerId, x: event.clientX, y: event.clientY, left: el.scrollLeft, top: el.scrollTop, moved: false, time: performance.now(), vx: 0, vy: 0, lastX: event.clientX, lastY: event.clientY };
            el.setPointerCapture(event.pointerId);
            setPanning(true);
            event.preventDefault();
          }}
          onPointerMove={event => {
            const start = pan.current;
            if (!start || start.id !== event.pointerId) return;
            if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > 5) start.moved = true;
            if (!start.moved) return;
            const now = performance.now();
            const dt = Math.max(1, now - start.time);
            const dx = event.clientX - start.lastX, dy = event.clientY - start.lastY;
            if (dx || dy) {
              start.vx = Math.max(-1.5, Math.min(1.5, dx / dt));
              start.vy = Math.max(-1.5, Math.min(1.5, dy / dt));
              start.time = now; start.lastX = event.clientX; start.lastY = event.clientY;
            }
            event.currentTarget.scrollTo({
              left: start.left - (event.clientX - start.x),
              top: start.top - (event.clientY - start.y),
              behavior: 'instant',
            });
          }}
          onPointerUp={event => {
            const start = pan.current;
            if (!start || start.id !== event.pointerId) return;
            const clicked = !start.moved && Math.hypot(event.clientX - start.x, event.clientY - start.y) <= 5;
            pan.current = null;
            setPanning(false);
            if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
            if (clicked) {
              const previousClick = lastCanvasClick.current;
              const now = performance.now();
              if (previousClick && now - previousClick.time < 400 &&
                  Math.hypot(event.clientX - previousClick.x, event.clientY - previousClick.y) < 8) {
                lastCanvasClick.current = null;
                toggleCanvasZoom(event.clientX, event.clientY);
              } else {
                lastCanvasClick.current = { x: event.clientX, y: event.clientY, time: now };
              }
            } else {
              lastCanvasClick.current = null;
              if (performance.now() - start.time < 80) coast(start.vx, start.vy);
            }
          }}
          onPointerCancel={() => { pan.current = null; setPanning(false); }}
          onLostPointerCapture={() => { pan.current = null; setPanning(false); }}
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
            <div className="lineage-message lineage-start">
              <Code size={30} />
              <h2>Choose a measure or column to explore</h2>
              <p>
                {suggestions.length || recent.length
                  ? 'Search above, or start from one of these.'
                  : 'Search above to open its lineage.'}
              </p>
              {recent.length > 0 && (
                <section aria-label="Recently viewed measures">
                  <h3>Recently viewed</h3>
                  <div className="lineage-start-list">{recent.map(suggestionButton)}</div>
                </section>
              )}
              {suggestions.length > 0 && (
                <section aria-label="Most used measures">
                  <h3>Most used</h3>
                  <div className="lineage-start-list">{suggestions.map(suggestionButton)}</div>
                </section>
              )}
            </div>
          ) : (
            <div
              className="lineage-board-space"
              style={{
                width: (size.width + frame.width * scale),
                height: (size.height + frame.height * scale + 40),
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
                    const a = positions.get(e.source), b = positions.get(e.target);
                    if (!a || !b) return null;
                    const slot = routeSlots.get(JSON.stringify([e.source,e.target]));
                    const bypass = a.level < 0 && b.level > 0;
                    const bypassPath = bypass ? lineageBypassPath(a,b,columnRights.get(a.level)!, Math.min(...frame.nodes.filter(n=>n.level===b.level).map(n=>n.x)), Math.min(...frame.nodes.map(n=>n.y))-20,slot?.inputIndex??0,slot?.inputCount??1) : undefined;
                    const path = bypassPath ?? lineageEdgePath(a, b, slot?.lane ?? 0, columnRights.get(a.level), slot?.inputIndex ?? 0, slot?.inputCount ?? 1);
                    return (
                      <path
                        key={JSON.stringify([e.source, e.target])}
                        d={path}
                        fill="none"
                        stroke="currentColor"
                        strokeWidth={a.level === b.level || bypass ? 1 : 1.4}
                        style={{transition:motionReduced ? "none" : "opacity 250ms ease-in-out", color:(a.level === b.level || bypass) && !hoverTrace.edges.has(JSON.stringify([e.source, e.target])) ? "#b5b5aa" : undefined}}
                        markerEnd="url(#lineage-arrow)"
                        opacity={
                          (focusSelected && !isFocusedLineageEdge(a.level,b.level) ? 0 : 1) * Math.min(a.opacity, b.opacity) *
                          (hover && !hoverTrace.edges.has(JSON.stringify([e.source, e.target]))
                            ? 0.15
                            : 1)
                        }
                      />
                    );
                  })}
                </svg>
                {frame.nodes
                  .filter((n) => showHidden || !n.hidden)
                  .map((n) =>
                    n.members ? (
                      <section
                        key={n.id}
                        className="lineage-leaf-group"
                        style={{
                          transform: 'translate(' + n.x + 'px,' + n.y + 'px)',
                          height: n.height,
                          opacity: n.opacity * (hover && !related.has(n.id) ? 0.25 : 1),
                        }}
                        aria-label={n.name}
                      >
                        <header>
                          <span>{n.name}</span>
                          <button
                            title="Expand all measures"
                            aria-label="Expand all measures"
                            onClick={() =>
                              setExpandedGroups(
                                (previous) =>
                                  new Set([
                                    ...previous,
                                    n.id.slice('leaf-group:'.length),
                                  ]),
                              )
                            }
                          >
                            <Maximize2 size={13} />
                          </button>
                        </header>
                        <div className="lineage-leaf-rows">
                          {n.members
                            .filter((member) => showHidden || !member.hidden)
                            .map((member) => (
                              <button
                                key={member.id}
                                onClick={() => focus(member)}
                                onMouseEnter={() => setHover(n.id)}
                                onMouseLeave={() => setHover('')}
                                onFocus={() => setHover(n.id)}
                                onBlur={() => setHover('')}
                                title={member.tableName + ' · ' + member.name}
                                aria-label={
                                  'Explore ' +
                                  member.tableName +
                                  ': ' +
                                  member.name
                                }
                              >
                                <span>{member.name}</span>
                                <small>{nodeContext(member)}</small>
                              </button>
                            ))}
                        </div>
                      </section>
                    ) : (
                      <div
                        key={n.id}
                        className={
                          'lineage-node-position ' +
                          (n.id === root ? 'is-root' : '')
                        }
                        style={{
                          transform: 'translate(' + n.x + 'px,' + n.y + 'px)',
                          opacity:
                            n.opacity *
                            (hover && !related.has(n.id) ? 0.25 : 1),
                          pointerEvents: n.opacity < 0.5 ? 'none' : undefined,
                        }}
                      >
                        <button
                          className={
                            'lineage-node ' + (n.id === root ? 'is-root' : '') + (isColumnNode(n) ? ' is-column' : '')
                          }
                          onClick={() => focus(n)}
                          onMouseEnter={() => setHover(n.id)}
                          onMouseLeave={() => setHover('')}
                          onFocus={() => setHover(n.id)}
                          onBlur={() => setHover('')}
                          aria-current={n.id === root ? 'true' : undefined}
                          aria-label={'Explore ' + nodeContext(n) + ': ' + n.name}
                          title={nodeContext(n) + ' · ' + n.name}
                        >
                          {isColumnNode(n) && <span className="lineage-node-tag" aria-hidden="true">column</span>}
                          <small>
                            {n.tableName}
                            {n.hidden ? ' · Hidden' : ''}
                          </small>
                          <strong>{n.name}</strong>
                        </button>
                        {n.id === root && !isColumnNode(n) && (
                          <button
                            className="lineage-open-dax"
                            title="View DAX"
                            aria-label="View DAX"
                            aria-expanded={drawer}
                            onClick={() => setDrawer((v) => !v)}
                          >
                            <FileCode2 size={16} />
                          </button>
                        )}
                      </div>
                    ),
                  )}
              </div>
            </div>
          )}
        </div>
        {current && view && (!view.edges.length || view.omitted > 0) && (
          <div className="lineage-status">
            {view.omitted > 0
              ? view.omitted +
                ' more outside this view. Explore a connected measure to continue.'
              : 'No connections found.'}
          </div>
        )}
      </div>
      {current && !isColumnNode(current) && (
        <FloatingDax
          open={drawer}
          motionReduced={motionReduced}
          onClose={() => setDrawer(false)}
          header={
            <>
              <strong>{current.name}</strong>
              <button
                title="Expand"
                aria-label="Open expanded DAX reading view"
                disabled={!dax}
                onClick={() => setReadingView(true)}
              >
                <Maximize2 size={15} />
              </button>
              <button
                title={copied ? 'Copied' : 'Copy measure definition'}
                aria-label={copied ? 'Copied' : 'Copy measure definition'}
                disabled={!dax}
                onClick={() => void copyDefinition()}
              >
                <CopyFeedback copied={copied} size={15} />
              </button>
              <button aria-label="Close DAX" onClick={() => setDrawer(false)}>
                <X size={18} />
              </button>
            </>
          }
        >
          {copyError && <output>{copyError}</output>}
          {daxError && (
            <p role="alert">
              {daxError}{' '}
              <button onClick={() => setDaxRetry((v) => v + 1)}>Retry</button>
            </p>
          )}
          <pre>
            {dax ? <DaxCode code={dax} /> : daxError ? '' : <CodeLoading />}
          </pre>
        </FloatingDax>
      )}
      {current && !isColumnNode(current) && readingView && (
        <DaxReadingDialog
          label="Measure expression"
          title={current.name}
          expression={dax}
          copied={copied}
          onCopy={() => void copyDefinition()}
          onClose={() => setReadingView(false)}
        />
      )}
    </section>
  );
}
