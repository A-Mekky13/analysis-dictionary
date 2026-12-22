import { createRequestCache } from './request-cache.ts';
import type {
  ModelSnapshot,
  SearchEntry,
  TableDetail,
  TableKind,
} from '@/lib/model-types';

export type ModelOption = {
  id: string;
  name: string;
  graphPath: string;
  searchPath: string;
  tableCount: number;
  relationshipCount: number;
  source: 'extracted' | 'sample';
};
type Manifest = { schemaVersion: number; models: ModelOption[] };
type RawGraph = {
  schemaVersion: number;
  id: string;
  name: string;
  capturedAt: string;
  tables: Array<{
    id: string;
    name: string;
    kind: TableKind;
    hidden: boolean;
    x: number;
    y: number;
    z: number;
    detailPath: string;
  }>;
  relationships: Array<{ sourceTableId: string; targetTableId: string }>;
  lineagePath?: string | null;
  changesPath?: string | null;
};
type RawDetail = {
  schemaVersion: number;
  id: string;
  name: string;
  rowCount: number | null;
  latestProcessedAt: string | null;
  source: { objectName: string | null; kind: string | null } | null;
  calculatedExpressionPath?: string | null;
  columns: TableDetail['columns'];
  measures: TableDetail['measures'];
  partitions: Array<{
    name: string;
    rowCount: number | null;
    processedAt: string | null;
    source?: { objectName?: string | null } | null;
  }>;
};

const immutableFiles = createRequestCache();
const getJson = <T>(path: string, signal?: AbortSignal): Promise<T> =>
  path.startsWith('snapshots/')
    ? immutableFiles(path, () => fetchJson<T>(path), signal)
    : fetchJson<T>(path, signal);

const fetchJson = async <T>(path: string, signal?: AbortSignal): Promise<T> => {
  const response = await fetch(`/data/${path.replace(/^\/+/, '')}`, {
    cache: path.startsWith('snapshots/') ? 'force-cache' : 'no-cache',
    signal,
  });
  if (!response.ok)
    throw new Error(`Snapshot request failed (${response.status})`);
  const value = await response.json();
  if (
    !value ||
    typeof value !== 'object' ||
    !('schemaVersion' in value) ||
    value.schemaVersion !== 2
  )
    throw new Error(
      'Unsupported snapshot version. Run the version 2 extractor.',
    );
  return value as T;
};

export const loadModelOptions = async (signal?: AbortSignal) => {
  const manifest = await getJson<Manifest>('models.json', signal);
  if (manifest.schemaVersion !== 2)
    throw new Error('Run the version 2 extractor');
  return manifest.models.map((model) => ({
    ...model,
    source: 'extracted' as const,
  }));
};

export const loadGraph = async (
  option: ModelOption,
  signal?: AbortSignal,
): Promise<ModelSnapshot> => {
  const raw = await getJson<RawGraph>(option.graphPath, signal);
  return {
    id: raw.id,
    name: raw.name,
    capturedAt: raw.capturedAt,
    searchPath: option.searchPath,
    lineagePath: raw.lineagePath ?? undefined,
    changesPath: raw.changesPath ?? undefined,
    tables: raw.tables,
    links: raw.relationships.map((link) => ({
      source: link.sourceTableId,
      target: link.targetTableId,
    })),
  };
};

export const loadLineage = async (path: string, signal?: AbortSignal): Promise<import('@/lib/model-types').LineageSnapshot> => {
  const raw = await getJson<{ status: 'complete' | 'partial' | 'unavailable'; nodes: import('@/lib/model-types').LineageNode[]; edges: import('@/lib/model-types').LineageEdge[]; unresolvedCount?: number; warning?: string | null }>(path, signal);
  if (!['complete', 'partial', 'unavailable'].includes(raw.status) || !Array.isArray(raw.nodes) || !Array.isArray(raw.edges)) throw new Error('Invalid lineage snapshot');
  const ids = new Set<string>();
  for (const node of raw.nodes) {
    if (!node || typeof node.id !== 'string' || !node.id || ids.has(node.id) || typeof node.name !== 'string' || typeof node.tableId !== 'string' || typeof node.tableName !== 'string') throw new Error('Invalid lineage node');
    ids.add(node.id);
  }
  if (raw.edges.some(edge => !edge || !ids.has(edge.source) || !ids.has(edge.target))) throw new Error('Invalid lineage edge');
  return { status: raw.status, nodes: raw.nodes, edges: raw.edges, unresolvedCount: raw.unresolvedCount ?? 0, warning: raw.warning };
};

const changeKinds = ['table', 'column', 'measure', 'relationship'];
const changeTypes = ['added', 'removed', 'changed', 'renamed'];
export const loadChanges = async (path: string, signal?: AbortSignal): Promise<import('@/lib/model-types').ModelChanges> => {
  const raw = await getJson<import('@/lib/model-types').ModelChanges>(path, signal);
  if (typeof raw.trackedSince !== 'string' || !Array.isArray(raw.entries)) throw new Error('Invalid change history');
  for (const entry of raw.entries)
    if (!entry || typeof entry.at !== 'string' || !changeKinds.includes(entry.kind) || !changeTypes.includes(entry.change) || typeof entry.table !== 'string' || typeof entry.name !== 'string') throw new Error('Invalid change entry');
  return { trackedSince: raw.trackedSince, entries: raw.entries };
};

type SearchFile = {
  tables?: Array<{ id: string; name: string }>;
  entries: Array<
    | SearchEntry
    | {
        type: SearchEntry['type'];
        name: string;
        table: number;
        hidden: boolean;
      }
  >;
};
export const loadSearch = async (
  path: string,
  signal?: AbortSignal,
): Promise<SearchEntry[]> => {
  const raw = await getJson<SearchFile>(path, signal);
  return raw.entries.map((entry) => {
    if ('tableId' in entry) return entry;
    const table = raw.tables?.[entry.table];
    if (!table) throw new Error('Invalid search table reference');
    return {
      type: entry.type,
      name: entry.name,
      normalizedName: entry.name.trim().toLowerCase(),
      tableId: table.id,
      tableName: table.name,
      hidden: entry.hidden,
    };
  });
};

export const loadTableDetail = async (
  path: string,
  signal?: AbortSignal,
): Promise<TableDetail> => {
  const raw = await getJson<RawDetail>(path, signal);
  return {
    id: raw.id,
    name: raw.name,
    rowCount: raw.rowCount,
    processedAt: raw.latestProcessedAt,
    sourceObject: raw.source?.objectName,
    sourceKind: raw.source?.kind,
    calculatedExpressionPath: raw.calculatedExpressionPath,
    columns: raw.columns,
    measures: raw.measures,
    partitions: raw.partitions.map(({ name, rowCount, processedAt, source }) => ({
      name,
      rowCount,
      processedAt,
      sourceObject: source?.objectName ?? null,
    })),
  };
};

export const loadDax = async (path: string, signal?: AbortSignal) =>
  (await getJson<{ expressions: Record<string, string> }>(path, signal))
    .expressions;

export const loadCalculatedExpression = async (
  path: string,
  signal?: AbortSignal,
) => (await getJson<{ expression: string }>(path, signal)).expression;
