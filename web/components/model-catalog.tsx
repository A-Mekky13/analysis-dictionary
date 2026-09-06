'use client';

import {
  Fragment,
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
  SearchEntry,
  TableDetail,
} from '@/lib/model-types';
import {
  PremiumGraph,
  type PremiumGraphHandle,
} from '@/components/premium-graph';

import { rankSearch } from '@/lib/search';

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
  const [dataMode, setDataMode] = useState<'extracted' | 'sample'>('extracted');
  const [copiedMeasureId, setCopiedMeasureId] = useState('');
  const [toast, setToast] = useState('');
  const [infoOpen, setInfoOpen] = useState(false);
  const [motionOverride, setMotionReduced] = useState<boolean | null>(null);
  const systemMotionReduced = useSyncExternalStore(
    subscribeMotion,
    getMotionPreference,
    serverMotionPreference,
  );
  const motionReduced = motionOverride ?? systemMotionReduced;
  const activeModel = modelCache[activeModelId] ?? emptyModel;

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
    if (!selectedTable?.detailPath || details[selectedTable.id]) return;
    const controller = new AbortController();
    loadTableDetail(selectedTable.detailPath, controller.signal)
      .then((detail) => {
        if (!controller.signal.aborted)
          setDetails((current) => ({ ...current, [detail.id]: detail }));
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setDetailError('Table details could not load.');
      });
    return () => controller.abort();
  }, [details, selectedTable, detailRetry]);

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
    setSelectedId(tableId);
    setSearchFocused(false);
    setExpandedMeasureId('');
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
    modelRequestRef.current?.abort();
    const controller = new AbortController();
    modelRequestRef.current = controller;
    try {
      const graph =
        modelCache[id] ?? (await loadGraph(option, controller.signal));
      if (controller.signal.aborted) return;
      setModelCache((current) => ({ ...current, [id]: graph }));
      setActiveModelId(id);
      setSelectedId('');
      setSearchEntries([]);
      setDetails({});
      setDaxCache({});
      setExpandedMeasureId('');
      setFocusedFieldName('');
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
  const openMeasure = async (measure: TableDetail['measures'][number]) => {
    setExpandedMeasureId((current) =>
      current === measure.id ? '' : measure.id,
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
    ? (daxCache[
        selectedDetail?.measures.find(
          (measure) => measure.id === expandedMeasureId,
        )?.daxPath ?? ''
      ]?.[expandedMeasureId] ??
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
    graphRef.current?.fitView();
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
        className="graph-canvas"
        aria-label="Interactive table relationship graph"
      >
        {activeModelId && (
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
            <button aria-label="Close table details" onClick={clearSelection}>
              <X size={18} />
            </button>
          </div>
          <h1>{selectedTable.name}</h1>
          {!selectedDetail ? (
            <div className="empty-note">
              <output>{detailError || 'Loading table details...'}</output>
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
            <>
              <p className="source-line">
                <Database size={14} />
                <span>{selectedDetail.sourceKind ?? 'SOURCE'}</span>
                <code>{selectedDetail.sourceObject ?? 'Unavailable'}</code>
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
                <button
                  aria-pressed={panelTab === 'columns'}
                  onClick={() => setPanelTab('columns')}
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
                          {partition.rowCount !== null && (
                            <span
                              title={`${formatExactNumber(partition.rowCount)} rows`}
                              aria-label={`${formatExactNumber(partition.rowCount)} rows`}
                            >
                              {formatNumber(partition.rowCount)} rows
                            </span>
                          )}
                          {partition.rowCount !== null && ' · '}
                          {formatDate(partition.processedAt)}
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
