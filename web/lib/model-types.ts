export type TableKind = 'fact' | 'dimension' | 'calculated' | 'calculationGroup' | 'helper' | 'other';
export type Column = { id?: string; name: string; dataType: string; hidden?: boolean };
export type Measure = { id: string; name: string; hidden?: boolean; daxPath?: string; expression?: string };
export type Partition = { name: string; rowCount: number | null; processedAt: string | null; sourceObject?: string | null };
export type ModelTable = { id: string; name: string; kind: TableKind; hidden?: boolean; x?: number; y?: number; z?: number; detailPath?: string; rowCount?: number | null; processedAt?: string | null; sourceObject?: string | null; sourceKind?: string | null; columns?: Column[]; measures?: Measure[]; partitions?: Partition[] };
export type ModelLink = { source: string; target: string };
/** `kind` is 'column' for columns that measures read; measures have no kind. */
export type LineageNode = { id: string; name: string; tableId: string; tableName: string; hidden: boolean; kind?: 'column' };
export type LineageEdge = { source: string; target: string };
export type LineageSnapshot = { status: 'complete' | 'partial' | 'unavailable'; nodes: LineageNode[]; edges: LineageEdge[]; unresolvedCount: number; warning?: string | null };
export type ModelSnapshot = { id: string; name: string; capturedAt: string; searchPath?: string; lineagePath?: string; changesPath?: string; tables: ModelTable[]; links: ModelLink[] };
export type TableDetail = { id: string; name: string; rowCount: number | null; processedAt: string | null; sourceObject?: string | null; sourceKind?: string | null; calculatedExpressionPath?: string | null; columns: Column[]; measures: Measure[]; partitions: Partition[] };
export type SearchEntry = { type: 'table' | 'measure' | 'column'; name: string; normalizedName: string; tableId: string; tableName: string; hidden: boolean };
/** One difference between two extractions. Relationships use `table` for the "from" table and `name` for the "to" table. */
export type ModelChange = { at: string; kind: 'table' | 'column' | 'measure' | 'relationship'; change: 'added' | 'removed' | 'changed' | 'renamed'; table: string; name: string; detail?: string; before?: string; after?: string };
/** The rolling change log, newest first, covering the last 30 days since `trackedSince`. */
export type ModelChanges = { trackedSince: string; entries: ModelChange[] };
