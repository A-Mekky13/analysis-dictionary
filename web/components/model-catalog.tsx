'use client';

import { FitToScreenIcon } from './fit-to-screen-icon';

import {
  Fragment,
  useCallback,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import type { KeyboardEvent as ReactKeyboardEvent, ReactNode } from 'react';
import {
  ArrowRight,
  Braces,
  Check,
  ChevronDown,
  CircleDot,
  Columns3,
  Database,
  EyeOff,
  GitBranch,
  Info,
  Layers3,
  Maximize2,
  Orbit,
  Search,
  Table2,
  X,
} from 'lucide-react';
import {
  loadDax,
  loadCalculatedExpression,
  loadGraph,
  loadLineage,
  loadChanges,
  loadModelOptions,
  loadSearch,
  loadTableDetail,
  type ModelOption,
} from '@/lib/model-loader';
import type {
  LineageSnapshot,
  ModelChange,
  ModelChanges,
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
import { countSearchTypes, filterSearchType, rankSearch, searchSuggestions, type SearchType } from '@/lib/search';
import { copyToClipboard } from '@/lib/clipboard';
import { formatDate } from '@/lib/date-format';
import { DaxCode } from '@/components/dax-code';
import { DaxReadingDialog } from '@/components/dax-reading-dialog';
import { Highlight } from '@/components/highlight';
import { ModelPicker } from '@/components/model-picker';
import { MeasureLineage } from '@/components/measure-lineage';
import { isColumnNode, lineageNodeId } from '@/lib/measure-lineage';
import { readLineageLink, writeLineageLink } from '@/lib/lineage-link';
import { ChangesPanel } from '@/components/changes-panel';
import { readLabs } from '@/lib/labs';
import { SourceRows, type SourceRowsTarget } from '@/components/source-rows';
import { RefreshScript } from '@/components/refresh-script';
import { SiteTour, TourNote } from '@/components/site-tour';
import { rememberTour, shouldOfferTour, tourTable, type TourStepId } from '@/lib/tour';
import { sourceRowsAvailable } from '@/lib/source-rows';
import { CHANGE_WINDOWS, changedFields, changeKey, changesInWindow, describeChangeCount, type ChangeWindow } from '@/lib/model-changes';
import {
  clampVirtualScroll,
  isCurrentFieldReveal,
  matchesIndependentWords,
  countVisibleLinks,
  fieldEmptyMessage,
  resolveFieldTab,
  partitionSources,
  resolveVirtualScroll,
  sortPartitions,
  type FieldTab,
  type PartitionSort,
  type SortDirection,
} from '@/lib/catalog-utils';

const emptyModel: ModelSnapshot = {
  id: '',
  name: 'Loading model',
  capturedAt: '',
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
const formatSnapshotDate = (value: string) => formatDate(value, 'Africa/Cairo');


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
  const viewportHeight = 336;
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

function FieldEmpty({ tab, filter, fields, showHidden, onShowHidden }: {
  tab: FieldTab;
  filter: string;
  fields: { hidden?: boolean }[];
  showHidden: boolean;
  onShowHidden: () => void;
}) {
  const hidden = showHidden ? 0 : fields.filter((field) => field.hidden).length;
  return (
    <p className="field-empty">
      {fieldEmptyMessage(tab, filter, fields.length, hidden)}
      {!filter.trim() && hidden > 0 && (
        <button type="button" onClick={onShowHidden}>Show hidden objects</button>
      )}
    </p>
  );
}

const LAST_MODEL_KEY = 'analysis-dictionary:last-model';
const readLastModel = () => {
  try {
    return localStorage.getItem(LAST_MODEL_KEY);
  } catch {
    return null;
  }
};

// Read once per page load; the server always renders with labs off.
let labsCache: boolean | undefined;
const labsSnapshot = () => (labsCache ??= readLabs());
const noSubscription = () => () => {};

type HistoryMode = 'push' | 'replace' | 'none';
// Table, model and view changes push history entries, so the browser's Back button steps through them.
const writeUrl = (url: URL, mode: HistoryMode) => {
  if (mode === 'none' || url.href === location.href) return;
  if (mode === 'push') history.pushState({}, '', url);
  else history.replaceState({}, '', url);
};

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
  const selectedIdRef = useRef('');
  const pendingRevealRef = useRef<
    { tableId: string; type: 'column' | 'measure'; name: string } | undefined
  >(undefined);
  const daxBlockRef = useRef<HTMLDivElement | null>(null);
  const loadStartedRef = useRef(0);
  const daxEpoch = useRef(0);
  const measureRequest = useRef(0);
  useEffect(() => () => { daxEpoch.current++; }, []);
  const modelRequestRef = useRef<AbortController | null>(null);
  const [loadError, setLoadError] = useState('');
  const [detailError, setDetailError] = useState('');
  const [detailRetry, setDetailRetry] = useState(0);
  // The table whose source list is open under its source line, so moving to another table closes it.
  const [sourcesOpenFor, setSourcesOpenFor] = useState<string | null>(null);
  const [modelOptions, setModelOptions] = useState<ModelOption[]>([]);
  const [modelCache, setModelCache] = useState<Record<string, ModelSnapshot>>(
    {},
  );
  const [activeModelId, setActiveModelId] = useState('');
  const [selectedId, setSelectedId] = useState('');
  const [showHidden, setShowHidden] = useState(false);
  const [query, setQuery] = useState('');
  const [searchType, setSearchType] = useState<SearchType | 'all'>('all');
  const [searchFocused, setSearchFocused] = useState(false);
  const [activeSearchIndex, setActiveSearchIndex] = useState(0);
  const [recentSearches, setRecentSearches] = useState<string[]>([]);
  const [searchEntries, setSearchEntries] = useState<SearchEntry[]>([]);
  const [details, setDetails] = useState<Record<string, TableDetail>>({});
  const [daxCache, setDaxCache] = useState<
    Record<string, Record<string, string>>
  >({});
  const [calculatedExpressionCache, setCalculatedExpressionCache] = useState<
    Record<string, string>
  >({});
  // The tab last chosen, and the table it was chosen on: other tables only treat it as a preference.
  const [tabChoice, setTabChoice] = useState<{ tab: FieldTab; tableId: string }>({ tab: 'columns', tableId: '' });
  const setPanelTab = (tab: FieldTab) => setTabChoice({ tab, tableId: selectedIdRef.current });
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
  // `columnTable` is set when the target is a column (named by table and column, as column names repeat).
  const [lineageTarget, setLineageTarget] = useState<{ id: string; name: string; tableId?: string; hidden?: boolean; columnTable?: string } | null>(null);
  const [lineageDepth, setLineageDepth] = useState({ up: 1, down: 1 });
  const [expandedDaxType, setExpandedDaxType] = useState<
    'measure' | 'calculated'
  >('measure');
  const [loading, setLoading] = useState(true);
  const [loadingPhase, setLoadingPhase] = useState('Loading model index');
  const [loadingProgress, setLoadingProgress] = useState(12);
  const [loadingElapsed, setLoadingElapsed] = useState(0);
  const [dataMode, setDataMode] = useState<'extracted' | 'sample'>('extracted');
  const [toast, setToast] = useState('');
  // One source rows window at a time; opening another replaces it. Offered only where the rows helper runs.
  const [rowsTarget, setRowsTarget] = useState<SourceRowsTarget | null>(null);
  // The source the window opens on when one is picked from the side panel's source list; counted, so picking
  // again opens the window afresh on that source even when it is already showing.
  const [rowsStart, setRowsStart] = useState<{ source: string | null; count: number }>({ source: null, count: 0 });
  const [rowsAvailable, setRowsAvailable] = useState(false);
  useEffect(() => {
    let live = true;
    void sourceRowsAvailable().then((available) => live && setRowsAvailable(available));
    return () => {
      live = false;
    };
  }, []);
  const [copiedLabel, setCopiedLabel] = useState('');
  useEffect(() => { if (!copiedLabel) return; const timer = setTimeout(() => setCopiedLabel(''), 1400); return () => clearTimeout(timer); }, [copiedLabel]);
  const [infoOpen, setInfoOpen] = useState(false);
  // While the tour runs, the table that was open before it, to go back to afterwards.
  const [tour, setTour] = useState<{ before: string } | null>(null);
  const [tourNote, setTourNote] = useState(false);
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
  // The header describes what the graph shows; the model picker always counts every table.
  const visibleLinkCount = useMemo(
    () => countVisibleLinks(activeModel.links, new Set(visibleTables.map((table) => table.id))),
    [activeModel.links, visibleTables],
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
  const panelTab =
    tabChoice.tableId === selectedId
      ? tabChoice.tab
      : resolveFieldTab(tabChoice.tab, {
          columns: selectedDetail?.columns.filter((item) => showHidden || !item.hidden).length ?? 0,
          measures: selectedDetail?.measures.filter((item) => showHidden || !item.hidden).length ?? 0,
        });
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
        // A link's model wins; otherwise reopen the model used last on this browser.
        const requested = new URLSearchParams(location.search).get('model') ?? readLastModel();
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
        const initialTable =
          requestedTable && graph.tables.some((table) => table.id === requestedTable)
            ? requestedTable
            : '';
        selectedIdRef.current = initialTable;
        setSelectedId(initialTable);
        if (graph.tables.find((table) => table.id === requestedTable)?.hidden)
          setShowHidden(true);
        const link = readLineageLink(location.search);
        if (link) {
          // Links carry the measure name; Lineage resolves it to an ID once its data loads.
          setLineageTarget(link.column ? { id: '', name: link.column.name, columnTable: link.column.table } : { id: '', name: link.measure });
          setLineageDepth({ up: link.up, down: link.down });
          setLineageView(true);
        }
        setLoadingPhase('Opening graph');
        setLoadingProgress(100);
        window.setTimeout(() => {
          if (controller.signal.aborted) return;
          setLoading(false);
          if (shouldOfferTour()) setTour({ before: '' });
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
        let sample;
        try {
          sample = await import('@/lib/sample-model');
        } catch {
          if (!controller.signal.aborted) {
            setLoadError('The sample model could not load. Reload to retry.');
            setLoading(false);
          }
          return;
        }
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
  const rankedResults = useMemo(
    () =>
      rankSearch(
        activeModel.searchPath ? searchEntries : sampleSearch,
        query,
        showHidden,
      ),
    [query, searchEntries, showHidden, sampleSearch, activeModel.searchPath],
  );

  // Other models' search indexes load on first search, so results can say where else a name exists.
  const [otherSearch, setOtherSearch] = useState<Record<string, SearchEntry[]>>({});
  const searching = searchFocused && !!query.trim();
  useEffect(() => {
    if (!searching) return;
    const controller = new AbortController();
    for (const option of modelOptions) {
      if (option.id === activeModelId || option.source !== 'extracted' || otherSearch[option.id]) continue;
      loadSearch(option.searchPath, controller.signal)
        .then((entries) => {
          if (!controller.signal.aborted) setOtherSearch((current) => ({ ...current, [option.id]: entries }));
        })
        .catch(() => {
          // Optional hint only; the current model's search is unaffected.
        });
    }
    return () => controller.abort();
  }, [searching, modelOptions, activeModelId, otherSearch]);
  const otherModelMatches = useMemo(
    () =>
      query.trim()
        ? modelOptions
            .filter((option) => option.id !== activeModelId && otherSearch[option.id])
            .map((option) => ({ id: option.id, name: option.name, count: rankSearch(otherSearch[option.id], query, showHidden).length }))
            .filter((match) => match.count > 0)
        : [],
    [query, modelOptions, activeModelId, otherSearch, showHidden],
  );
  const searchElsewhere = otherModelMatches.map((match) => (
    <button
      type="button"
      className="search-elsewhere"
      key={match.id}
      // Keep focus in the input so the search stays open on the other model.
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => void selectModel(match.id, { keepQuery: true })}
    >
      <span>
        Also in <strong>{match.name}</strong>: {match.count.toLocaleString()} {match.count === 1 ? 'match' : 'matches'}
      </span>
      <ArrowRight size={13} />
    </button>
  ));
  const searchTypeCounts = useMemo(() => countSearchTypes(rankedResults), [rankedResults]);
  const typedResults = useMemo(() => filterSearchType(rankedResults, searchType), [rankedResults, searchType]);
  const suggestions = useMemo(() => searchSuggestions(typedResults.results), [typedResults]);
  const searchTypes = (['table', 'measure', 'column'] as const).filter((type) => searchTypeCounts[type] > 0);
  const searchResults = suggestions.results;

  const selectTable = (
    tableId: string,
    kind?: SearchEntry['type'],
    fieldName?: string,
    historyMode: HistoryMode = 'push',
  ) => {
    // The source rows window belongs to its table: picking another one closes it (and stops its query).
    if (rowsTarget && (rowsTarget.model !== activeModel.id || rowsTarget.table !== tableId)) setRowsTarget(null);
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
    setSearchType('all');
    if (kind === 'measure') setPanelTab('measures');
    if (kind === 'column') setPanelTab('columns');
    // Selecting a table always means the Tables view.
    const url = writeLineageLink(new URL(location.href), null);
    url.searchParams.set('model', activeModel.id);
    url.searchParams.set('table', tableId);
    writeUrl(url, historyMode);
  };
  useEffect(() => {
    if (!activeModelId || dataMode !== 'extracted') return;
    try {
      localStorage.setItem(LAST_MODEL_KEY, activeModelId);
    } catch {
      // Remembering the model is a convenience only.
    }
  }, [activeModelId, dataMode]);
  // Name the browser tab after what's open, so tabs and Back/Forward history are told apart.
  const titleSubject = lineageView
    ? [lineageTarget?.columnTable ? `${lineageTarget.columnTable}[${lineageTarget.name}]` : lineageTarget?.name, 'Lineage'].filter(Boolean).join(' · ')
    : selectedTable?.name ?? '';
  useEffect(() => {
    if (loading) return;
    const parts = [titleSubject, activeModel.name].filter(Boolean);
    document.title = parts.length ? `${parts.join(' · ')} — Analysis Dictionary` : 'Analysis Dictionary';
  }, [loading, titleSubject, activeModel.name]);
  // Keep the Lineage view shareable. Waits for the initial load, which reads these parameters.
  const lineageMeasure = lineageTarget?.name ?? '';
  const lineageColumnTable = lineageTarget?.columnTable;
  useEffect(() => {
    if (loading || !activeModelId) return;
    const url = writeLineageLink(new URL(location.href),
      lineageView
        ? lineageColumnTable
          ? { measure: '', column: { table: lineageColumnTable, name: lineageMeasure }, up: lineageDepth.up, down: lineageDepth.down }
          : { measure: lineageMeasure, up: lineageDepth.up, down: lineageDepth.down }
        : null);
    // Measure IDs are only unique within a model, so a lineage link must name its model.
    if (lineageView) url.searchParams.set('model', activeModelId);
    // Switching between Tables and Lineage is a step Back can undo; changes within Lineage are not.
    writeUrl(url, (readLineageLink(location.search) !== null) !== lineageView ? 'push' : 'replace');
  }, [loading, activeModelId, lineageView, lineageMeasure, lineageColumnTable, lineageDepth]);
  const selectModel = async (
    id: string,
    {
      tableId = '',
      historyMode = 'push',
      keepQuery = false,
    }: { tableId?: string; historyMode?: HistoryMode; keepQuery?: boolean } = {},
  ) => {
    if (rowsTarget && (rowsTarget.model !== id || rowsTarget.table !== tableId)) setRowsTarget(null);
    // Switching from inside Lineage stays in Lineage, on that model's starting page.
    setLineageTarget(lineageView ? { id: '', name: '' } : null);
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
      daxEpoch.current++;
      measureRequest.current++;
      setActiveModelId(id);
      const table = graph.tables.find((item) => item.id === tableId);
      if (table?.hidden) setShowHidden(true);
      selectedIdRef.current = table?.id ?? '';
      setSelectedId(table?.id ?? '');
      // Reuse an index already loaded for the "Also in" hint, so a kept search shows results at once.
      setSearchEntries(otherSearch[id] ?? []);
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
      if (!keepQuery) {
        setQuery('');
        setSearchType('all');
      }
      setActiveSearchIndex(0);
      const url = new URL(location.href);
      url.searchParams.set('model', id);
      url.searchParams.delete('table');
      writeUrl(url, historyMode);
    } catch {
      if (!controller.signal.aborted)
        setToast('Model could not load. Select it again to retry.');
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
    const epoch = daxEpoch.current;
    const request = ++measureRequest.current;
    const tableId = selectedIdRef.current;
    if (!measure.daxPath) return;
    try {
      const expressions = await loadDax(measure.daxPath);
      if (epoch !== daxEpoch.current) return;
      setDaxCache((current) => ({
        ...current,
        [measure.daxPath!]: expressions,
      }));
    } catch {
      if (epoch !== daxEpoch.current || request !== measureRequest.current || tableId !== selectedIdRef.current) return;
      setToast('DAX could not load. Click the measure to retry.');
      setExpandedMeasureId((current) =>
        current === measure.id ? '' : current,
      );
    }
  }, []);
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
      setTabChoice({ tab: 'measures', tableId: detail.id });
      setFocusedFieldName(measure.name);
      void openMeasure(measure, true);
    } else {
      const column = detail.columns.find((item) => item.name === pending.name);
      if (!column) return;
      setFieldFilter('');
      setTabChoice({ tab: 'columns', tableId: detail.id });
      setFocusedFieldName(column.name);
    }
    pendingRevealRef.current = undefined;
  }, [openMeasure]);
  useEffect(() => {
    if (!selectedTable?.detailPath || details[selectedTable.id]) return;
    const controller = new AbortController();
    const epoch = daxEpoch.current;
    loadTableDetail(selectedTable.detailPath, controller.signal)
      .then((detail) => {
        if (!controller.signal.aborted && epoch === daxEpoch.current) {
          setDetails((current) => ({ ...current, [detail.id]: detail }));
          requestAnimationFrame(() => {
            if (epoch === daxEpoch.current) revealPendingField(detail);
          });
        }
      })
      .catch(() => {
        if (!controller.signal.aborted && epoch === daxEpoch.current)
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
  // Column usage comes from the lineage file: how many measures read each column directly.
  const [usageLineage, setUsageLineage] = useState<{ path: string; data: LineageSnapshot } | null>(null);
  const usagePath = activeModel.lineagePath;
  const needsUsage = !!selectedDetail && !lineageView;
  useEffect(() => {
    if (!needsUsage || !usagePath || usageLineage?.path === usagePath) return;
    const controller = new AbortController();
    loadLineage(usagePath, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setUsageLineage({ path: usagePath, data });
      })
      .catch(() => {
        // Usage counts are extra information; the columns list works without them.
      });
    return () => controller.abort();
  }, [needsUsage, usagePath, usageLineage]);
  const columnReaders = useMemo(() => {
    if (!usageLineage || usageLineage.path !== usagePath) return undefined;
    const columns = new Set(usageLineage.data.nodes.filter(isColumnNode).map((node) => node.id));
    // A snapshot from before column usage was extracted has no column nodes: show no counts rather than zeros.
    if (!columns.size) return undefined;
    const readers = new Map<string, Set<string>>();
    for (const edge of usageLineage.data.edges) {
      if (!columns.has(edge.source)) continue;
      if (!readers.has(edge.source)) readers.set(edge.source, new Set());
      readers.get(edge.source)!.add(edge.target);
    }
    return new Map([...readers].map(([id, measures]) => [id, measures.size]));
  }, [usageLineage, usagePath]);
  const openColumnLineage = (column: TableDetail['columns'][number]) => {
    if (!selectedDetail || !column.id) return;
    setLineageTarget({
      id: lineageNodeId(selectedDetail.id, column.id),
      name: column.name,
      tableId: selectedDetail.id,
      hidden: !!(column.hidden || selectedTable?.hidden),
      columnTable: selectedDetail.name,
    });
    setLineageView(true);
  };
  const columnUsage = (column: TableDetail['columns'][number]) => {
    const readers = selectedDetail && column.id ? columnReaders?.get(lineageNodeId(selectedDetail.id, column.id)) : undefined;
    if (!readers) return null;
    return (
      <button
        type="button"
        className="column-usage"
        title="Show the measures that read this column in Lineage"
        onClick={() => openColumnLineage(column)}
      >
        used by {readers}
      </button>
    );
  };
  // Changes is a labs feature: hidden unless this browser opted in with ?labs=1.
  const labs = useSyncExternalStore(noSubscription, labsSnapshot, () => false);
  // Change history from the extractor's rolling log; older extractions have none, and then nothing shows.
  const [changeLog, setChangeLog] = useState<{ path: string; data: ModelChanges } | null>(null);
  const [changesOpen, setChangesOpen] = useState(false);
  const [changesWindow, setChangesWindow] = useState<ChangeWindow>('7');
  const changesPath = activeModel.changesPath;
  useEffect(() => {
    if (!labs || !changesPath || changeLog?.path === changesPath) return;
    const controller = new AbortController();
    loadChanges(changesPath, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setChangeLog({ path: changesPath, data });
      })
      .catch(() => {
        // Change history is extra information; the rest of the app works without it.
      });
    return () => controller.abort();
  }, [labs, changesPath, changeLog]);
  const modelChanges = labs && changesPath && changeLog?.path === changesPath ? changeLog.data : null;
  const windowChanges = useMemo(
    () => (modelChanges ? changesInWindow(modelChanges, activeModel.capturedAt, changesWindow) : []),
    [modelChanges, activeModel.capturedAt, changesWindow],
  );
  const changedFieldMap = useMemo(() => changedFields(windowChanges), [windowChanges]);
  const changeDot = (kind: 'column' | 'measure', name: string) => {
    const change = selectedDetail && changedFieldMap.get(changeKey(kind, selectedDetail.name, name));
    if (!change) return null;
    const date = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'Africa/Cairo' }).format(new Date(change.at));
    const label = [`${change.change[0].toUpperCase()}${change.change.slice(1)} ${date}`, change.detail].filter(Boolean).join(' · ');
    return <span className="change-dot" title={label}><span className="sr-only">{label}</span></span>;
  };
  const openChange = (change: ModelChange) => {
    // Relationships open their "from" table.
    const table = activeModel.tables.find((item) => item.name.toLowerCase() === change.table.toLowerCase());
    if (!table) return;
    setChangesOpen(false);
    setLineageView(false);
    if (change.kind === 'measure' || change.kind === 'column') selectTable(table.id, change.kind, change.name);
    else selectTable(table.id);
  };
  const fieldListResetKey = `${selectedId}:${panelTab}:${fieldFilter}:${showHidden}`;
  const setRevealedField = useCallback((node: HTMLElement | null) => {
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
  // The formula opens below the list, so bring it into view once it has expanded (and again when it loads).
  const hasExpression = !!expression;
  useEffect(() => {
    if (!expandedMeasureId) return;
    const timer = setTimeout(
      () => daxBlockRef.current?.scrollIntoView({ block: 'nearest', behavior: motionReduced ? 'auto' : 'smooth' }),
      motionReduced ? 0 : 200,
    );
    return () => clearTimeout(timer);
  }, [expandedMeasureId, hasExpression, motionReduced]);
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
  const detailSources = selectedDetail ? partitionSources(selectedDetail.partitions) : [];
  const multipleSources = detailSources.length > 1;
  const sourcesOpen = multipleSources && sourcesOpenFor === selectedDetail?.id;
  const copyText = async (value: string, label: string) => {
    const copied = await copyToClipboard(value);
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
    const epoch = daxEpoch.current;
    const tableId = selectedIdRef.current;
    try {
      const loaded = await loadCalculatedExpression(calculatedExpressionPath);
      if (epoch !== daxEpoch.current || tableId !== selectedIdRef.current) return;
      setCalculatedExpressionCache((current) => ({
        ...current,
        [calculatedExpressionPath]: loaded,
      }));
    } catch {
      if (epoch !== daxEpoch.current || tableId !== selectedIdRef.current) return;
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
  // Calculation groups and tables without a recorded source have nothing to query; calculated tables do
  // (a copy shows its original's source, a derived one its DAX), so the window decides for those.
  const rowsReason: { ok: true } | { ok: false; why: string } =
    selectedDetail?.sourceKind === 'CALCULATION GROUP' || selectedTable?.kind === 'calculationGroup'
      ? { ok: false, why: 'A calculation group has no rows of its own' }
      : !isCalculatedTable && !selectedDetail?.sourceObject
        ? { ok: false, why: 'No source is recorded for this table' }
        : { ok: true };
  const openSourceRows = (source: string | null = null) => {
    if (!selectedDetail || !rowsReason.ok) return;
    setRowsStart((current) => ({ source, count: current.count + 1 }));
    setRowsTarget({
      model: activeModel.id,
      modelName: activeModel.name,
      table: selectedDetail.id,
      tableName: selectedDetail.name,
      sourceHint: isCalculatedTable ? null : selectedDetail.sourceObject,
      expressionPath: selectedDetail.calculatedExpressionPath,
    });
  };
  const fitView = () => graphRef.current?.fitView();
  const clearSelection = (historyMode: HistoryMode = 'push') => {
    // Closing the panel (or clicking empty graph space) closes the table's source rows too.
    setRowsTarget(null);
    selectedIdRef.current = '';
    setSelectedId('');
    pendingRevealRef.current = undefined;
    setExpandedDaxDialog(false);
    const url = new URL(location.href);
    url.searchParams.delete('table');
    writeUrl(url, historyMode);
  };
  // The tour looks at the bare graph, except for the steps that open an example table. It leaves the URL alone.
  const startTour = () => {
    setInfoOpen(false);
    setTourNote(false);
    setTour({ before: selectedIdRef.current });
    if (selectedIdRef.current) clearSelection('none');
  };
  const showTourStep = (step: TourStepId) => {
    const opens = step === 'relationships' || step === 'table';
    const example = opens ? tourTable(activeModel.tables, activeModel.links) : '';
    if (example && example === selectedIdRef.current) return;
    if (example) selectTable(example, undefined, undefined, 'none');
    else if (selectedIdRef.current) clearSelection('none');
  };
  const closeTour = (moved = false) => {
    if (!tour) return;
    if (tour.before && !moved) selectTable(tour.before, undefined, undefined, 'none');
    else if (selectedIdRef.current && !moved) clearSelection('none');
    setTour(null);
    setTourNote(true);
    rememberTour();
  };
  // Back and Forward restore the model, table and view their history entry recorded.
  const restoreFromUrl = useEffectEvent(() => {
    const params = new URLSearchParams(location.search);
    const link = readLineageLink(location.search);
    setLineageView(!!link);
    const linkedName = link?.column?.name ?? link?.measure ?? '';
    if (link && (linkedName !== (lineageTarget?.name ?? '') || link.column?.table !== lineageTarget?.columnTable))
      setLineageTarget(link.column ? { id: '', name: link.column.name, columnTable: link.column.table } : { id: '', name: link.measure });
    const modelId = params.get('model') ?? activeModelId;
    const tableId = params.get('table') ?? '';
    if (modelId !== activeModelId) {
      if (modelOptions.some((option) => option.id === modelId)) void selectModel(modelId, { tableId, historyMode: 'none' });
      return;
    }
    if (tableId === selectedIdRef.current) return;
    if (activeModel.tables.some((table) => table.id === tableId)) selectTable(tableId, undefined, undefined, 'none');
    else clearSelection('none');
  });
  useEffect(() => {
    const onPopState = () => restoreFromUrl();
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);
  const onPageKey = useEffectEvent((event: KeyboardEvent) => {
    if (event.key === 'Escape' && changesOpen && !event.defaultPrevented && !expandedDaxDialog) {
      event.preventDefault();
      setChangesOpen(false);
      return;
    }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      if (expandedDaxDialog || lineageView) return;
      searchInputRef.current?.focus();
    }
    if (event.key !== 'Escape' || event.defaultPrevented || expandedDaxDialog || lineageView) return;
    // Escape leaves the search first; outside any text box it closes the table panel, like deselecting in Lineage.
    if (query || event.target === searchInputRef.current) {
      setQuery('');
      setSearchType('all');
      searchInputRef.current?.blur();
      return;
    }
    if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) return;
    if (selectedId) clearSelection();
  });
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => onPageKey(event);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <main
      className={`catalog-shell ${lineageView ? 'lineage-active' : ''} ${selectedTable ? 'panel-open' : 'panel-closed'} ${motionReduced ? 'motion-reduced' : ''}`}
    >

      <UiTooltips />
      <nav className="workspace-switch" aria-label="Workspace view">
        <SlidingIndicator value={String(lineageView)} />
        <button aria-pressed={!lineageView} onClick={() => { if (!lineageView) return; setLineageView(false); if (lineageTarget?.tableId) selectTable(lineageTarget.tableId, lineageTarget.columnTable ? 'column' : 'measure', lineageTarget.name); }}>Tables</button>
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
            onClear={() => clearSelection()}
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
          <span>
            {visibleTables.length < activeModel.tables.length
              ? `${visibleTables.length} of ${activeModel.tables.length} tables`
              : `${visibleTables.length} tables`}
          </span>
          <span>{visibleLinkCount} relationships</span>
        </div>
      </header>
      <section inert={lineageView} className="control-stack" aria-label="Model and table controls">
        <ModelPicker
          options={modelOptions}
          activeId={activeModelId}
          activeName={activeModel.name}
          activeTableCount={activeModel.tables.length}
          onSelect={(id) => void selectModel(id)}
        />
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
              if (!event.target.value.trim()) setSearchType('all');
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
            <button aria-label="Clear search" onClick={() => { setQuery(''); setSearchType('all'); }}>
              <X size={15} />
            </button>
          )}
          {searchFocused && query.trim() && searchResults.length === 0 && (
            <div className="search-results">
              <p className="search-empty">No matches for “{query.trim()}” in {activeModel.name}</p>
              {searchElsewhere}
            </div>
          )}
          {searchFocused && query && searchResults.length > 0 && (
            <div className="search-results">
              <div className="search-summary">
                <span>
                  {typedResults.results.length.toLocaleString()}{' '}
                  {typedResults.results.length === 1 ? 'match' : 'matches'}
                </span>
                {searchTypes.length > 1 && (
                  <div className="search-filters">
                    {(['all', ...searchTypes] as const).map((type) => (
                      <button
                        type="button"
                        key={type}
                        aria-pressed={typedResults.type === type}
                        // Keep focus in the input so typing and arrow keys carry on.
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() => {
                          setSearchType(type);
                          setActiveSearchIndex(0);
                        }}
                      >
                        {type === 'all' ? 'All' : `${type[0].toUpperCase()}${type.slice(1)}s`}
                        {type !== 'all' && <span>{searchTypeCounts[type].toLocaleString()}</span>}
                      </button>
                    ))}
                  </div>
                )}
              </div>
              {suggestions.groups.map(({ type, entries: group, remaining }) => {
                return group.length ? (
                  <div className="search-group" key={type}>
                    {typedResults.type === 'all' && searchTypes.length > 1 && (
                      <span className={`search-group-label ${type}`}>
                        {type}s
                      </span>
                    )}
                    {group.map(({ result, index }) => {
                      return (
                        <button
                          data-active={index === activeSearchIndex}
                          key={`${result.type}:${result.tableId}:${result.name}`}
                          // The visible type label was dropped (the group heading shows it); keep it for screen readers.
                          aria-label={result.type === 'table' ? `Table ${result.name}` : `${result.type === 'measure' ? 'Measure' : 'Column'} ${result.name} in ${result.tableName}`}
                          onMouseEnter={() => setActiveSearchIndex(index)}
                          onClick={() =>
                            selectTable(
                              result.tableId,
                              result.type,
                              result.name,
                            )
                          }
                        >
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
                    {remaining > 0 && <p className="search-more">{remaining.toLocaleString()} more matches - refine your search</p>}
                  </div>
                ) : null;
              })}
              {searchElsewhere}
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
                clearSelection('replace');
            }}
          />
          <EyeOff size={14} />
          Show hidden objects
        </label>
      </section>
      {activeModel.capturedAt && (
        <div className={`snapshot-timestamp ${changesOpen && modelChanges ? 'changes-open' : ''}`}>
          <span title={activeModel.capturedAt}>Extracted {formatSnapshotDate(activeModel.capturedAt)}</span>
          {modelChanges && (
            <>
              <span aria-hidden="true"> · </span>
              <button
                type="button"
                className="changes-link"
                aria-expanded={changesOpen}
                onClick={() => setChangesOpen((open) => !open)}
              >
                {windowChanges.length ? describeChangeCount(windowChanges.length) : 'No changes'} · {CHANGE_WINDOWS.find((option) => option.id === changesWindow)!.label.toLowerCase()}
              </button>
            </>
          )}
          {changesOpen && modelChanges && (
            <ChangesPanel
              modelName={activeModel.name}
              changes={modelChanges}
              capturedAt={activeModel.capturedAt}
              entries={windowChanges}
              window={changesWindow}
              onWindowChange={setChangesWindow}
              onOpen={openChange}
              onClose={() => setChangesOpen(false)}
            />
          )}
        </div>
      )}
      <div className="canvas-tools" aria-label="Graph view controls">
        <button title="Fit to screen" aria-label="Fit to screen" onClick={fitView}>
          <FitToScreenIcon />
        </button>
        <button
          title={motionReduced ? 'Enable motion' : 'Reduce motion'}
          aria-label="Reduce motion"
          aria-pressed={motionReduced}
          onClick={() => setMotionReduced(!motionReduced)}
        >
          <Orbit size={16} />
        </button>
        <button
          title="Graph help"
          aria-label="Graph help"
          aria-expanded={infoOpen}
          onClick={() => {
            setTourNote(false);
            setInfoOpen((value) => !value);
          }}
        >
          <Info size={16} />
        </button>
      </div>
      {infoOpen && (
        <div className="graph-info">
          <button type="button" className="tour-start" onClick={startTour}>Take the tour</button>
          <strong>Explore the model</strong>
          <span>Drag to rotate · Scroll or Ctrl +/− to zoom</span>
          <span>Hover a sphere to see its relationships; larger, darker spheres have more</span>
          <span>Click a table to inspect it · Esc closes it</span>
          <span>Back and Forward step through what you opened</span>
          <span>Measure lineage (top) shows how measures build on each other and which columns they read</span>
          <span>A column&rsquo;s &ldquo;used by&rdquo; count opens the measures that read it</span>
          {labs && <span>The changes link (bottom left) lists what changed between extractions; a dot marks a changed field</span>}
          <span className="graph-info-labs">
            Change log:{' '}
            <button type="button" title="Copy a link that shows the change log in this browser" onClick={() => void copyText(`${location.origin}/?labs=1`, 'Change log on link')}>?labs=1</button>{' '}
            on ·{' '}
            <button type="button" title="Copy a link that hides the change log in this browser" onClick={() => void copyText(`${location.origin}/?labs=0`, 'Change log off link')}>?labs=0</button>{' '}
            off
          </span>
          <small>Ctrl K to search · results also count matches in other models</small>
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
            <button aria-label="Close table details" onClick={() => clearSelection()}>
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
                {multipleSources && !isCalculatedTable ? (
                  <button
                    type="button"
                    className="source-multi"
                    aria-expanded={sourcesOpen}
                    aria-controls="source-list"
                    onClick={() => setSourcesOpenFor(sourcesOpen ? null : selectedDetail.id)}
                  >
                    {detailSources.length} sources
                    <ChevronDown size={13} />
                  </button>
                ) : (
                  <code>
                    {isCalculatedTable
                      ? 'DAX expression'
                      : selectedDetail.sourceObject ?? 'Unavailable'}
                  </code>
                )}
                {isCalculatedTable && calculatedExpressionPath && (
                  <button
                    className="source-expression"
                    onClick={() => void viewCalculatedExpression()}
                  >
                    View expression
                  </button>
                )}
                {!isCalculatedTable && !multipleSources && selectedDetail.sourceObject && (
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
                {rowsAvailable && dataMode === 'extracted' && (
                  <button
                    type="button"
                    className="source-rows-open"
                    disabled={!rowsReason.ok}
                    title={rowsReason.ok ? 'Show the first rows of this table’s source' : rowsReason.why}
                    aria-pressed={rowsTarget?.model === activeModel.id && rowsTarget.table === selectedDetail.id}
                    onClick={() => openSourceRows()}
                  >
                    <Table2 size={12} />
                    Rows
                  </button>
                )}
              </p>
              {sourcesOpen && (
                <ul className="source-list" id="source-list">
                  {detailSources.map((source) => (
                    <li key={source.name}>
                      {rowsAvailable && dataMode === 'extracted' && rowsReason.ok ? (
                        <button
                          type="button"
                          className="source-list-open"
                          title={`Show the first rows of ${source.name}`}
                          onClick={() => openSourceRows(source.name)}
                        >
                          <code>{source.name}</code>
                          <Table2 size={11} aria-hidden="true" />
                        </button>
                      ) : (
                        <code title={source.name}>{source.name}</code>
                      )}
                      <button
                        className="source-copy"
                        aria-label={`Copy ${source.name}`}
                        title="Copy source name"
                        onClick={() => void copyText(source.name, source.name)}
                      >
                        <CopyFeedback copied={copiedLabel === source.name} />
                      </button>
                      <span
                        title={
                          source.rows === null ? undefined : `${formatExactNumber(source.rows)} rows`
                        }
                      >
                        {source.partitions} {source.partitions === 1 ? 'partition' : 'partitions'}
                        {source.rows !== null && ` · ${formatNumber(source.rows)} rows`}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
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
                  <RefreshScript
                    database={activeModel.name}
                    table={selectedDetail.name}
                    partitions={selectedDetail.partitions}
                    copied={copiedLabel === 'Refresh script'}
                    onCopy={(script) => void copyText(script, 'Refresh script')}
                  />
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
                          {changeDot('column', column.name)}
                          <small>
                            {columnUsage(column)}
                            {column.dataType}
                          </small>
                        </div>
                      )}
                    />
                  ) : (
                    <FieldEmpty
                      tab="columns"
                      filter={fieldFilter}
                      fields={selectedDetail.columns}
                      showHidden={showHidden}
                      onShowHidden={() => setShowHidden(true)}
                    />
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
                          aria-expanded={expandedMeasureId === measure.id}
                          onClick={() => {
                            if (selectedDetail) setLineageTarget({ id: lineageNodeId(selectedDetail.id, measure.id), name: measure.name, tableId: selectedDetail.id, hidden: !!(measure.hidden || selectedTable?.hidden) });
                            void openMeasure(measure);
                          }}
                        >
                          <Braces size={14} />
                          <span>{measure.name}</span>
                          {changeDot('measure', measure.name)}
                          <ChevronDown size={13} />
                        </button>
                      )}
                    />
                  ) : (
                    <FieldEmpty
                      tab="measures"
                      filter={fieldFilter}
                      fields={selectedDetail.measures}
                      showHidden={showHidden}
                      onShowHidden={() => setShowHidden(true)}
                    />
                  )
                )}
              </div>
              <Collapse open={!!expandedMeasureId}>
                <div className="dax-block" ref={daxBlockRef}>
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
                        onClick={() => {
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
      {rowsTarget && rowsTarget.model === activeModel.id && rowsTarget.table === selectedId && (
        // Shown only while its table is selected. Kept (hidden) while another view is shown, so a running
        // query is not lost on the way there and back; closing it stops the query.
        <div className="source-rows-host" hidden={lineageView}>
          <SourceRows
            key={`${rowsTarget.model}:${rowsTarget.table}:${rowsStart.count}`}
            target={rowsTarget}
            initialSource={rowsStart.source}
            variant="window"
            // Its table is always the selected one; the title brings it back into view in the graph.
            onSelectTable={() => graphRef.current?.focusNode(rowsTarget.table)}
            selectLabel={`Show ${rowsTarget.tableName} in the graph`}
            onClose={() => setRowsTarget(null)}
          />
        </div>
      )}
      {lineageTarget && (
        <div className="lineage-host" hidden={!lineageView}>
          <MeasureLineage
            active={lineageView}
            key={activeModel.id}
            modelId={activeModel.id}
            path={activeModel.lineagePath}
            initialId={lineageTarget.id}
            initialName={lineageTarget.name}
            initialColumnTable={lineageTarget.columnTable}
            initialUp={lineageDepth.up}
            initialDown={lineageDepth.down}
            tables={activeModel.tables}
            showHidden={showHidden}
            onShowHiddenChange={value => { setShowHidden(value); if (!value && lineageTarget?.hidden) setLineageTarget({id:"",name:""}); }}
            preferredTableId={selectedId}
            motionReduced={motionReduced}
            modelPicker={
              <ModelPicker
                className="lineage-model-picker"
                options={modelOptions}
                activeId={activeModelId}
                activeName={activeModel.name}
                activeTableCount={activeModel.tables.length}
                onSelect={(id) => void selectModel(id)}
              />
            }
            onSelect={node => setLineageTarget({ id: node.id, name: node.name, tableId: node.tableId, hidden: node.hidden, columnTable: isColumnNode(node) ? node.tableName : undefined })}
            onDepthChange={(up, down) => setLineageDepth({ up, down })}
            onNameUnresolved={() => setLineageTarget({ id: '', name: '' })}
            onClear={() => setLineageTarget({ id: '', name: '' })}
          />
        </div>
      )}
      {expandedDaxDialog && dialogTitle && (
        <DaxReadingDialog
          label={expandedDaxType === 'calculated' ? 'Calculated table expression' : 'Measure expression'}
          title={dialogTitle}
          expression={dialogExpression}
          copied={copiedLabel === (expandedDaxType === 'calculated' ? 'DAX expression' : 'Measure')}
          onCopy={() => void copyExpandedDax()}
          onClose={() => setExpandedDaxDialog(false)}
        />
      )}
      {tourNote && !lineageView && <TourNote onGone={() => setTourNote(false)} />}
      {tour && <SiteTour onStep={showTourStep} onClose={closeTour} />}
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
