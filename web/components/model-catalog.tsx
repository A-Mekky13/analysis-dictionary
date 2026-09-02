'use client';

import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type {
  KeyboardEvent as ReactKeyboardEvent,
  PointerEvent as ReactPointerEvent,
  ReactNode,
} from 'react';
import type { ForceGraphMethods, NodeObject } from 'react-force-graph-3d';
import SpriteText from 'three-spritetext';
import * as THREE from 'three';
import {
  Braces,
  Check,
  ChevronDown,
  CircleDot,
  Clipboard,
  Columns3,
  Database,
  EyeOff,
  Focus,
  Info,
  Layers3,
  Maximize2,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import {
  loadDax,
  loadGraph,
  loadModelOptions,
  loadSearch,
  loadTableDetail,
  type ModelOption,
} from '@/lib/model-loader';
import type {
  ModelSnapshot,
  ModelTable,
  SearchEntry,
  TableDetail,
} from '@/lib/model-types';

type GraphNode = NodeObject<ModelTable>;
type SearchResult = SearchEntry & { score: number };
type NodeVisual = { group: THREE.Group; mesh: THREE.Mesh; label?: SpriteText };

const emptyModel: ModelSnapshot = {
  id: '',
  name: 'Loading model',
  capturedAt: new Date(0).toISOString(),
  tables: [],
  links: [],
};
const sphereGeometry = new THREE.SphereGeometry(1, 12, 12);
const materials = {
  background: new THREE.MeshBasicMaterial({
    color: '#d1d1cc',
    transparent: true,
    opacity: 0.58,
  }),
  connected: new THREE.MeshBasicMaterial({
    color: '#686964',
    transparent: true,
    opacity: 0.92,
  }),
  hovered: new THREE.MeshBasicMaterial({ color: '#3d3d3a' }),
  selected: new THREE.MeshBasicMaterial({ color: '#171716' }),
};
sphereGeometry.dispose = () => {};
Object.values(materials).forEach((material) => {
  material.dispose = () => {};
});

const formatNumber = (value: number | null) =>
  value === null
    ? 'Unavailable'
    : new Intl.NumberFormat('en-US', {
        notation: 'compact',
        maximumFractionDigits: 1,
      }).format(value);
const formatDate = (value: string | null) =>
  value === null
    ? 'Unavailable'
    : new Intl.DateTimeFormat('en-GB', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      }).format(new Date(value));
const endpointId = (endpoint: unknown) =>
  typeof endpoint === 'string'
    ? endpoint
    : String((endpoint as { id?: string })?.id ?? '');

function Highlight({ text, query }: { text: string; query: string }) {
  const index = text.toLowerCase().indexOf(query.toLowerCase());
  if (!query || index < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, index)}
      <mark>{text.slice(index, index + query.length)}</mark>
      {text.slice(index + query.length)}
    </>
  );
}

function DaxCode({ code }: { code: string }) {
  const tokens = code.split(
    /(\b(?:VAR|RETURN|CALCULATE|CALCULATETABLE|SUMX|SUM|IF|DIVIDE|FILTER|ALL|SELECTEDVALUE|HASONEFILTER|SWITCH|TRUE|FALSE)\b|'[^']+'|\[[^\]]+\])/gi,
  );
  return (
    <code>
      {tokens.map((token, index) => {
        const keyword =
          /^(VAR|RETURN|CALCULATE|CALCULATETABLE|SUMX|SUM|IF|DIVIDE|FILTER|ALL|SELECTEDVALUE|HASONEFILTER|SWITCH|TRUE|FALSE)$/i.test(
            token,
          );
        const reference = /^'[^']+'$|^\[[^\]]+\]$/.test(token);
        return (
          <span
            key={index}
            className={
              keyword ? 'dax-keyword' : reference ? 'dax-reference' : undefined
            }
          >
            {token}
          </span>
        );
      })}
    </code>
  );
}

function VirtualRows<T>({
  items,
  render,
  threshold = 100,
}: {
  items: T[];
  render: (item: T, index: number) => ReactNode;
  threshold?: number;
}) {
  const [scrollTop, setScrollTop] = useState(0);
  const rowHeight = 42;
  if (items.length <= threshold)
    return (
      <>
        {items.map((item, index) => (
          <Fragment key={index}>{render(item, index)}</Fragment>
        ))}
      </>
    );
  const start = Math.max(0, Math.floor(scrollTop / rowHeight) - 4);
  const end = Math.min(items.length, start + 18);
  return (
    <div
      className="virtual-list"
      onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}
    >
      <div style={{ height: items.length * rowHeight, position: 'relative' }}>
        {items.slice(start, end).map((item, offset) => (
          <div
            key={start + offset}
            style={{
              position: 'absolute',
              inset: `${(start + offset) * rowHeight}px 0 auto`,
              height: rowHeight,
            }}
          >
            {render(item, start + offset)}
          </div>
        ))}
      </div>
    </div>
  );
}

export function ModelCatalog() {
  const graphRef = useRef<ForceGraphMethods<ModelTable> | undefined>();
  const graphAreaRef = useRef<HTMLDivElement | null>(null);
  const visualsRef = useRef(new Map<string, NodeVisual>());
  const hoverProgressRef = useRef(0);
  const pointerTickRef = useRef(0);
  const selectedIdRef = useRef('');
  const navigationRef = useRef(false);
  const navigationTimerRef = useRef(0);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const loadStartedRef = useRef(performance.now());
  const [GraphComponent, setGraphComponent] = useState<
    null | typeof import('react-force-graph-3d').default
  >(null);
  const [graphSize, setGraphSize] = useState<{
    width: number;
    height: number;
  } | null>(null);
  const [modelOptions, setModelOptions] = useState<ModelOption[]>([]);
  const [modelCache, setModelCache] = useState<Record<string, ModelSnapshot>>(
    {},
  );
  const [activeModelId, setActiveModelId] = useState('');
  const [selectedId, setSelectedId] = useState('');
  const [hoveredId, setHoveredId] = useState('');
  const [proximityIds, setProximityIds] = useState<Set<string>>(new Set());
  const [showHidden, setShowHidden] = useState(false);
  const [query, setQuery] = useState('');
  const [searchFocused, setSearchFocused] = useState(false);
  const [activeSearchIndex, setActiveSearchIndex] = useState(0);
  const [recentSearches, setRecentSearches] = useState<string[]>([]);
  const [searchEntries, setSearchEntries] = useState<SearchEntry[]>([]);
  const [details, setDetails] = useState<Record<string, TableDetail>>({});
  const [daxCache, setDaxCache] = useState<
    Record<string, Record<string, string>>
  >({});
  const [panelTab, setPanelTab] = useState<'columns' | 'measures'>('columns');
  const [expandedMeasureId, setExpandedMeasureId] = useState('');
  const [focusedFieldName, setFocusedFieldName] = useState('');
  const [showPartitions, setShowPartitions] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingPhase, setLoadingPhase] = useState('Loading model index');
  const [loadingProgress, setLoadingProgress] = useState(12);
  const [loadingElapsed, setLoadingElapsed] = useState(0);
  const [isNavigating, setIsNavigating] = useState(false);
  const [dataMode, setDataMode] = useState<'extracted' | 'sample'>('extracted');
  const [copiedMeasureId, setCopiedMeasureId] = useState('');
  const [toast, setToast] = useState('');
  const [infoOpen, setInfoOpen] = useState(false);
  const [motionReduced, setMotionReduced] = useState(false);
  const activeModel = modelCache[activeModelId] ?? emptyModel;
  const isLarge = activeModel.tables.length > 150;
  const attachGraph = useCallback(
    (graph: ForceGraphMethods<ModelTable> | null) => {
      if (!graph) {
        graphRef.current = undefined;
        return;
      }
      graph.pauseAnimation();
      graphRef.current = graph;
      requestAnimationFrame(() => {
        if (graphRef.current !== graph) return;
        graph.zoomToFit(500, 8);
        graph.resumeAnimation();
        window.setTimeout(() => {
          if (graphRef.current !== graph || selectedIdRef.current) return;
          const camera = graph.camera() as THREE.PerspectiveCamera;
          graph.cameraPosition(
            {
              x: camera.position.x * 0.62,
              y: camera.position.y * 0.62,
              z: camera.position.z * 0.62,
            },
            { x: 0, y: 0, z: 0 },
            450,
          );
        }, 600);
      });
    },
    [],
  );

  const visibleTables = useMemo(
    () => activeModel.tables.filter((table) => showHidden || !table.hidden),
    [activeModel, showHidden],
  );
  const visibleIds = useMemo(
    () => new Set(visibleTables.map((table) => table.id)),
    [visibleTables],
  );
  useEffect(() => {
    visualsRef.current.forEach((visual, id) => {
      if (!visibleIds.has(id)) {
        if (visual.label) {
          visual.label.material.map?.dispose();
          visual.label.material.dispose();
        }
        visualsRef.current.delete(id);
      }
    });
  }, [visibleIds]);
  const graphData = useMemo(
    () => ({
      nodes: visibleTables.map((table) => ({
        ...table,
        x: table.x,
        y: table.y,
        z: table.z,
        fx: table.x,
        fy: table.y,
        fz: table.z,
      })),
      links: activeModel.links
        .filter(
          (link) => visibleIds.has(link.source) && visibleIds.has(link.target),
        )
        .map((link) => ({ ...link })),
    }),
    [activeModel, visibleIds, visibleTables],
  );

  const neighborMap = useMemo(() => {
    const map = new Map<string, Set<string>>();
    activeModel.links.forEach((link) => {
      if (!map.has(link.source)) map.set(link.source, new Set());
      if (!map.has(link.target)) map.set(link.target, new Set());
      map.get(link.source)!.add(link.target);
      map.get(link.target)!.add(link.source);
    });
    return map;
  }, [activeModel.links]);
  const selectedNeighbors = neighborMap.get(selectedId) ?? new Set<string>();
  const hoveredNeighbors = neighborMap.get(hoveredId) ?? new Set<string>();
  const selectedTable = activeModel.tables.find(
    (table) => table.id === selectedId,
  );
  const selectedDetail = details[selectedId];
  useEffect(() => {
    selectedIdRef.current = selectedId;
  }, [selectedId]);
  const beginNavigation = useCallback(() => {
    window.clearTimeout(navigationTimerRef.current);
    navigationRef.current = true;
    setIsNavigating(true);
    setHoveredId('');
    hoverProgressRef.current = 0;
  }, []);
  const endNavigation = useCallback(() => {
    window.clearTimeout(navigationTimerRef.current);
    navigationTimerRef.current = window.setTimeout(() => {
      navigationRef.current = false;
      setIsNavigating(false);
    }, 140);
  }, []);

  useEffect(() => {
    if (!selectedId) return;
    const timer = window.setTimeout(() => {
      const graph = graphRef.current;
      const node = graphData.nodes.find((item) => item.id === selectedId);
      if (!graph || node?.x === undefined) return;
      const distance = Math.max(
        1,
        Math.hypot(node.x, node.y ?? 0, node.z ?? 0),
      );
      const ratio = 1 + 180 / distance;
      graph.cameraPosition(
        { x: node.x * ratio, y: (node.y ?? 0) * ratio, z: node.z ?? 0 },
        { x: node.x, y: node.y ?? 0, z: node.z ?? 0 },
        motionReduced ? 0 : 650,
      );
    }, 700);
    return () => clearTimeout(timer);
  }, [graphData.nodes, graphSize, motionReduced, selectedId]);

  useEffect(() => {
    import('react-force-graph-3d').then(({ default: Graph }) =>
      setGraphComponent(() => Graph),
    );
  }, []);
  useEffect(() => {
    if (!loading) return;
    const timer = window.setInterval(
      () =>
        setLoadingElapsed((performance.now() - loadStartedRef.current) / 1000),
      100,
    );
    return () => clearInterval(timer);
  }, [loading]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        searchInputRef.current?.focus();
      }
      if (event.key === 'Escape') {
        setQuery('');
        searchInputRef.current?.blur();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(''), 2200);
    return () => clearTimeout(timer);
  }, [toast]);
  useEffect(() => {
    setMotionReduced(
      window.matchMedia('(prefers-reduced-motion: reduce)').matches,
    );
  }, []);
  useEffect(() => {
    const area = graphAreaRef.current;
    if (!area) return;
    const resize = () =>
      setGraphSize({ width: area.clientWidth, height: area.clientHeight });
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(area);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    (async () => {
      try {
        setLoadingPhase('Loading model index');
        setLoadingProgress(14);
        const options = await loadModelOptions(controller.signal);
        setLoadingPhase('Reading model graph');
        setLoadingProgress(42);
        const requested = new URLSearchParams(location.search).get('model');
        const option =
          options.find((item) => item.id === requested) ?? options[0];
        const graph = await loadGraph(option, controller.signal);
        if (controller.signal.aborted) return;
        setLoadingPhase(`Positioning ${graph.tables.length} tables`);
        setLoadingProgress(76);
        setModelOptions(options);
        setModelCache({ [graph.id]: graph });
        setActiveModelId(graph.id);
        const requestedTable = new URLSearchParams(location.search).get(
          'table',
        );
        setSelectedId(
          requestedTable &&
            graph.tables.some((table) => table.id === requestedTable)
            ? requestedTable
            : '',
        );
        setLoadingPhase('Opening graph');
        setLoadingProgress(100);
        window.setTimeout(() => setLoading(false), 220);
      } catch {
        setLoadingPhase('Loading sample fallback');
        setLoadingProgress(58);
        const sample = await import('@/lib/sample-model');
        const graph = sample.sampleSnapshot;
        graph.tables.forEach((table, index) => {
          const angle = index * 2.39996;
          const radius = 35 + index * 2.2;
          table.x = Math.cos(angle) * radius;
          table.y = Math.sin(angle) * radius;
          table.z = ((index % 5) - 2) * 12;
        });
        setDataMode('sample');
        setModelOptions([
          {
            id: graph.id,
            name: graph.name,
            graphPath: '',
            searchPath: '',
            tableCount: graph.tables.length,
            relationshipCount: graph.links.length,
            source: 'sample',
          },
        ]);
        setModelCache({ [graph.id]: graph });
        setActiveModelId(graph.id);
        setLoadingProgress(100);
        window.setTimeout(() => setLoading(false), 180);
      }
    })();
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (!activeModel.searchPath) return;
    const timer = window.setTimeout(() => {
      loadSearch(activeModel.searchPath!)
        .then(setSearchEntries)
        .catch(() => setSearchEntries([]));
    }, 250);
    return () => clearTimeout(timer);
  }, [activeModel.searchPath]);

  useEffect(() => {
    if (!selectedTable || details[selectedTable.id]) return;
    if (!selectedTable.detailPath) {
      setDetails((current) => ({
        ...current,
        [selectedTable.id]: {
          id: selectedTable.id,
          name: selectedTable.name,
          rowCount: selectedTable.rowCount ?? null,
          processedAt: selectedTable.processedAt ?? null,
          sourceObject: selectedTable.sourceObject,
          sourceKind: selectedTable.sourceKind,
          columns: selectedTable.columns ?? [],
          measures: selectedTable.measures ?? [],
          partitions: selectedTable.partitions ?? [],
        },
      }));
      return;
    }
    const controller = new AbortController();
    loadTableDetail(selectedTable.detailPath, controller.signal)
      .then((detail) =>
        setDetails((current) => ({ ...current, [detail.id]: detail })),
      )
      .catch(() => {});
    return () => controller.abort();
  }, [details, selectedTable]);

  const searchResults = useMemo<SearchResult[]>(() => {
    const text = query.trim().toLowerCase();
    if (!text) return [];
    const typeRank = { table: 0, measure: 1, column: 2 };
    return searchEntries
      .filter(
        (entry) =>
          (showHidden || !entry.hidden) && entry.normalizedName.includes(text),
      )
      .map((entry) => ({
        ...entry,
        score:
          (entry.normalizedName === text
            ? 0
            : entry.normalizedName.startsWith(text)
              ? 10
              : 20) + typeRank[entry.type],
      }))
      .sort((a, b) => a.score - b.score || a.name.localeCompare(b.name))
      .slice(0, 8);
  }, [query, searchEntries, showHidden]);
  useEffect(() => setActiveSearchIndex(0), [query]);

  const activeLabelIds = useMemo(() => {
    const ids = new Set(proximityIds);
    if (selectedId) ids.add(selectedId);
    if (hoveredId) ids.add(hoveredId);
    selectedNeighbors.forEach((id) => ids.add(id));
    hoveredNeighbors.forEach((id) => ids.add(id));
    return ids;
  }, [
    hoveredId,
    hoveredNeighbors,
    proximityIds,
    selectedId,
    selectedNeighbors,
  ]);

  const updateVisuals = useCallback(() => {
    visualsRef.current.forEach((visual, id) => {
      const isSelected = id === selectedId,
        isHovered = id === hoveredId;
      const isConnected = selectedNeighbors.has(id) || hoveredNeighbors.has(id);
      visual.mesh.material = isSelected
        ? materials.selected
        : isHovered
          ? materials.hovered
          : isConnected
            ? materials.connected
            : materials.background;
      const degree = neighborMap.get(id)?.size ?? 0;
      const size =
        (isSelected ? 5.8 : isHovered ? 5 : 3.2) +
        Math.min(2.5, Math.sqrt(degree) * 0.72);
      visual.mesh.scale.setScalar(size);
      const shouldLabel = activeLabelIds.has(id);
      if (shouldLabel && !visual.label) {
        const table = activeModel.tables.find((item) => item.id === id);
        if (!table) return;
        const label = new SpriteText(
          table.name.toUpperCase(),
          isSelected || isHovered ? 3.1 : 2.15,
          isSelected || isHovered ? '#f4f4f0' : '#555550',
        );
        label.fontFace = 'Arial';
        label.strokeWidth = 2.2;
        label.strokeColor = isSelected || isHovered ? '#222220' : '#f3f3f0';
        label.position.set(0, -(size + 4), 0);
        visual.group.add(label);
        visual.label = label;
      } else if (!shouldLabel && visual.label) {
        visual.group.remove(visual.label);
        visual.label.material.map?.dispose();
        visual.label.material.dispose();
        visual.label = undefined;
      }
    });
    graphRef.current?.refresh();
  }, [
    activeLabelIds,
    activeModel.tables,
    hoveredId,
    hoveredNeighbors,
    neighborMap,
    selectedId,
    selectedNeighbors,
  ]);
  useEffect(() => {
    const frame = requestAnimationFrame(updateVisuals);
    return () => cancelAnimationFrame(frame);
  }, [updateVisuals]);

  useEffect(() => {
    const started = performance.now();
    const from = hoverProgressRef.current;
    const target = hoveredId && !isNavigating && !motionReduced ? 1 : 0;
    let frame = 0;
    const animate = (time: number) => {
      const t = Math.min(1, (time - started) / 320);
      hoverProgressRef.current =
        from + (target - from) * (1 - Math.pow(1 - t, 3));
      if (t < 1) frame = requestAnimationFrame(animate);
    };
    frame = requestAnimationFrame(animate);
    return () => cancelAnimationFrame(frame);
  }, [hoveredId, isNavigating, motionReduced]);

  const createNode = useCallback((node: object) => {
    const table = node as ModelTable;
    const group = new THREE.Group();
    const mesh = new THREE.Mesh(sphereGeometry, materials.background);
    mesh.scale.setScalar(3.2);
    group.add(mesh);
    visualsRef.current.set(table.id, { group, mesh });
    return group;
  }, []);
  const positionNode = (
    object: THREE.Object3D,
    coords: { x: number; y: number; z: number },
    node: GraphNode,
  ) => {
    let x = coords.x,
      y = coords.y,
      z = coords.z;
    if (
      !navigationRef.current &&
      hoveredId &&
      hoveredNeighbors.has(String(node.id))
    ) {
      const hovered = graphData.nodes.find((item) => item.id === hoveredId);
      if (hovered?.x !== undefined) {
        const p = 0.09 * hoverProgressRef.current;
        x += (hovered.x - x) * p;
        y += ((hovered.y ?? 0) - y) * p;
        z += ((hovered.z ?? 0) - z) * p;
      }
    }
    object.position.set(x, y, z);
    return true;
  };
  const linkIsActive = (link: { source?: unknown; target?: unknown }) => {
    const source = endpointId(link.source),
      target = endpointId(link.target);
    return (
      (!!selectedId && (source === selectedId || target === selectedId)) ||
      (!!hoveredId && (source === hoveredId || target === hoveredId))
    );
  };

  const selectTable = (
    tableId: string,
    kind?: SearchEntry['type'],
    fieldName?: string,
  ) => {
    if (query.trim())
      setRecentSearches((current) =>
        [
          query.trim(),
          ...current.filter((item) => item !== query.trim()),
        ].slice(0, 4),
      );
    setSelectedId(tableId);
    setFocusedFieldName(fieldName ?? '');
    setQuery('');
    if (kind === 'measure') setPanelTab('measures');
    if (kind === 'column') setPanelTab('columns');
    const url = new URL(location.href);
    url.searchParams.set('model', activeModel.id);
    url.searchParams.set('table', tableId);
    history.replaceState({}, '', url);
  };
  const selectModel = async (id: string) => {
    const option = modelOptions.find((item) => item.id === id);
    if (!option) return;
    let graph = modelCache[id];
    if (!graph) {
      graph = await loadGraph(option);
      setModelCache((current) => ({ ...current, [id]: graph }));
    }
    setActiveModelId(id);
    setSelectedId('');
    setSearchEntries([]);
    setDetails({});
  };
  const openMeasure = async (measure: TableDetail['measures'][number]) => {
    setExpandedMeasureId((current) =>
      current === measure.id ? '' : measure.id,
    );
    if (!measure.daxPath || daxCache[selectedId]) return;
    const expressions = await loadDax(measure.daxPath);
    setDaxCache((current) => ({ ...current, [selectedId]: expressions }));
  };
  const searchKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActiveSearchIndex((index) =>
        Math.min(searchResults.length - 1, index + 1),
      );
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActiveSearchIndex((index) => Math.max(0, index - 1));
    }
    if (event.key === 'Enter' && searchResults[activeSearchIndex]) {
      event.preventDefault();
      const result = searchResults[activeSearchIndex];
      selectTable(result.tableId, result.type, result.name);
    }
  };

  const pointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (
      !graphRef.current ||
      performance.now() - pointerTickRef.current <
        (navigationRef.current ? 125 : 90)
    )
      return;
    pointerTickRef.current = performance.now();
    const rect = event.currentTarget.getBoundingClientRect(),
      x = event.clientX - rect.left,
      y = event.clientY - rect.top;
    const nearest = graphData.nodes
      .map((node) => {
        const screen = graphRef.current!.graph2ScreenCoords(
          node.x ?? 0,
          node.y ?? 0,
          node.z ?? 0,
        );
        return {
          id: node.id,
          distance: Math.hypot(screen.x - x, screen.y - y),
        };
      })
      .filter((item) => item.distance < 170)
      .sort((a, b) => a.distance - b.distance)
      .slice(0, 15);
    setProximityIds(new Set(nearest.map((item) => item.id)));
  };

  const connectedTables = activeModel.tables.filter((table) =>
    selectedNeighbors.has(table.id),
  );
  const prioritizeField = <T extends { name: string }>(items: T[]) =>
    focusedFieldName
      ? [...items].sort(
          (a, b) =>
            Number(b.name === focusedFieldName) -
            Number(a.name === focusedFieldName),
        )
      : items;
  const visibleColumns = selectedDetail
    ? prioritizeField(
        selectedDetail.columns.filter((item) => showHidden || !item.hidden),
      )
    : [];
  const visibleMeasures = selectedDetail
    ? prioritizeField(
        selectedDetail.measures.filter((item) => showHidden || !item.hidden),
      )
    : [];
  const expression = expandedMeasureId
    ? (daxCache[selectedId]?.[expandedMeasureId] ??
      selectedDetail?.measures.find(
        (measure) => measure.id === expandedMeasureId,
      )?.expression)
    : '';
  const copyDax = async () => {
    if (!expression) return;
    await navigator.clipboard.writeText(expression);
    setCopiedMeasureId(expandedMeasureId);
    setToast('DAX copied');
    window.setTimeout(() => setCopiedMeasureId(''), 1600);
  };
  const fitView = () => {
    graphRef.current?.zoomToFit(500, 8);
    setToast('Model fitted to view');
  };
  const clearSelection = () => {
    setSelectedId('');
    const url = new URL(location.href);
    url.searchParams.delete('table');
    history.replaceState({}, '', url);
    setToast('Selection cleared');
  };

  return (
    <main
      className={`catalog-shell ${selectedTable ? 'panel-open' : 'panel-closed'} ${motionReduced ? 'motion-reduced' : ''}`}
    >
      <div className="grain" aria-hidden="true" />
      <div
        ref={graphAreaRef}
        className="graph-canvas"
        aria-label="Interactive table relationship graph"
        onPointerDown={beginNavigation}
        onPointerUp={endNavigation}
        onPointerCancel={endNavigation}
        onWheel={() => {
          beginNavigation();
          endNavigation();
        }}
        onPointerMove={pointerMove}
        onPointerLeave={() => {
          endNavigation();
          setProximityIds(new Set());
        }}
      >
        {GraphComponent && graphSize && (
          <GraphComponent
            ref={attachGraph}
            width={graphSize.width}
            height={graphSize.height}
            graphData={graphData}
            backgroundColor="#f3f3f0"
            nodeThreeObject={createNode}
            nodePositionUpdate={positionNode}
            nodeLabel={() => ''}
            onEngineStop={updateVisuals}
            onNodeHover={(node) => {
              if (!navigationRef.current) setHoveredId(String(node?.id ?? ''));
            }}
            onNodeClick={(node) => selectTable(String(node.id))}
            linkVisibility={linkIsActive}
            linkColor={(link) =>
              endpointId(link.source) === selectedId ||
              endpointId(link.target) === selectedId
                ? '#4b4b47'
                : '#969690'
            }
            linkWidth={(link) =>
              endpointId(link.source) === selectedId ||
              endpointId(link.target) === selectedId
                ? 1
                : 0.55
            }
            linkOpacity={0.72}
            linkCurvature={(link) =>
              0.04 +
              ((String(endpointId(link.source)).length +
                String(endpointId(link.target)).length) %
                4) *
                0.018
            }
            linkResolution={isNavigating ? 1 : isLarge ? 2 : 4}
            linkDirectionalParticles={(link) =>
              isNavigating || motionReduced ? 0 : linkIsActive(link) ? 2 : 0
            }
            linkDirectionalParticleSpeed={0.0025}
            linkDirectionalParticleWidth={0.8}
            linkDirectionalParticleColor="#4b4b47"
            enableNodeDrag={false}
            showNavInfo={false}
            warmupTicks={0}
            cooldownTicks={0}
          />
        )}
      </div>
      <header className="topbar">
        <div className="brand-mark">
          <span className="brand-orbit">
            <span />
          </span>
          <span>
            ANALYSIS
            <br />
            DICTIONARY
          </span>
        </div>
        <div className="topbar-meta">
          <span className={`data-mode ${dataMode}`}>
            {dataMode === 'extracted' ? 'Extracted snapshot' : 'Sample data'}
          </span>
          <span>{visibleTables.length} tables</span>
          <span>{activeModel.links.length} relationships</span>
        </div>
      </header>
      <section className="control-stack" aria-label="Model and table controls">
        <label className="model-picker">
          <span>MODEL</span>
          <select
            value={activeModelId}
            onChange={(event) => void selectModel(event.target.value)}
          >
            {modelOptions.map((option) => (
              <option value={option.id} key={option.id}>
                {option.name} · {option.tableCount} tables
              </option>
            ))}
          </select>
          <ChevronDown size={14} />
        </label>
        <div className={`search-wrap ${searchFocused ? 'focused' : ''}`}>
          <Search size={17} />
          <input
            ref={searchInputRef}
            value={query}
            onFocus={() => setSearchFocused(true)}
            onBlur={() => window.setTimeout(() => setSearchFocused(false), 140)}
            onKeyDown={searchKeyDown}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={
              searchEntries.length
                ? 'Search tables, measures, columns'
                : 'Preparing search…'
            }
          />
          {!query && <kbd>Ctrl K</kbd>}
          {query && (
            <button aria-label="Clear search" onClick={() => setQuery('')}>
              <X size={15} />
            </button>
          )}
          {searchFocused && query && searchResults.length > 0 && (
            <div className="search-results">
              {(['table', 'measure', 'column'] as const).map((type) => {
                const group = searchResults.filter(
                  (result) => result.type === type,
                );
                return group.length ? (
                  <div className="search-group" key={type}>
                    <span className={`search-group-label ${type}`}>
                      {type}s
                    </span>
                    {group.map((result) => {
                      const index = searchResults.indexOf(result);
                      return (
                        <button
                          data-active={index === activeSearchIndex}
                          key={`${result.type}:${result.tableId}:${result.name}`}
                          onMouseEnter={() => setActiveSearchIndex(index)}
                          onClick={() =>
                            selectTable(
                              result.tableId,
                              result.type,
                              result.name,
                            )
                          }
                        >
                          <span className={`result-kind ${result.type}`}>
                            {result.type}
                          </span>
                          <span>
                            <strong>
                              <Highlight text={result.name} query={query} />
                            </strong>
                            <small>
                              {result.type === 'table'
                                ? 'Model table'
                                : result.tableName}
                            </small>
                          </span>
                        </button>
                      );
                    })}
                  </div>
                ) : null;
              })}
            </div>
          )}
          {searchFocused && !query && recentSearches.length > 0 && (
            <div className="search-results recent-searches">
              <span className="search-group-label">Recent</span>
              {recentSearches.map((item) => (
                <button key={item} onMouseDown={() => setQuery(item)}>
                  <Search size={13} />
                  <span>{item}</span>
                </button>
              ))}
            </div>
          )}
        </div>
        <label className="hidden-toggle">
          <input
            type="checkbox"
            checked={showHidden}
            onChange={(event) => setShowHidden(event.target.checked)}
          />
          <EyeOff size={14} />
          Show hidden objects
        </label>
      </section>
      <div className="graph-hint">
        <span>DRAG TO ROTATE</span>
        <i />
        <span>SCROLL TO ZOOM</span>
        <i />
        <span>HOVER TO EXPLORE</span>
      </div>
      <div className="canvas-tools" aria-label="Graph view controls">
        <button title="Fit model" onClick={fitView}>
          <Maximize2 size={16} />
        </button>
        <button
          title="Clear selection"
          disabled={!selectedId}
          onClick={clearSelection}
        >
          <Focus size={16} />
        </button>
        <button
          title={motionReduced ? 'Enable motion' : 'Reduce motion'}
          onClick={() => {
            setMotionReduced((value) => !value);
            setToast(motionReduced ? 'Motion enabled' : 'Motion reduced');
          }}
        >
          <Sparkles size={16} />
        </button>
        <button
          title="Graph help"
          aria-expanded={infoOpen}
          onClick={() => setInfoOpen((value) => !value)}
        >
          <Info size={16} />
        </button>
      </div>
      {infoOpen && (
        <div className="graph-info">
          <strong>Explore the model</strong>
          <span>Drag to rotate · Scroll to zoom</span>
          <span>Hover to reveal relationships</span>
          <span>Click a table to inspect details</span>
          <small>Press Ctrl K to search</small>
        </div>
      )}
      {selectedTable && (
        <aside key={selectedId} className="detail-panel">
          <div className="panel-heading">
            <div>
              <span className={`kind-chip ${selectedTable.kind}`}>
                {selectedTable.kind}
              </span>
              {selectedTable.hidden && (
                <span className="kind-chip hidden">hidden</span>
              )}
            </div>
            <button onClick={() => setSelectedId('')}>
              <X size={18} />
            </button>
          </div>
          <h1>{selectedTable.name}</h1>
          {!selectedDetail ? (
            <p className="empty-note">Loading table details…</p>
          ) : (
            <>
              <p className="source-line">
                <Database size={14} />
                <span>{selectedDetail.sourceKind ?? 'SOURCE'}</span>
                <code>{selectedDetail.sourceObject ?? 'Unavailable'}</code>
              </p>
              <div className="metric-grid">
                <div>
                  <span>ROWS</span>
                  <strong>{formatNumber(selectedDetail.rowCount)}</strong>
                </div>
                <div>
                  <span>LATEST PROCESSING</span>
                  <strong>{formatDate(selectedDetail.processedAt)}</strong>
                </div>
              </div>
              <div className="field-tabs">
                <button
                  aria-selected={panelTab === 'columns'}
                  onClick={() => setPanelTab('columns')}
                >
                  Columns <span>{visibleColumns.length}</span>
                </button>
                <button
                  aria-selected={panelTab === 'measures'}
                  onClick={() => setPanelTab('measures')}
                >
                  Measures <span>{visibleMeasures.length}</span>
                </button>
              </div>
              <div className="field-list">
                {panelTab === 'columns' ? (
                  <VirtualRows
                    items={visibleColumns}
                    render={(column) => (
                      <div
                        className={`field-row ${column.name === focusedFieldName ? 'focused-field' : ''}`}
                      >
                        <Columns3 size={14} />
                        <span>{column.name}</span>
                        <small>{column.dataType}</small>
                      </div>
                    )}
                  />
                ) : (
                  <VirtualRows
                    items={visibleMeasures}
                    render={(measure) => (
                      <button
                        className={`measure-row ${expandedMeasureId === measure.id ? 'active' : ''} ${measure.name === focusedFieldName ? 'focused-field' : ''}`}
                        onClick={() => void openMeasure(measure)}
                      >
                        <Braces size={14} />
                        <span>{measure.name}</span>
                        <ChevronDown size={13} />
                      </button>
                    )}
                  />
                )}
              </div>
              {expandedMeasureId && (
                <div className="dax-block">
                  <div className="dax-toolbar">
                    <span>
                      {
                        selectedDetail.measures.find(
                          (measure) => measure.id === expandedMeasureId,
                        )?.name
                      }
                    </span>
                    <button
                      onClick={() => void copyDax()}
                      aria-label="Copy DAX"
                    >
                      {copiedMeasureId === expandedMeasureId ? (
                        <Check size={14} />
                      ) : (
                        <Clipboard size={14} />
                      )}
                      {copiedMeasureId === expandedMeasureId
                        ? 'Copied'
                        : 'Copy'}
                    </button>
                  </div>
                  <pre className="dax-viewer">
                    {expression ? (
                      <DaxCode code={expression} />
                    ) : (
                      'Loading expression…'
                    )}
                  </pre>
                </div>
              )}
              <section className="panel-section">
                <h2>
                  <CircleDot size={14} />
                  Connected tables <span>{connectedTables.length}</span>
                </h2>
                <div className="connected-list">
                  {connectedTables.map((table) => (
                    <button
                      key={table.id}
                      onClick={() => selectTable(table.id)}
                    >
                      {table.name}
                    </button>
                  ))}
                </div>
              </section>
              <section className="panel-section partitions">
                <button
                  className="section-toggle"
                  onClick={() => setShowPartitions((value) => !value)}
                >
                  <span>
                    <Layers3 size={14} />
                    Partitions <em>{selectedDetail.partitions.length}</em>
                  </span>
                  <ChevronDown size={15} />
                </button>
                {showPartitions && (
                  <VirtualRows
                    items={selectedDetail.partitions}
                    render={(partition) => (
                      <div className="partition-row">
                        <span>{partition.name}</span>
                        <small>
                          {partition.rowCount === null
                            ? 'Rows unavailable'
                            : `${formatNumber(partition.rowCount)} rows`}{' '}
                          · {formatDate(partition.processedAt)}
                        </small>
                      </div>
                    )}
                  />
                )}
              </section>
            </>
          )}
          <footer>
            Metadata captured {formatDate(activeModel.capturedAt)}
          </footer>
        </aside>
      )}
      {toast && (
        <div className="toast" role="status">
          <Check size={14} />
          {toast}
        </div>
      )}
      {loading && (
        <div className="loading-screen">
          <div className="loading-wordmark">
            <span className="brand-orbit">
              <span />
            </span>
            ANALYSIS DICTIONARY
          </div>
          <div className="loading-copy">
            <span>{loadingPhase.toUpperCase()}</span>
            <strong>
              {Math.round(loadingProgress).toString().padStart(3, '0')}%
            </strong>
          </div>
          <div className="loading-track">
            <i style={{ width: `${loadingProgress}%` }} />
          </div>
          <p>Elapsed {loadingElapsed.toFixed(1)}s</p>
        </div>
      )}
    </main>
  );
}
