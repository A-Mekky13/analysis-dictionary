export type TableKind = 'fact' | 'dimension' | 'calculated' | 'calculationGroup' | 'helper' | 'other';
export type Column = { id?: string; name: string; dataType: string; hidden?: boolean };
export type Measure = { id: string; name: string; hidden?: boolean; daxPath?: string; expression?: string };
export type Partition = { name: string; rowCount: number | null; processedAt: string | null };
export type ModelTable = { id: string; name: string; kind: TableKind; hidden?: boolean; x?: number; y?: number; z?: number; detailPath?: string; rowCount?: number | null; processedAt?: string | null; sourceObject?: string | null; sourceKind?: string | null; columns?: Column[]; measures?: Measure[]; partitions?: Partition[] };
export type ModelLink = { source: string; target: string };
/** `kind` is 'column' for columns that measures read; measures have no kind. */
export type LineageNode = { id: string; name: string; tableId: string; tableName: string; hidden: boolean; kind?: 'column' };
export type LineageEdge = { source: string; target: string };
export type LineageSnapshot = { status: 'complete' | 'partial' | 'unavailable'; nodes: LineageNode[]; edges: LineageEdge[]; unresolvedCount: number; warning?: string | null };
export type ModelSnapshot = { id: string; name: string; capturedAt: string; searchPath?: string; lineagePath?: string; tables: ModelTable[]; links: ModelLink[] };
export type TableDetail = { id: string; name: string; rowCount: number | null; processedAt: string | null; sourceObject?: string | null; sourceKind?: string | null; calculatedExpressionPath?: string | null; columns: Column[]; measures: Measure[]; partitions: Partition[] };
export type SearchEntry = { type: 'table' | 'measure' | 'column'; name: string; normalizedName: string; tableId: string; tableName: string; hidden: boolean };
