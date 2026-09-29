'use client';

import { FitToScreenIcon } from './fit-to-screen-icon';

import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import type { KeyboardEvent as ReactKeyboardEvent, ReactNode } from 'react';
import {
  Braces,
  Check,
  ChevronDown,
  CircleDot,
  Columns3,
  Database,
  EyeOff,
  Focus,
  GitBranch,
  Info,
  Layers3,
  Maximize2,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import {
  loadDax,
  loadCalculatedExpression,
  loadGraph,
  loadModelOptions,
  loadSearch,
  loadTableDetail,
  type ModelOption,
} from '@/lib/model-loader';
import type {
  ModelSnapshot,
  SearchEntry,
  TableDetail,
} from '@/lib/model-types';
import {
  PremiumGraph,
  type PremiumGraphHandle,
} from '@/components/premium-graph';

import { useDiagramZoom } from '@/lib/use-diagram-zoom';
import { SlidingIndicator, Collapse, CopyFeedback, CodeLoading, UiTooltips } from './ui-motion';
import { rankSearch } from '@/lib/search';
import { DaxCode } from '@/components/dax-code';
import { MeasureLineage } from '@/components/measure-lineage';
import { lineageNodeId } from '@/lib/measure-lineage';
import {
  clampVirtualScroll,
  isCurrentFieldReveal,
  matchesIndependentWords,
  resolveVirtualScroll,
  sortPartitions,
  type PartitionSort,
  type SortDirection,
} from '@/lib/catalog-utils';

const emptyModel: ModelSnapshot = {
  id: '',
  name: 'Loading model',
  capturedAt: new Date(0).toISOString(),
  tables: [],
  links: [],
};

const formatNumber = (value: number | null) =>
  value === null
    ? 'Unavailable'
    : new Intl.NumberFormat('en-US', {
        notation: 'compact',
        maximumFractionDigits: 1,
      }).format(value);
const formatExactNumber = (value: number | null) =>
  value === null ? null : new Intl.NumberFormat('en-US').format(value);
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
const formatSnapshotDate = (value: string) =>
  new Intl.DateTimeFormat('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Africa/Cairo',
  }).format(new Date(value));

function Highlight({ text, query }: { text: string; query: string }) {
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


function VirtualRows<T>({
  items,
  render,
  threshold = 100,
  resetKey,
  scrollToIndex,
  revealKey,
}: {
  items: T[];
  render: (item: T, index: number) => ReactNode;
  threshold?: number;
  resetKey?: string;
  scrollToIndex?: number;
  revealKey?: number;
}) {
  const [scrollTop, setScrollTop] = useState(0);
  const listRef = useRef<HTMLDivElement | null>(null);
  const scrollTopRef = useRef(0);
  const previousRevealKeyRef = useRef<number | undefined>(undefined);
  const rowHeight = 42;
  const viewportHeight = 224;
  useEffect(() => {
    const nextScrollTop = clampVirtualScroll(
      scrollTopRef.current,
      items.length,
      rowHeight,
      viewportHeight,
    );
    const frame = requestAnimationFrame(() => {
      if (listRef.current) listRef.current.scrollTop = nextScrollTop;
      scrollTopRef.current = nextScrollTop;
      setScrollTop((current) =>
        current === nextScrollTop ? current : nextScrollTop,
      );
    });
    return () => cancelAnimationFrame(frame);
  }, [items.length, resetKey]);
  useEffect(() => {
    if (
      revealKey === undefined ||
      revealKey === previousRevealKeyRef.current ||
      scrollToIndex === undefined
    )
      return;
    previousRevealKeyRef.current = revealKey;
    const nextScrollTop = resolveVirtualScroll({
      scrollTop: scrollTopRef.current,
      itemCount: items.length,
      rowHeight,
      viewportHeight,
      revealIndex: scrollToIndex,
      shouldReveal: true,
    });
    const frame = requestAnimationFrame(() => {
      if (listRef.current) listRef.current.scrollTop = nextScrollTop;
      scrollTopRef.current = nextScrollTop;
      setScrollTop(nextScrollTop);
    });
    return () => cancelAnimationFrame(frame);
  }, [items.length, revealKey, scrollToIndex]);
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
      ref={listRef}
      className="virtual-list"
      onScroll={(event) => {
        scrollTopRef.current = event.currentTarget.scrollTop;
        setScrollTop(event.currentTarget.scrollTop);
      }}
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

const subscribeMotion = (callback: () => void) => {
  const media = window.matchMedia('(prefers-reduced-motion: reduce)');
  media.addEventListener('change', callback);
  return () => media.removeEventListener('change', callback);
};
const getMotionPreference = () =>
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const serverMotionPreference = () => false;

export function ModelCatalog() {
  const graphRef = useRef<PremiumGraphHandle | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const modelPickerRef = useRef<HTMLDivElement | null>(null);
  const modelPickerButtonRef = useRef<HTMLButtonElement | null>(null);
  const selectedIdRef = useRef('');
  const pendingRevealRef = useRef<
    { tableId: string; type: 'column' | 'measure'; name: string } | undefined
  >(undefined);
  const revealedFieldRef = useRef<HTMLElement | null>(null);
  const expandedDaxTriggerRef = useRef<HTMLButtonElement | null>(null);
  const daxDialogRef = useRef<HTMLDialogElement | null>(null);
  const loadStartedRef = useRef(0);
  const modelRequestRef = useRef<AbortController | null>(null);
  const [loadError, setLoadError] = useState('');
  const [detailError, setDetailError] = useState('');
  const [detailRetry, setDetailRetry] = useState(0);
  const [modelOptions, setModelOptions] = useState<ModelOption[]>([]);
  const [modelCache, setModelCache] = useState<Record<string, ModelSnapshot>>(
    {},
  );
  const [activeModelId, setActiveModelId] = useState('');
  const [selectedId, setSelectedId] = useState('');
  const [showHidden, setShowHidden] = useState(false);
  const [query, setQuery] = useState('');
  const [searchFocused, setSearchFocused] = useState(false);
  const [activeSearchIndex, setActiveSearchIndex] = useState(0);
  const [modelMenuOpen, setModelMenuOpen] = useState(false);
  const [activeModelOptionIndex, setActiveModelOptionIndex] = useState(0);
  const [recentSearches, setRecentSearches] = useState<string[]>([]);
  const [searchEntries, setSearchEntries] = useState<SearchEntry[]>([]);
  const [details, setDetails] = useState<Record<string, TableDetail>>({});
  const [daxCache, setDaxCache] = useState<
    Record<string, Record<string, string>>
  >({});
  const [calculatedExpressionCache, setCalculatedExpressionCache] = useState<
    Record<string, string>
  >({});
  const [panelTab, setPanelTab] = useState<'columns' | 'measures'>('columns');
  const [expandedMeasureId, setExpandedMeasureId] = useState('');
  const [focusedFieldName, setFocusedFieldName] = useState('');
  const [pulseFieldName, setPulseFieldName] = useState('');

  const [fieldRevealVersion, setFieldRevealVersion] = useState(0);
  useEffect(() => { if (!pulseFieldName) return; const timer = setTimeout(() => setPulseFieldName(''), 1400); return () => clearTimeout(timer); }, [pulseFieldName, fieldRevealVersion]);
  const [fieldFilter, setFieldFilter] = useState('');
  const [showPartitions, setShowPartitions] = useState(false);
  const [partitionSort, setPartitionSort] =
    useState<PartitionSort>('processedAt');
  const [partitionDirection, setPartitionDirection] =
    useState<SortDirection>('desc');
  const [showAllConnected, setShowAllConnected] = useState(false);
  const [expandedDaxDialog, setExpandedDaxDialog] = useState(false);
  const [lineageView, setLineageView] = useState(false);
  const [lineageTarget, setLineageTarget] = useState<{ id: string; name: string; tableId?: string; hidden?: boolean } | null>(null);
  const [expandedDaxType, setExpandedDaxType] = useState<
    'measure' | 'calculated'
  >('measure');
  const [loading, setLoading] = useState(true);
  const [loadingPhase, setLoadingPhase] = useState('Loading model index');
  const [loadingProgress, setLoadingProgress] = useState(12);
  const [loadingElapsed, setLoadingElapsed] = useState(0);
  const [dataMode, setDataMode] = useState<'extracted' | 'sample'>('extracted');
  const [toast, setToast] = useState('');
  const [copiedLabel, setCopiedLabel] = useState('');
  useEffect(() => { if (!copiedLabel) return; const timer = setTimeout(() => setCopiedLabel(''), 1400); return () => clearTimeout(timer); }, [copiedLabel]);
  const [infoOpen, setInfoOpen] = useState(false);
  // The graph is motion-forward by default; users can still explicitly reduce
  // motion with the existing control.
  const [motionOverride, setMotionReduced] = useState<boolean | null>(false);
  const systemMotionReduced = useSyncExternalStore(
    subscribeMotion,
    getMotionPreference,
    serverMotionPreference,
  );
  const motionReduced = motionOverride ?? systemMotionReduced;
  const activeModel = modelCache[activeModelId] ?? emptyModel;
  useDiagramZoom(!lineageView && !expandedDaxDialog, factor => graphRef.current?.zoomBy(factor));

  const visibleTables = useMemo(
    () => activeModel.tables.filter((table) => showHidden || !table.hidden),
    [activeModel, showHidden],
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
  const selectedTable = activeModel.tables.find(
    (table) => table.id === selectedId,
  );
  const selectedDetail =
    details[selectedId] ??
    (selectedTable && !selectedTable.detailPath
      ? {
          id: selectedTable.id,
          name: selectedTable.name,
          rowCount: selectedTable.rowCount ?? null,
          processedAt: selectedTable.processedAt ?? null,
          sourceObject: selectedTable.sourceObject,
          sourceKind: selectedTable.sourceKind,
          calculatedExpressionPath: undefined,
          columns: selectedTable.columns ?? [],
          measures: selectedTable.measures ?? [],
          partitions: selectedTable.partitions ?? [],
        }
      : undefined);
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
        if (expandedDaxDialog || lineageView) return;
        searchInputRef.current?.focus();
      }
      if (event.key === 'Escape') {
        if (expandedDaxDialog || lineageView) return;
        setQuery('');
        searchInputRef.current?.blur();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [expandedDaxDialog, lineageView]);
  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(''), 2200);
    return () => clearTimeout(timer);
  }, [toast]);
  useEffect(() => {
    loadStartedRef.current = performance.now();
    const controller = new AbortController();
    void (async () => {
      try {
        if (new URLSearchParams(location.search).get('demo') === '1')
          throw new Error('Demo requested');
        setLoadingPhase('Loading model index');
        setLoadingProgress(14);
        const options = await loadModelOptions(controller.signal);
        setLoadingPhase('Reading model graph');
        setLoadingProgress(42);
        const requested = new URLSearchParams(location.search).get('model');
        const option =
          options.find((item) => item.id === requested) ?? options[0];
        if (!option)
          throw new Error('No models are available in this snapshot.');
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
        if (graph.tables.find((table) => table.id === requestedTable)?.hidden)
          setShowHidden(true);
        setLoadingPhase('Opening graph');
        setLoadingProgress(100);
        window.setTimeout(() => {
          if (!controller.signal.aborted) setLoading(false);
        }, 220);
      } catch (error) {
        if (controller.signal.aborted) return;
        if (new URLSearchParams(location.search).get('demo') !== '1') {
          setLoadError(
            error instanceof Error
              ? error.message
              : 'Unable to load the model snapshot.',
          );
          setLoading(false);
          return;
        }
        setLoadingPhase('Loading sample fallback');
        setLoadingProgress(58);
        const sample = await import('@/lib/sample-model');
        if (controller.signal.aborted) return;
        const graph = structuredClone(sample.sampleSnapshot);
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
        window.setTimeout(() => {
          if (!controller.signal.aborted) setLoading(false);
        }, 180);
      }
    })();
    return () => {
      controller.abort();
      modelRequestRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    if (!activeModel.searchPath) return;
    const timer = window.setTimeout(() => {
      loadSearch(activeModel.searchPath!, controller.signal)
        .then((entries) => {
          if (!controller.signal.aborted) setSearchEntries(entries);
        })
        .catch(() => {
          if (!controller.signal.aborted)
            setToast('Search could not load. Switch models to retry.');
        });
    }, 250);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [activeModel]);

  useEffect(() => {
    if (!modelMenuOpen) return;
    const closeWhenOutside = (event: PointerEvent) => {
      if (!modelPickerRef.current?.contains(event.target as Node))
        setModelMenuOpen(false);
    };
    document.addEventListener('pointerdown', closeWhenOutside);
    return () => document.removeEventListener('pointerdown', closeWhenOutside);
  }, [modelMenuOpen]);

  useEffect(() => {
    if (!expandedDaxDialog) return;
    const dialog = daxDialogRef.current;
    if (!dialog) return;
    const closeDialog = () => setExpandedDaxDialog(false);
    const cancelDialog = (event: Event) => {
      event.preventDefault();
      dialog.close();
    };
    const closeOnBackdrop = (event: MouseEvent) => {
      if (event.target === dialog) dialog.close();
    };
    dialog.addEventListener('close', closeDialog);
    dialog.addEventListener('cancel', cancelDialog);
    dialog.addEventListener('click', closeOnBackdrop);
    if (!dialog.open) dialog.showModal();
    return () => {
      dialog.removeEventListener('close', closeDialog);
      dialog.removeEventListener('cancel', cancelDialog);
      dialog.removeEventListener('click', closeOnBackdrop);
      if (dialog.open) dialog.close();
    };
  }, [expandedDaxDialog]);

  const sampleSearch = useMemo(
    () =>
      activeModel.tables.flatMap((table) => [
        {
          type: 'table' as const,
          name: table.name,
          normalizedName: table.name.toLowerCase(),
          tableId: table.id,
          tableName: table.name,
          hidden: !!table.hidden,
        },
        ...(table.columns ?? []).map((column) => ({
          type: 'column' as const,
          name: column.name,
          normalizedName: column.name.toLowerCase(),
          tableId: table.id,
          tableName: table.name,
          hidden: !!(table.hidden || column.hidden),
        })),
        ...(table.measures ?? []).map((measure) => ({
          type: 'measure' as const,
          name: measure.name,
          normalizedName: measure.name.toLowerCase(),
          tableId: table.id,
          tableName: table.name,
          hidden: !!(table.hidden || measure.hidden),
        })),
      ]),
    [activeModel],
  );
  const searchResults = useMemo(
    () =>
      rankSearch(
        activeModel.searchPath ? searchEntries : sampleSearch,
        query,
        showHidden,
      ),
    [query, searchEntries, showHidden, sampleSearch, activeModel.searchPath],
  );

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
    setDetailError('');
    if (activeModel.tables.find((table) => table.id === tableId)?.hidden)
      setShowHidden(true);
    selectedIdRef.current = tableId;
    setSelectedId(tableId);
    setSearchFocused(false);
    setExpandedMeasureId('');
    setExpandedDaxDialog(false);
    setFocusedFieldName(fieldName ?? '');
    setFieldFilter('');
    if (kind === 'column' || kind === 'measure')
      setFieldRevealVersion((current) => current + 1);
    pendingRevealRef.current =
      kind === 'column' || kind === 'measure'
        ? { tableId, type: kind, name: fieldName ?? '' }
        : undefined;
    const table = activeModel.tables.find((item) => item.id === tableId);
    if (kind === 'column' || kind === 'measure') {
      const detail =
        details[tableId] ??
        (table && !table.detailPath
          ? {
              id: table.id,
              name: table.name,
              rowCount: table.rowCount ?? null,
              processedAt: table.processedAt ?? null,
              sourceObject: table.sourceObject,
              sourceKind: table.sourceKind,
              columns: table.columns ?? [],
              measures: table.measures ?? [],
              partitions: table.partitions ?? [],
            }
          : undefined);
      if (detail) requestAnimationFrame(() => revealPendingField(detail));
    }
    setShowAllConnected(false);
    setShowPartitions(false);
    setQuery('');
    if (kind === 'measure') setPanelTab('measures');
    if (kind === 'column') setPanelTab('columns');
    const url = new URL(location.href);
    url.searchParams.set('model', activeModel.id);
    url.searchParams.set('table', tableId);
    history.replaceState({}, '', url);
  };
  const selectModel = async (id: string) => {
    setLineageTarget(null); setLineageView(false);
    const option = modelOptions.find((item) => item.id === id);
    if (!option) return;
    modelRequestRef.current?.abort();
    const controller = new AbortController();
    modelRequestRef.current = controller;
    try {
      const graph =
        modelCache[id] ?? (await loadGraph(option, controller.signal));
      if (controller.signal.aborted) return;
      setModelCache((current) => ({ ...current, [id]: graph }));
      setActiveModelId(id);
      selectedIdRef.current = '';
      setSelectedId('');
      setSearchEntries([]);
      setDetails({});
      setDaxCache({});
      setCalculatedExpressionCache({});
      setExpandedMeasureId('');
      setExpandedDaxDialog(false);
      setFocusedFieldName('');
      setFieldFilter('');
      pendingRevealRef.current = undefined;
      setShowAllConnected(false);
      setShowPartitions(false);
      setQuery('');
      const url = new URL(location.href);
      url.searchParams.set('model', id);
      url.searchParams.delete('table');
      history.replaceState({}, '', url);
    } catch {
      if (!controller.signal.aborted)
        setToast('Model could not load. Select it again to retry.');
    }
  };
  const openModelMenu = () => {
    setActiveModelOptionIndex(
      Math.max(0, modelOptions.findIndex((option) => option.id === activeModelId)),
    );
    setModelMenuOpen(true);
  };
  const modelPickerKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (!modelOptions.length) return;
    if (event.key === 'Escape') {
      setModelMenuOpen(false);
      return;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!modelMenuOpen) {
        openModelMenu();
        return;
      }
      const direction = event.key === 'ArrowDown' ? 1 : -1;
      setActiveModelOptionIndex((current) =>
        Math.max(0, Math.min(modelOptions.length - 1, current + direction)),
      );
      return;
    }
    if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      setActiveModelOptionIndex(event.key === 'Home' ? 0 : modelOptions.length - 1);
      return;
    }
    if ((event.key === 'Enter' || event.key === ' ') && modelMenuOpen) {
      event.preventDefault();
      const option = modelOptions[activeModelOptionIndex];
      if (option) void selectModel(option.id);
      setModelMenuOpen(false);
    }
  };
  const openMeasure = useCallback(async (
    measure: TableDetail['measures'][number],
    forceOpen = false,
  ) => {
    if (!forceOpen) setPulseFieldName('');
    setExpandedMeasureId((current) =>
      forceOpen ? measure.id : current === measure.id ? '' : measure.id,
    );
    if (!measure.daxPath || daxCache[measure.daxPath]) return;
    try {
      const expressions = await loadDax(measure.daxPath);
      setDaxCache((current) => ({
        ...current,
        [measure.daxPath!]: expressions,
      }));
    } catch {
      setToast('DAX could not load. Click the measure to retry.');
      setExpandedMeasureId((current) =>
        current === measure.id ? '' : current,
      );
    }
  }, [daxCache]);
  const revealPendingField = useCallback((detail: TableDetail) => {
    const pending = pendingRevealRef.current;
    if (
      !pending ||
      !isCurrentFieldReveal(
        pending.tableId,
        detail.id,
        selectedIdRef.current,
      )
    )
      return;
    if (pending.type === 'measure') {
      const measure = detail.measures.find((item) => item.name === pending.name);
      if (!measure) return;
      setFieldFilter('');
      setPanelTab('measures');
      setFocusedFieldName(measure.name);
      void openMeasure(measure, true);
    } else {
      const column = detail.columns.find((item) => item.name === pending.name);
      if (!column) return;
      setFieldFilter('');
      setPanelTab('columns');
      setFocusedFieldName(column.name);
    }
    pendingRevealRef.current = undefined;
  }, [openMeasure]);
  useEffect(() => {
    if (!selectedTable?.detailPath || details[selectedTable.id]) return;
    const controller = new AbortController();
    loadTableDetail(selectedTable.detailPath, controller.signal)
      .then((detail) => {
        if (!controller.signal.aborted) {
          setDetails((current) => ({ ...current, [detail.id]: detail }));
          requestAnimationFrame(() => revealPendingField(detail));
        }
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setDetailError('Table details could not load.');
      });
    return () => controller.abort();
  }, [details, detailRetry, revealPendingField, selectedTable]);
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
        selectedDetail.columns.filter(
          (item) =>
            (showHidden || !item.hidden) &&
            matchesIndependentWords(item.name, fieldFilter),
        ),
      )
    : [];
  const visibleMeasures = selectedDetail
    ? prioritizeField(
        selectedDetail.measures.filter(
          (item) =>
            (showHidden || !item.hidden) &&
            matchesIndependentWords(item.name, fieldFilter),
        ),
      )
    : [];
  const fieldListResetKey = `${selectedId}:${panelTab}:${fieldFilter}:${showHidden}`;
  const setRevealedField = useCallback((node: HTMLElement | null) => {
    revealedFieldRef.current = node;
    if (!node || !fieldRevealVersion) return;
    setPulseFieldName(focusedFieldName);
    requestAnimationFrame(() => { node.getAnimations().forEach(animation => { animation.cancel(); animation.play(); }); node.scrollIntoView({ block: 'center' }); });
  }, [fieldRevealVersion, focusedFieldName]);
  const expandedMeasure = selectedDetail?.measures.find(
    (measure) => measure.id === expandedMeasureId,
  );
  const expression = expandedMeasure
    ? (daxCache[expandedMeasure.daxPath ?? '']?.[expandedMeasureId] ??
      expandedMeasure.expression)
    : '';
  const calculatedExpressionPath = selectedDetail?.calculatedExpressionPath;
  const calculatedExpression = calculatedExpressionPath
    ? calculatedExpressionCache[calculatedExpressionPath] ?? ''
    : '';
  const isCalculatedTable =
    selectedDetail?.sourceKind === 'CALCULATED' ||
    selectedTable?.kind === 'calculated';
  const dialogExpression =
    expandedDaxType === 'calculated' ? calculatedExpression : expression;
  const dialogTitle =
    expandedDaxType === 'calculated'
      ? selectedDetail?.name
      : expandedMeasure?.name;
  const sortedPartitions = selectedDetail
    ? sortPartitions(
        selectedDetail.partitions,
        partitionSort,
        partitionDirection,
      )
    : [];
  const copyText = async (value: string, label: string) => {
    let copied = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(value);
        copied = true;
      }
    } catch {
      // Plain HTTP contexts commonly reject Clipboard API access; try the
      // selection-based fallback before surfacing a failure.
    }
    if (!copied) {
      const textarea = document.createElement('textarea');
      textarea.value = value;
      textarea.setAttribute('readonly', '');
      textarea.style.cssText = 'position:fixed;opacity:0;pointer-events:none';
      document.body.appendChild(textarea);
      textarea.select();
      try {
        copied = (
          document as unknown as { execCommand: (command: string) => boolean }
        ).execCommand('copy');
      } finally {
        textarea.remove();
      }
    }
    if (copied) { setCopiedLabel(''); requestAnimationFrame(() => setCopiedLabel(label)); }
    setToast(copied ? `${label} copied` : `Could not copy ${label.toLowerCase()}`);
    return copied;
  };
  const copyMeasureDax = async () => {
    if (!expression || !expandedMeasure) return;
    const measureDefinition = `${expandedMeasure.name} :=\n${expression}`;
    await copyText(measureDefinition, 'Measure');
  };
  const copyExpandedDax = async () => {
    if (expandedDaxType === 'calculated') {
      if (calculatedExpression) await copyText(calculatedExpression, 'DAX expression');
      return;
    }
    await copyMeasureDax();
  };
  const viewCalculatedExpression = async () => {
    if (!calculatedExpressionPath) return;
    setExpandedDaxType('calculated');
    setExpandedDaxDialog(true);
    if (calculatedExpressionCache[calculatedExpressionPath]) return;
    try {
      const loaded = await loadCalculatedExpression(calculatedExpressionPath);
      setCalculatedExpressionCache((current) => ({
        ...current,
        [calculatedExpressionPath]: loaded,
      }));
    } catch {
      setToast('Calculated expression could not load. Try again.');
      setExpandedDaxDialog(false);
    }
  };
  const changePartitionSort = (sort: PartitionSort) => {
    if (sort === partitionSort)
      setPartitionDirection((current) => (current === 'asc' ? 'desc' : 'asc'));
    else {
      setPartitionSort(sort);
      setPartitionDirection(sort === 'name' ? 'asc' : 'desc');
    }
  };
  const fitView = () => {
    graphRef.current?.fitView();
    setToast('Fitted to screen');
  };
  const clearSelection = () => {
    selectedIdRef.current = '';
    setSelectedId('');
    pendingRevealRef.current = undefined;
    setExpandedDaxDialog(false);
    const url = new URL(location.href);
    url.searchParams.delete('table');
    history.replaceState({}, '', url);
    setToast('Selection cleared');
  };

  return (
    <main
      className={`catalog-shell ${lineageView ? 'lineage-active' : ''} ${selectedTable ? 'panel-open' : 'panel-closed'} ${motionReduced ? 'motion-reduced' : ''}`}
    >

      <UiTooltips />
      <nav className="workspace-switch" aria-label="Workspace view">
        <SlidingIndicator value={String(lineageView)} />
        <button aria-pressed={!lineageView} onClick={() => { if (!lineageView) return; setLineageView(false); if (lineageTarget?.tableId) selectTable(lineageTarget.tableId, 'measure', lineageTarget.name); }}>Tables</button>
        <button aria-pressed={lineageView} onClick={() => { setExpandedDaxDialog(false); setLineageTarget(current => current ?? { id: '', name: '' }); setLineageView(true); }}>Measure lineage</button>
      </nav>
      <div className="grain" aria-hidden="true" />
      <div
        className="graph-canvas"
        aria-label="Interactive table relationship graph"
      >
        {activeModelId && !lineageView && (
          <PremiumGraph
            key={activeModelId}
            ref={graphRef}
            tables={activeModel.tables}
            links={activeModel.links}
            showHidden={showHidden}
            selectedId={selectedId}
            motionReduced={motionReduced}
            onSelect={(id) => selectTable(id)}
            onClear={clearSelection}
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
      <section inert={lineageView} className="control-stack" aria-label="Model and table controls">
        <div
          className={`model-picker ${modelMenuOpen ? 'open' : ''}`}
          ref={modelPickerRef}
        >
          <button
            ref={modelPickerButtonRef}
            className="model-picker-trigger"
            type="button"
            aria-expanded={modelMenuOpen}
            aria-controls="model-options"
            aria-haspopup="menu"
            onClick={() =>
              modelMenuOpen ? setModelMenuOpen(false) : openModelMenu()
            }
            onKeyDown={modelPickerKeyDown}
          >
            <span className="model-picker-label">MODEL</span>
            <span className="model-picker-value">
              {activeModel.name}
            </span>
            <span className="model-picker-count">
              {activeModel.tables.length} tables
            </span>
            <ChevronDown size={14} />
          </button>
          {modelMenuOpen && (
            <div className="model-menu" id="model-options">
              {modelOptions.map((option, index) => (
                <button
                  type="button"
                  aria-current={option.id === activeModelId ? 'true' : undefined}
                  data-active={index === activeModelOptionIndex}
                  key={option.id}
                  onMouseEnter={() => setActiveModelOptionIndex(index)}
                  onClick={() => {
                    setModelMenuOpen(false);
                    void selectModel(option.id);
                    modelPickerButtonRef.current?.focus();
                  }}
                >
                  <strong>{option.name}</strong>
                  <small>{option.tableCount} tables</small>
                </button>
              ))}
            </div>
          )}
        </div>
        <div
          className={`search-wrap ${searchFocused ? 'focused' : ''}`}
          onFocus={() => setSearchFocused(true)}
          onBlur={(event) => {
            // Moving from the input to a result must not remove that result
            // between pointer-down and click (or during keyboard navigation).
            if (
              !(event.relatedTarget instanceof Node) ||
              !event.currentTarget.contains(event.relatedTarget)
            ) {
              setSearchFocused(false);
            }
          }}
        >
          <Search size={17} />
          <input
            ref={searchInputRef}
            value={query}
            onKeyDown={searchKeyDown}
            onChange={(event) => {
              setQuery(event.target.value);
              setSearchFocused(true);
              setActiveSearchIndex(0);
            }}
            placeholder={
              searchEntries.length || sampleSearch.length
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
                <button
                  key={item}
                  onClick={() => {
                    setQuery(item);
                    setActiveSearchIndex(0);
                    searchInputRef.current?.focus();
                  }}
                >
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
            onChange={(event) => {
              setShowHidden(event.target.checked);
              if (!event.target.checked && selectedTable?.hidden)
                clearSelection();
            }}
          />
          <EyeOff size={14} />
          Show hidden objects
        </label>
      </section>
      {activeModel.capturedAt && (
        <span className="snapshot-timestamp" title={activeModel.capturedAt}>
          Extracted {formatSnapshotDate(activeModel.capturedAt)}
        </span>
      )}
      <div className="canvas-tools" aria-label="Graph view controls">
        <button title="Fit to screen" aria-label="Fit to screen" onClick={fitView}>
          <FitToScreenIcon />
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
            setMotionReduced(!motionReduced);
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
        <aside inert={lineageView} key={selectedId} className="detail-panel">
          <div className="panel-heading">
            <div>
              <span className={`kind-chip ${selectedTable.kind}`}>
                {selectedTable.kind}
              </span>
              {selectedTable.hidden && (
                <span className="kind-chip hidden">hidden</span>
              )}
            </div>
            <button aria-label="Close table details" onClick={clearSelection}>
              <X size={18} />
            </button>
          </div>
          <h1 title={selectedTable.name}>{selectedTable.name}</h1>
          {!selectedDetail ? (
            <div className="empty-note">
              {detailError ? <output>{detailError}</output> : <CodeLoading />}
              {detailError && (
                <button
                  onClick={() => {
                    setDetailError('');
                    setDetailRetry((value) => value + 1);
                  }}
                >
                  Retry
                </button>
              )}
            </div>
          ) : (
            <div className="details-ready" key={selectedDetail.id}>
              <p className="source-line">
                <Database size={14} />
                <span>Source</span>
                <code>
                  {isCalculatedTable
                    ? 'DAX expression'
                    : selectedDetail.sourceObject ?? 'Unavailable'}
                </code>
                {isCalculatedTable && calculatedExpressionPath && (
                  <button
                    className="source-expression"
                    onClick={() => void viewCalculatedExpression()}
                  >
                    View expression
                  </button>
                )}
                {!isCalculatedTable && selectedDetail.sourceObject && (
                  <button
                    className="source-copy"
                    aria-label="Copy source name"
                    title="Copy source name"
                    onClick={() =>
                      void copyText(selectedDetail.sourceObject!, 'Source name')
                    }
                  >
                    <CopyFeedback copied={copiedLabel === 'Source name'} />
                  </button>
                )}
              </p>
              <div
                className={`metric-grid ${selectedDetail.rowCount === null ? 'single-metric' : ''}`}
              >
                {selectedDetail.rowCount !== null && (
                  <div>
                    <span>ROWS</span>
                    <strong
                      title={`${formatExactNumber(selectedDetail.rowCount)} rows`}
                      aria-label={`${formatExactNumber(selectedDetail.rowCount)} rows`}
                    >
                      {formatNumber(selectedDetail.rowCount)}
                    </strong>
                    {selectedDetail.partitions.length > 1 && (
                      <small>
                        Across {selectedDetail.partitions.length} partitions
                      </small>
                    )}
                  </div>
                )}
                <div>
                  <span>LATEST PROCESSING</span>
                  <strong>{formatDate(selectedDetail.processedAt)}</strong>
                </div>
              </div>
              <div className="field-tabs">
                <SlidingIndicator value={panelTab} />
                <button
                  aria-pressed={panelTab === 'columns'}
                  onClick={() => {
                    setPanelTab('columns');
                    setExpandedMeasureId('');
                    setExpandedDaxDialog(false);
                  }}
                >
                  Columns <span>{visibleColumns.length}</span>
                </button>
                <button
                  aria-pressed={panelTab === 'measures'}
                  onClick={() => setPanelTab('measures')}
                >
                  Measures <span>{visibleMeasures.length}</span>
                </button>
              </div>
              <label className="field-filter">
                <Search size={14} />
                <input
                  value={fieldFilter}
                  onChange={(event) => setFieldFilter(event.target.value)}
                  placeholder={`Filter ${panelTab}`}
                />
                {fieldFilter && (
                  <button
                    type="button"
                    aria-label="Clear field filter"
                    onClick={() => setFieldFilter('')}
                  >
                    <X size={13} />
                  </button>
                )}
              </label>
              <div className="field-list">
                {panelTab === 'columns' ? (
                  visibleColumns.length ? (
                    <VirtualRows
                      items={visibleColumns}
                      resetKey={fieldListResetKey}
                      revealKey={fieldRevealVersion}
                      scrollToIndex={
                        focusedFieldName
                          ? visibleColumns.findIndex(
                              (column) => column.name === focusedFieldName,
                            )
                          : undefined
                      }
                      render={(column) => (
                        <div
                          ref={
                            column.name === focusedFieldName
                              ? setRevealedField
                              : undefined
                          }
                          className={`field-row ${column.name === pulseFieldName ? 'focused-field' : ''}`}
                        >
                          <Columns3 size={14} />
                          <span>{column.name}</span>
                          <small>{column.dataType}</small>
                        </div>
                      )}
                    />
                  ) : (
                    <p className="field-empty">
                      No columns match {fieldFilter ? `“${fieldFilter}”` : 'this filter'}.
                    </p>
                  )
                ) : (
                  visibleMeasures.length ? (
                    <VirtualRows
                      items={visibleMeasures}
                      resetKey={fieldListResetKey}
                      revealKey={fieldRevealVersion}
                      scrollToIndex={
                        focusedFieldName
                          ? visibleMeasures.findIndex(
                              (measure) => measure.name === focusedFieldName,
                            )
                          : undefined
                      }
                      render={(measure) => (
                        <button
                          ref={
                            measure.name === focusedFieldName
                              ? setRevealedField
                              : undefined
                          }
                          className={`measure-row ${expandedMeasureId === measure.id ? 'active' : ''} ${measure.name === pulseFieldName ? 'focused-field' : ''}`}
                          onClick={() => {
                            if (selectedDetail) setLineageTarget({ id: lineageNodeId(selectedDetail.id, measure.id), name: measure.name, tableId: selectedDetail.id, hidden: !!(measure.hidden || selectedTable?.hidden) });
                            void openMeasure(measure);
                          }}
                        >
                          <Braces size={14} />
                          <span>{measure.name}</span>
                          <ChevronDown size={13} />
                        </button>
                      )}
                    />
                  ) : (
                    <p className="field-empty">
                      No measures match {fieldFilter ? `“${fieldFilter}”` : 'this filter'}.
                    </p>
                  )
                )}
              </div>
              <Collapse open={!!expandedMeasureId}>
                <div className="dax-block">
                  <div className="dax-toolbar">
                    <span>
                      {expandedMeasure?.name}
                    </span>
                    <div>
                      <button aria-label="Open measure lineage" title="Explore measure lineage" onClick={() => {
                        if (expandedMeasure && selectedDetail) { setLineageTarget({ id: lineageNodeId(selectedDetail.id, expandedMeasure.id), name: expandedMeasure.name, tableId: selectedDetail.id, hidden: !!(expandedMeasure.hidden || selectedTable?.hidden) }); setLineageView(true); }
                      }}><GitBranch size={14} /></button>
                      <button
                        aria-label="Open expanded DAX reading view"
                        onClick={(event) => {
                          expandedDaxTriggerRef.current = event.currentTarget;
                          setExpandedDaxType('measure');
                          setExpandedDaxDialog(true);
                        }}
                      >
                        <Maximize2 size={14} />
                      </button>
                    <button
                      onClick={() => void copyMeasureDax()}
                      aria-label="Copy measure definition"
                    >
                      <CopyFeedback copied={copiedLabel === 'Measure'} />
                    </button>
                    </div>
                  </div>
                  <pre className="dax-viewer">
                    {expression ? (
                      <DaxCode code={expression} />
                    ) : (
                      <CodeLoading />
                    )}
                  </pre>
                </div>
              </Collapse>
              <section className="panel-section">
                <h2>
                  <CircleDot size={14} />
                  Connected tables <span>{connectedTables.length}</span>
                </h2>
                <div className="connected-list">
                  {connectedTables.slice(0, 12).map((table) => (
                    <button
                      key={table.id}
                      onClick={() => selectTable(table.id)}
                    >
                      {table.name}
                    </button>
                  ))}
                </div>
                <Collapse open={showAllConnected}>
                  <div className="connected-list connected-extra">
                    {connectedTables.slice(12).map(table => <button key={table.id} onClick={() => selectTable(table.id)}>{table.name}</button>)}
                  </div>
                </Collapse>
                {connectedTables.length > 12 && (
                  <button
                    className="connected-toggle"
                    onClick={() => setShowAllConnected((value) => !value)}
                  >
                    {showAllConnected
                      ? 'Show less'
                      : `Show more (${connectedTables.length - 12})`}
                  </button>
                )}
              </section>
              <section className="panel-section partitions">
                <button
                  className="section-toggle"
                  aria-expanded={showPartitions}
                  onClick={() => setShowPartitions((value) => !value)}
                >
                  <span>
                    <Layers3 size={14} />
                    Partitions <em>{selectedDetail.partitions.length}</em>
                  </span>
                  <ChevronDown size={15} />
                </button>
                <Collapse open={showPartitions}>
                  <div className="partition-list">
                    <div className="partition-row partition-heading">
                      {(
                        [
                          ['name', 'Name'],
                          ['rowCount', 'Rows'],
                          ['processedAt', 'Last Processed'],
                        ] as Array<[PartitionSort, string]>
                      ).map(([sort, label]) => (
                        <button
                          key={sort}
                          aria-label={`Sort partitions by ${label}`}
                          aria-pressed={partitionSort === sort}
                          onClick={() => changePartitionSort(sort)}
                        >
                          {label}
                          {partitionSort === sort &&
                            (partitionDirection === 'asc' ? ' ↑' : ' ↓')}
                        </button>
                      ))}
                    </div>
                    <VirtualRows
                      items={sortedPartitions}
                      render={(partition) => (
                        <div className="partition-row">
                          <span title={partition.name}>{partition.name}</span>
                          <small>
                            {partition.rowCount === null
                              ? 'Unavailable'
                              : `${formatNumber(partition.rowCount)} rows`}
                          </small>
                          <small>{formatDate(partition.processedAt)}</small>
                        </div>
                      )}
                    />
                  </div>
                </Collapse>
              </section>
            </div>
          )}
        </aside>
      )}
      {lineageTarget && <div className="lineage-host" hidden={!lineageView}><MeasureLineage active={lineageView} key={activeModel.id} path={activeModel.lineagePath} initialId={lineageTarget.id} initialName={lineageTarget.name} tables={activeModel.tables} showHidden={showHidden} onShowHiddenChange={value => { setShowHidden(value); if (!value && lineageTarget?.hidden) setLineageTarget({id:"",name:""}); }} preferredTableId={selectedId} motionReduced={motionReduced} onSelect={node => setLineageTarget({ id: node.id, name: node.name, tableId: node.tableId, hidden: node.hidden })} /></div>}
      {expandedDaxDialog && dialogTitle && (
        <div className="dax-dialog-backdrop" role="presentation">
          <dialog
            ref={daxDialogRef}
            className="dax-dialog"
            aria-modal="true"
            aria-labelledby="expanded-dax-title"
          >
            <header>
              <div>
                <span>
                  {expandedDaxType === 'calculated'
                    ? 'Calculated table expression'
                    : 'Measure expression'}
                </span>
                <h2 id="expanded-dax-title">
                  {dialogTitle}
                </h2>
              </div>
              <div>
                <button onClick={() => void copyExpandedDax()} aria-label="Copy expression">
                  <CopyFeedback copied={copiedLabel === (expandedDaxType === 'calculated' ? 'DAX expression' : 'Measure')} /> Copy expression
                </button>
                <button
                  onClick={() => daxDialogRef.current?.close()}
                  aria-label="Close expanded DAX reading view"
                >
                  <X size={18} />
                </button>
              </div>
            </header>
            <pre className="dax-expanded-view">
              {dialogExpression ? <DaxCode code={dialogExpression} /> : <CodeLoading />}
            </pre>
          </dialog>
        </div>
      )}
      {toast && (
        <output className="toast">
          <Check size={14} />
          {toast}
        </output>
      )}
      {loadError && (
        <div className="loading-screen" role="alert">
          <h1>Unable to open the snapshot</h1>
          <p>{loadError}</p>
          <button onClick={() => location.reload()}>Retry</button>
          <button onClick={() => location.assign('?demo=1')}>
            Explore sample data
          </button>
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
