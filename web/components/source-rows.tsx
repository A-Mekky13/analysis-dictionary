'use client';

import { ArrowDown, ArrowUp, Check, ChevronDown, Copy, ExternalLink, RotateCw, X } from 'lucide-react';
import { useEffect, useEffectEvent, useMemo, useRef, useState, type ReactNode } from 'react';
import { DaxCode } from '@/components/dax-code';
import { formatDax } from '@/lib/dax-format';
import { CodeLoading } from '@/components/ui-motion';
import { copyToClipboard } from '@/lib/clipboard';
import { loadCalculatedExpression } from '@/lib/model-loader';
import {
  cancelSourceRows,
  fetchSourceRows,
  formatElapsed,
  formatSeconds,
  isNumericType,
  messageParts,
  newRunId,
  nextSort,
  partitionCount,
  partitionLabel,
  partitionRuns,
  ROW_LIMIT,
  rowsPageHref,
  shownColumns,
  sortRows,
  type RowsColumn,
  type RowsProblem,
  type RowsResult,
  type RowsResume,
  type RowsSource,
  type RowSort,
} from '@/lib/source-rows';
import './source-rows.css';

type Phase =
  | { kind: 'loading'; seconds: number }
  | { kind: 'done'; result: RowsResult }
  | { kind: 'problem'; problem: RowsProblem }
  | { kind: 'stopped' };

export type SourceRowsTarget = {
  model: string;
  modelName: string;
  table: string;
  tableName: string;
  /** The source the side panel shows, used for the title until the helper answers. */
  sourceHint?: string | null;
  expressionPath?: string | null;
};

/** After a minute the window points out that the query is slow and offers to stop it. Left alone, the query
 *  carries on to the helper's 5-minute cap. */
const ASK_AFTER = 60;
const LONG_CELL = 48;
const RUN_LIMIT = 3;
/** Sources with this many partitions or fewer list them all; bigger ones show ranges first. */
const LIST_ALL = 4;

/** A table's first rows from its DWH source: the floating window over the graph, or the pop-out page. */
export function SourceRows({
  target,
  variant,
  otherModel = false,
  initialSource = null,
  resume = null,
  onSelectTable,
  selectLabel,
  onSourceChange,
  onClose,
}: {
  target: SourceRowsTarget;
  variant: 'window' | 'page';
  /** The site has since moved to another model: the title then names this one. */
  otherModel?: boolean;
  initialSource?: string | null;
  /** A run handed over from the window: joined instead of starting the query again. */
  resume?: RowsResume | null;
  onSelectTable?: () => void;
  /** What clicking the table name does, for its tooltip. */
  selectLabel?: string;
  onSourceChange?: (source: string | null) => void;
  onClose?: () => void;
}) {
  const { model, table } = target;
  const [source, setSource] = useState<string | null>(initialSource);
  const [attempt, setAttempt] = useState(0);
  const [confirmedKey, setConfirmedKey] = useState(() =>
    resume?.patient ? JSON.stringify([model, table, initialSource, 0]) : '',
  );
  const confirmed = useRef(!!resume?.patient);
  // The run on screen (running or finished), so "open in a new tab" can hand it over.
  const onScreen = useRef<{ run: string; started: number } | null>(null);
  const handingOver = useRef(false);
  // What has come back for each request; until the current one answers, the window shows it running.
  const [settled, setSettled] = useState<{ key: string; phase: Exclude<Phase, { kind: 'loading' }> } | null>(null);
  const [elapsed, setElapsed] = useState({ key: '', seconds: 0 });
  const [sources, setSources] = useState<RowsSource[]>([]);
  const [shownSource, setShownSource] = useState<string | null>(initialSource ?? target.sourceHint ?? null);
  const [chain, setChain] = useState<string[]>([]);
  const [pickerOpen, setPickerOpen] = useState(false);
  // Model columns only by default; the choice holds while the window is open, across sources.
  const [allColumns, setAllColumns] = useState(false);
  const running = useRef<{ controller: AbortController; run: string } | null>(null);
  const rootRef = useRef<HTMLElement>(null);

  // Every change of what to query starts a new run; leaving one (closing, replacing, choosing another
  // source) stops it here and on DWH.
  const keyFor = (run: number) => JSON.stringify([model, table, source, run]);
  const requestKey = keyFor(attempt);
  const phase: Phase =
    settled?.key === requestKey ? settled.phase : { kind: 'loading', seconds: elapsed.key === requestKey ? elapsed.seconds : 0 };
  const waiting = confirmedKey === requestKey;
  useEffect(() => {
    const controller = new AbortController();
    // The first run of a handed-over window joins the original instead of starting again.
    const joined = attempt === 0 && source === initialSource && resume ? resume : null;
    const run = joined?.run ?? newRunId();
    const current = { controller, run };
    running.current = current;
    const startedAt = joined?.started ?? Date.now();
    onScreen.current = { run, started: startedAt };
    const tick = () => setElapsed({ key: requestKey, seconds: Math.floor((Date.now() - startedAt) / 1000) });
    const ticker = setInterval(tick, 500);
    // A handed-over run is already some way in: show its time straight away, not from zero.
    const firstTick = setTimeout(tick, 0);
    // Always asked with the long cap; the minute's question is the window's own.
    fetchSourceRows({ model, table, source, wait: 'long', run }, controller.signal)
      .then((outcome) => {
        clearInterval(ticker);
        if (controller.signal.aborted) return;
        running.current = null;
        if (outcome.ok) {
          setSources(outcome.result.sources);
          setShownSource(outcome.result.source);
          setChain(outcome.result.chain);
          setSettled({ key: requestKey, phase: { kind: 'done', result: outcome.result } });
        } else {
          const { problem } = outcome;
          if (problem.sources) setSources(problem.sources);
          if (problem.source) setShownSource(problem.source);
          if (problem.chain) setChain(problem.chain);
          setSettled({ key: requestKey, phase: { kind: 'problem', problem } });
        }
      })
      .catch(() => clearInterval(ticker));
    return () => {
      clearInterval(ticker);
      clearTimeout(firstTick);
      if (running.current !== current) return;
      running.current = null;
      controller.abort();
      // Handed to a new tab: leave the run going on the server for that tab to pick up.
      if (!handingOver.current) cancelSourceRows(run);
    };
  }, [model, table, source, attempt, requestKey, initialSource, resume]);

  const stop = () => {
    const current = running.current;
    if (!current) return;
    running.current = null;
    current.controller.abort();
    cancelSourceRows(current.run);
    setSettled({ key: requestKey, phase: { kind: 'stopped' } });
  };
  const keepWaiting = () => {
    confirmed.current = true;
    setConfirmedKey(requestKey);
  };
  const again = () => {
    confirmed.current = false;
    setConfirmedKey('');
    setAttempt((value) => value + 1);
  };
  const choose = (name: string) => {
    setPickerOpen(false);
    if (name === shownSource && phase.kind === 'done') return;
    confirmed.current = false;
    setSource(name);
    setShownSource(name);
    onSourceChange?.(name);
  };

  useEffect(() => {
    if (variant === 'window') rootRef.current?.focus({ preventScroll: true });
  }, [variant, table, model]);

  // Esc closes the window only while focus is inside it (then the page's own Esc does nothing).
  const escape = useEffectEvent(() => (pickerOpen ? setPickerOpen(false) : onClose?.()));
  useEffect(() => {
    const root = rootRef.current;
    if (!root || variant !== 'window') return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      escape();
    };
    root.addEventListener('keydown', onKey);
    return () => root.removeEventListener('keydown', onKey);
  }, [variant]);

  const copySql = phase.kind === 'done' ? phase.result.copySql : phase.kind === 'problem' ? phase.problem.copySql : undefined;
  const partitions = partitionCount(sources);
  const database = phase.kind === 'done' ? phase.result.database : null;
  const derived = phase.kind === 'problem' && phase.problem.code === 'derived';
  const copies = chain.length > 1 ? chain.at(-1) : null;

  const title = derived ? target.tableName : (shownSource ?? 'Source rows');
  const tableButton = onSelectTable ? (
    <button type="button" className="rows-table-link" onClick={onSelectTable} title={selectLabel ?? `Open ${target.tableName}`}>
      {target.tableName}
    </button>
  ) : (
    <strong>{target.tableName}</strong>
  );

  return (
    <section
      ref={rootRef}
      className={`source-rows source-rows-${variant}`}
      aria-label={`Source rows of ${target.tableName}`}
      tabIndex={-1}
    >
      <header className="rows-head">
        <div className="rows-title">
          <h2 title={title}>{title}</h2>
          <p>
            {derived ? (
              <>Calculated in the model{otherModel ? ` · ${target.modelName}` : ''}</>
            ) : (
              <>
                Source of {tableButton}
                {copies && <> (a copy of {copies})</>}
                {otherModel && <> · {target.modelName}</>}
              </>
            )}
          </p>
        </div>
        <div className="rows-tools">
          {copySql && <CopySql sql={copySql} />}
          {sources.length > 1 && (
            <button
              type="button"
              className="rows-sources-toggle"
              aria-expanded={pickerOpen}
              onClick={() => setPickerOpen((open) => !open)}
            >
              {sources.length} sources
              <ChevronDown size={13} />
            </button>
          )}
          {variant === 'window' && (
            <>
              <a
                className="rows-icon"
                href={rowsPageHref(model, table, source)}
                target="_blank"
                rel="noopener"
                title="Open in a new tab"
                aria-label="Open in a new tab"
                onClick={(event) => {
                  // Hand the run over: the new tab shows the answer if it is in, or keeps waiting for it.
                  const run = onScreen.current;
                  // An answer already in needs no "keep waiting?" question: its start time can be minutes old.
                  if (run && phase.kind !== 'stopped')
                    event.currentTarget.href = rowsPageHref(model, table, source, {
                      run: run.run,
                      // If the kept answer has expired the new tab queries afresh, so time it from now.
                      started: phase.kind === 'loading' ? run.started : Date.now(),
                      patient: confirmed.current || phase.kind !== 'loading',
                    });
                  handingOver.current = true;
                  onClose?.();
                }}
              >
                <ExternalLink size={15} />
              </a>
              <button type="button" className="rows-icon" title="Close" aria-label="Close source rows" onClick={onClose}>
                <X size={16} />
              </button>
            </>
          )}
        </div>
        {pickerOpen && sources.length > 1 && (
          <SourcePicker
            tableName={target.tableName}
            database={database}
            sources={sources}
            partitions={partitions}
            chosen={shownSource}
            onChoose={choose}
          />
        )}
      </header>
      <div className="rows-body">
        {phase.kind === 'loading' && (
          <Notice>
            <span className="rows-running">
              <i className="rows-spinner" aria-hidden="true" />
              Querying {shownSource ?? 'the source'}
              <em>{formatElapsed(phase.seconds)}{phase.seconds >= ASK_AFTER ? ' of up to 5 min' : ''}</em>
            </span>
            {phase.seconds >= ASK_AFTER && !waiting ? (
              <div className="rows-ask" role="alert">
                <p>
                  Still running after a minute; <Named text={shownSource ?? 'the source'} /> may be a heavy view. It keeps going for up to
                  5 minutes unless you stop it.
                </p>
                <div>
                  <button type="button" className="primary" onClick={keepWaiting}>
                    Keep waiting
                  </button>
                  <button type="button" onClick={stop}>
                    Stop
                  </button>
                </div>
              </div>
            ) : (
              <button type="button" onClick={stop}>
                Cancel
              </button>
            )}
          </Notice>
        )}
        {phase.kind === 'stopped' && (
          <Notice message="Stopped. Nothing is left running on the server.">
            <button type="button" onClick={again}>
              <RotateCw size={13} /> Run again
            </button>
          </Notice>
        )}
        {phase.kind === 'problem' && (
          derived ? (
            <Derived message={phase.problem.message} expressionPath={target.expressionPath} />
          ) : (
            <Notice message={phase.problem.message} tone="problem">
              {!['no-source', 'missing', 'outside', 'not-configured', 'bad-name', 'bad-request', 'source-missing', 'source-broken'].includes(phase.problem.code) && (
                  <button type="button" onClick={() => again()}>
                    <RotateCw size={13} /> Try again
                  </button>
                )}
            </Notice>
          )
        )}
        {phase.kind === 'done' &&
          (phase.result.rows.length ? (
            <RowsGrid result={phase.result} visible={shownColumns(phase.result.columns, allColumns)} key={`${phase.result.source}:${attempt}`} />
          ) : (
            <Notice message={`${phase.result.source} has no rows.`} />
          ))}
      </div>
      {phase.kind === 'done' && (
        <footer className="rows-foot">
          <span>
            {phase.result.more
              ? `First ${ROW_LIMIT} rows as stored, not the latest`
              : `All ${phase.result.rows.length} ${phase.result.rows.length === 1 ? 'row' : 'rows'}`}
            <ColumnsChoice columns={phase.result.columns} all={allColumns} onChange={setAllColumns} />
          </span>
          <span>
            {phase.result.database} · {formatSeconds(phase.result.elapsedMs)}
          </span>
        </footer>
      )}
    </section>
  );
}

/** Copies the source's query, ready to run and adjust in SSMS. */
function CopySql({ sql }: { sql: string }) {
  const [copied, setCopied] = useState<boolean | null>(null);
  useEffect(() => {
    if (copied === null) return;
    const timer = setTimeout(() => setCopied(null), 1600);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <button
      type="button"
      className="rows-copy-sql"
      title="Copy the query to run in SSMS"
      onClick={() => void copyToClipboard(sql).then(setCopied)}
    >
      {copied ? <Check size={13} /> : <Copy size={13} />}
      {copied === null ? 'Copy SQL' : copied ? 'Copied' : 'Could not copy'}
    </button>
  );
}

function Notice({ message, tone, children }: { message?: string; tone?: 'problem'; children?: ReactNode }) {
  return (
    <div className={`rows-notice ${tone ?? ''}`} role={tone === 'problem' ? 'alert' : 'status'}>
      {message && (
        <p>
          <Named text={message} />
        </p>
      )}
      {children}
    </div>
  );
}

/** Text with its table and view names set apart, lightly. */
function Named({ text }: { text: string }) {
  return messageParts(text).map((part, index) =>
    part.name ? (
      <code key={index} className="rows-name">
        {part.text}
      </code>
    ) : (
      part.text
    ),
  );
}

function Derived({ message, expressionPath }: { message: string; expressionPath?: string | null }) {
  const [expression, setExpression] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!expressionPath) return;
    const controller = new AbortController();
    loadCalculatedExpression(expressionPath, controller.signal)
      .then(setExpression)
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [expressionPath]);
  return (
    <div className="rows-derived">
      <p>{message} Its rows are built by this DAX expression:</p>
      {expressionPath && !failed ? (
        <pre className="dax-viewer">{expression === null ? <CodeLoading /> : <DaxCode code={formatDax(expression)} />}</pre>
      ) : (
        <p className="rows-muted">The expression is not available in this snapshot.</p>
      )}
    </div>
  );
}

function SourcePicker({
  tableName,
  database,
  sources,
  partitions,
  chosen,
  onChoose,
}: {
  tableName: string;
  database: string | null;
  sources: RowsSource[];
  partitions: number;
  chosen: string | null;
  onChoose: (name: string) => void;
}) {
  const [expanded, setExpanded] = useState<string | null>(null);
  return (
    <div className="rows-picker">
      <div className="rows-picker-band">
        <div>
          <small>Query from{database ? ` · ${database}` : ''}</small>
          <strong>{tableName}</strong>
        </div>
        <span>
          {sources.length} sources · {partitions} partitions
        </span>
      </div>
      <fieldset>
        <legend className="sr-only">Source to query</legend>
        {sources.map((option, index) => {
          const runs = partitionRuns(option.partitions);
          const all = expanded === option.name || option.partitions.length <= LIST_ALL;
          return (
            <label key={option.name} className={option.name === chosen ? 'chosen' : ''}>
              <input type="radio" name="rows-source" checked={option.name === chosen} onChange={() => onChoose(option.name)} />
              <span className="rows-option">
                <span className="rows-option-head">
                  <code>{option.name}</code>
                  {index === 0 && <small>Latest processed</small>}
                </span>
                <span className="rows-runs">
                  {all
                    ? [...option.partitions]
                        .sort((a, b) => a.index - b.index)
                        .map((part) => (
                          <span key={part.index}>
                            <b title={part.name}>{partitionLabel(part.name, tableName)}</b>
                            <em>{part.rows === null ? '' : `${part.rows.toLocaleString()} rows`}</em>
                          </span>
                        ))
                    : runs.slice(0, RUN_LIMIT).map((run) => (
                        <span key={`${run.first}:${run.count}`}>
                          <b title={run.count === 1 ? run.first : `${run.first} – ${run.last}`}>
                            {partitionLabel(run.first, tableName)}
                            {run.count > 1 && ` – ${partitionLabel(run.last, tableName)}`}
                          </b>
                          <em>
                            {run.count > 1 ? `${run.count} partitions` : ''}
                            {run.count > 1 && run.rows !== null ? ' · ' : ''}
                            {run.rows === null ? '' : `${run.rows.toLocaleString()} rows`}
                          </em>
                        </span>
                      ))}
                </span>
                {option.partitions.length > LIST_ALL && (
                  <button
                    type="button"
                    className="rows-show-all"
                    onClick={(event) => {
                      event.preventDefault();
                      setExpanded(all ? null : option.name);
                    }}
                  >
                    {all ? 'Show ranges' : `Show all ${option.partitions.length}`}
                  </button>
                )}
              </span>
            </label>
          );
        })}
      </fieldset>
    </div>
  );
}

/** "Model columns 89 | All 97" when the source has columns the model does not load; otherwise just the count. */
function ColumnsChoice({ columns, all, onChange }: { columns: RowsColumn[]; all: boolean; onChange: (all: boolean) => void }) {
  const mapped = columns.filter((column) => column.modelName).length;
  if (!mapped || mapped === columns.length) return <> · {columns.length} columns</>;
  return (
    <fieldset className="rows-columns-choice">
      <legend className="sr-only">Columns to show</legend>
      <button type="button" aria-pressed={!all} onClick={() => onChange(false)} title="Only the columns the model loads">
        Model columns <b>{mapped}</b>
      </button>
      <button type="button" aria-pressed={all} onClick={() => onChange(true)} title="Every column the source has">
        All <b>{columns.length}</b>
      </button>
    </fieldset>
  );
}

function RowsGrid({ result, visible }: { result: RowsResult; visible: number[] }) {
  const [sort, setSort] = useState<RowSort>(null);
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  // Right-clicking a header copies its source column name; `key` restarts the message on repeat copies.
  const [copied, setCopied] = useState<{ column: number; ok: boolean; key: number } | null>(null);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(null), 1400);
    return () => clearTimeout(timer);
  }, [copied]);
  const copyName = (index: number) =>
    void copyToClipboard(result.columns[index].name).then((ok) => setCopied({ column: index, ok, key: Date.now() }));
  const numeric = useMemo(() => result.columns.map((column) => isNumericType(column.type)), [result.columns]);
  const rows = useMemo(() => sortRows(result.rows, sort, sort ? numeric[sort.column] : false), [result.rows, sort, numeric]);
  const toggle = (key: string) =>
    setOpen((current) => {
      const next = new Set(current);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  return (
    <div className="rows-scroll">
      <table className="rows-grid">
        <thead>
          <tr>
            <th className="rows-number" scope="col">
              <span className="sr-only">Row</span>
            </th>
            {visible.map((index) => [result.columns[index], index] as const).map(([column, index]) => (
              <th
                key={`${column.name}:${index}`}
                scope="col"
                className={`${numeric[index] ? 'numeric' : ''}${copied?.ok && copied.column === index ? ' copied' : ''}`}
                aria-sort={sort?.column === index ? (sort.direction === 'asc' ? 'ascending' : 'descending') : undefined}
              >
                <button
                  type="button"
                  title={`${column.name} · ${column.type}\nRight-click to copy the name`}
                  onClick={() => setSort((current) => nextSort(current, index))}
                  onContextMenu={(event) => {
                    event.preventDefault();
                    copyName(index);
                  }}
                >
                  <span className="rows-col-name">
                    {column.name}
                    {sort?.column === index && (sort.direction === 'asc' ? <ArrowUp size={11} /> : <ArrowDown size={11} />)}
                  </span>
                  {column.modelName && <span className="rows-col-model">({column.modelName})</span>}
                </button>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map(({ row, number }) => (
            <tr key={number}>
              <th className="rows-number" scope="row">
                {number}
              </th>
              {visible.map((index) => {
                const value = row[index];
                const key = `${number}:${index}`;
                if (value === null)
                  return (
                    <td key={index} className="null">
                      NULL
                    </td>
                  );
                if (value === '')
                  return <td key={index} className="empty" title="Empty text" aria-label="Empty text" />;
                const long = value.length > LONG_CELL || value.includes('\n');
                return (
                  // Text reads in its own direction (Arabic names right to left); numbers stay as they are.
                  <td key={index} dir={numeric[index] ? undefined : 'auto'} className={`${numeric[index] ? 'numeric' : ''} ${long && open.has(key) ? 'open' : ''}`}>
                    {long ? (
                      <button type="button" className="rows-cell" title={open.has(key) ? 'Show less' : 'Show the whole value'} onClick={() => toggle(key)}>
                        {value}
                      </button>
                    ) : (
                      value
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      {copied && (
        <output key={copied.key} className="toast">
          {copied.ok && <Check size={14} />}
          {copied.ok ? 'Copied column name' : 'Could not copy the column name'}
        </output>
      )}
    </div>
  );
}
