// The source rows window: talking to the site's /api/source-rows routes (which hand on to the local rows
// helper) and the small pure helpers the window needs. Rows are only ever held in memory for the screen.

export type RowsPartition = { name: string; rows: number | null; processedAt: string | null; index: number };
export type RowsSource = { name: string; kind: string; partitions: RowsPartition[] };
export type RowsColumn = { name: string; type: string; modelName: string | null };
export type RowsResult = {
  source: string;
  kind: string;
  database: string;
  chain: string[];
  sources: RowsSource[];
  sql: string;
  /** The query to run in SSMS: its database, then the 200-row SELECT (or the partition's own query). */
  copySql?: string;
  columns: RowsColumn[];
  rows: Array<Array<string | null>>;
  more: boolean;
  elapsedMs: number;
};
export type RowsProblem = {
  status: number;
  code: string;
  message: string;
  chain?: string[];
  source?: string | null;
  sources?: RowsSource[];
  canWaitLonger?: boolean;
  copySql?: string;
};
export type RowsRequest = { model: string; table: string; source?: string | null; wait?: 'long'; run?: string };
export type RowsOutcome = { ok: true; result: RowsResult } | { ok: false; problem: RowsProblem };

export const ROW_LIMIT = 200;

export const rowsQuery = ({ model, table, source, wait, run }: RowsRequest) => {
  const params = new URLSearchParams({ model, table });
  if (source) params.set('source', source);
  if (wait) params.set('wait', wait);
  if (run) params.set('run', run);
  return params.toString();
};

/** A run being handed to a new tab: its id, when it started, and whether the user already chose to keep waiting. */
export type RowsResume = { run: string; started: number; patient: boolean };

/** The pop-out page for a table's rows. It carries what to query (and, when handing over, which run to join),
 *  never the rows themselves. */
export const rowsPageHref = (model: string, table: string, source?: string | null, resume?: RowsResume | null) => {
  const params = new URLSearchParams({ model, table });
  if (source) params.set('source', source);
  if (resume) {
    params.set('run', resume.run);
    params.set('started', String(resume.started));
    if (resume.patient) params.set('patient', '1');
  }
  return `/source-rows?${params}`;
};

/** The run a pop-out link hands over, if it is well formed and recent (a run is kept for minutes, not hours). */
export function readResume(params: URLSearchParams, now = Date.now()): RowsResume | null {
  const run = params.get('run') ?? '';
  const started = Number(params.get('started'));
  if (!/^[A-Za-z0-9-]{8,64}$/.test(run) || !Number.isFinite(started) || started > now + 5000 || now - started > 10 * 60_000) return null;
  return { run, started, patient: params.get('patient') === '1' };
}

export const newRunId = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;

export async function fetchSourceRows(request: RowsRequest, signal?: AbortSignal): Promise<RowsOutcome> {
  let response: Response;
  try {
    response = await fetch(`/api/source-rows?${rowsQuery(request)}`, { cache: 'no-store', signal });
  } catch (error) {
    if (signal?.aborted) throw error;
    return { ok: false, problem: { status: 0, code: 'offline', message: 'The site could not be reached.' } };
  }
  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    // An empty or non-JSON answer is reported by status below.
  }
  if (response.ok && body && typeof body === 'object' && Array.isArray((body as RowsResult).rows))
    return { ok: true, result: body as RowsResult };
  const problem = (body && typeof body === 'object' ? body : {}) as Partial<RowsProblem>;
  return {
    ok: false,
    problem: {
      ...problem,
      status: response.status,
      code: typeof problem.code === 'string' ? problem.code : 'failed',
      message: typeof problem.message === 'string' ? problem.message : 'The rows could not be loaded.',
    },
  };
}

/** Stops a running query on the server. Sent as a beacon so it still goes out while the page is closing. */
export function cancelSourceRows(run: string) {
  const url = `/api/source-rows/cancel?${new URLSearchParams({ run })}`;
  try {
    if (navigator.sendBeacon?.(url)) return;
  } catch {
    // Fall through to fetch.
  }
  void fetch(url, { method: 'POST', keepalive: true }).catch(() => undefined);
}

let availability: Promise<boolean> | undefined;
/** Whether this site can show source rows at all (the helper is set up). Asked once per page load. */
export const sourceRowsAvailable = () =>
  (availability ??= fetch('/api/source-rows/health', { cache: 'no-store' })
    .then(async (response) => response.ok && ((await response.json()) as { available?: boolean })?.available === true)
    .catch(() => false));

const NUMERIC = /^(?:tinyint|smallint|int|bigint|decimal|numeric|float|real|money|smallmoney|bit)$/i;
export const isNumericType = (type: string) => NUMERIC.test(type);

export type RowSort = { column: number; direction: 'asc' | 'desc' } | null;

/** Header clicks cycle ascending, descending, then back to the order the rows came in. */
export const nextSort = (current: RowSort, column: number): RowSort =>
  current?.column !== column
    ? { column, direction: 'asc' }
    : current.direction === 'asc'
      ? { column, direction: 'desc' }
      : null;

/** The loaded rows sorted on the client, keeping each row's original number. NULLs always go last. */
export function sortRows<Row extends Array<string | null>>(rows: Row[], sort: RowSort, numeric: boolean): Array<{ row: Row; number: number }> {
  const numbered = rows.map((row, index) => ({ row, number: index + 1 }));
  if (!sort) return numbered;
  const factor = sort.direction === 'asc' ? 1 : -1;
  const text = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
  return numbered.sort((a, b) => {
    const left = a.row[sort.column];
    const right = b.row[sort.column];
    if (left === null || right === null) return left === right ? a.number - b.number : left === null ? 1 : -1;
    const compared = numeric ? Number(left) - Number(right) : text.compare(left, right);
    return compared === 0 || Number.isNaN(compared) ? a.number - b.number : compared * factor;
  });
}

export type PartitionRun = { first: string; last: string; count: number; rows: number | null };

/** A source's partitions as runs that sit next to each other in the table, e.g. "Year 2005 – Aug 2025". */
export function partitionRuns(partitions: RowsPartition[]): PartitionRun[] {
  const ordered = [...partitions].sort((a, b) => a.index - b.index);
  const runs: Array<PartitionRun & { lastIndex: number }> = [];
  for (const partition of ordered) {
    const run = runs.at(-1);
    if (run && partition.index === run.lastIndex + 1) {
      run.last = partition.name;
      run.lastIndex = partition.index;
      run.count++;
      run.rows = run.rows === null || partition.rows === null ? null : run.rows + partition.rows;
    } else runs.push({ first: partition.name, last: partition.name, count: 1, rows: partition.rows, lastIndex: partition.index });
  }
  return runs.map(({ first, last, count, rows }) => ({ first, last, count, rows }));
}

/** Which columns the grid shows, by their place in the result: by default only those the model loads; all of them
 *  when asked, or when none map (an older snapshot without source columns, so nothing could be told apart). */
export function shownColumns(columns: RowsColumn[], all: boolean): number[] {
  const every = columns.map((_, index) => index);
  if (all) return every;
  const mapped = every.filter((index) => columns[index].modelName);
  return mapped.length ? mapped : every;
}

/** A partition's name without the table's name in front ("FactServiceLeakage Year 2024" → "Year 2024"), spaces and
 *  case aside, since the picker already names the table. Names that would be left empty stay whole. */
export function partitionLabel(name: string, tableName: string): string {
  const table = tableName.replace(/\s+/g, '').toLowerCase();
  if (!table) return name;
  let matched = 0;
  let at = 0;
  while (at < name.length && matched < table.length) {
    const char = name[at].toLowerCase();
    if (/\s/.test(char)) at++;
    else if (char === table[matched]) {
      matched++;
      at++;
    } else return name;
  }
  if (matched < table.length || (at < name.length && /[\p{L}\p{N}]/u.test(name[at]) && !/\s/.test(name[at]))) return name;
  const rest = name.slice(at).replace(/^[\s\-_:·–]+/, '');
  return rest || name;
}

export const partitionCount =(sources: RowsSource[]) => sources.reduce((sum, source) => sum + source.partitions.length, 0);

const OBJECT_NAME = /\b[A-Za-z_][\w$#@]*(?:\.[A-Za-z_][\w$#@]*)+/g;

/** A message split into plain text and table/view names (schema.object, or db.schema.object), so names can stand out. */
export function messageParts(message: string): Array<{ text: string; name: boolean }> {
  const parts: Array<{ text: string; name: boolean }> = [];
  let last = 0;
  for (const match of message.matchAll(OBJECT_NAME)) {
    if (match.index > last) parts.push({ text: message.slice(last, match.index), name: false });
    parts.push({ text: match[0], name: true });
    last = match.index + match[0].length;
  }
  if (last < message.length) parts.push({ text: message.slice(last), name: false });
  return parts;
}

/** A running query's time: "42 s", then "1:05" once past a minute. */
export const formatElapsed = (seconds: number) =>
  seconds < 60 ? `${seconds} s` : `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

export const formatSeconds = (ms: number) => (ms < 1000 ? `${Math.max(ms, 1)} ms` : `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)} s`);
