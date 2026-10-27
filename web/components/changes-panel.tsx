'use client';

import { useState } from 'react';
import { ChevronDown, X } from 'lucide-react';
import { DaxCode } from '@/components/dax-code';
import type { ModelChange, ModelChanges } from '@/lib/model-types';
import { CHANGE_WINDOWS, daxDiff, describeChangeCount, groupChanges, windowStart, type ChangeWindow } from '@/lib/model-changes';

const shortDate = (value: string) =>
  new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'Africa/Cairo' }).format(new Date(value));

/** What a change touched, in the row's small line. */
const changeContext = (change: ModelChange) =>
  change.kind === 'relationship' ? 'Relationship' : change.kind === 'table' ? 'Table' : `${change.kind === 'column' ? 'Column · ' : ''}${change.table}`;

const changeTitle = (change: ModelChange) => (change.kind === 'relationship' ? `${change.table} → ${change.name}` : change.name);

function DaxChanges({ change }: { change: ModelChange }) {
  return (
    <div className="change-diff">
      {daxDiff(change.before, change.after).map((line, index) =>
        line.type === 'gap' ? (
          <span key={index} className="change-diff-gap">{line.count} unchanged line{line.count === 1 ? '' : 's'}</span>
        ) : (
          <span key={index} className={`change-diff-${line.type}`}>
            <i aria-hidden="true">{line.type === 'add' ? '+' : line.type === 'del' ? '−' : ' '}</i>
            <span className="sr-only">{line.type === 'add' ? 'Added: ' : line.type === 'del' ? 'Removed: ' : ''}</span>
            <DaxCode code={line.text || ' '} />
          </span>
        ),
      )}
    </div>
  );
}

export function ChangesPanel({
  modelName,
  changes,
  capturedAt,
  entries,
  window,
  onWindowChange,
  onOpen,
  onClose,
}: {
  modelName: string;
  changes: ModelChanges;
  capturedAt: string;
  /** The changes inside `window`, newest first. */
  entries: ModelChange[];
  window: ChangeWindow;
  onWindowChange: (window: ChangeWindow) => void;
  /** Show a change's table or field; not offered for things that were removed. */
  onOpen: (change: ModelChange) => void;
  onClose: () => void;
}) {
  const [openDiff, setOpenDiff] = useState('');
  const groups = groupChanges(entries);
  const justStarted = changes.entries.length === 0 && Date.parse(changes.trackedSince) === Date.parse(capturedAt);
  const start = window === 'last' ? null : windowStart(changes, capturedAt, window);
  const summary =
    window === 'last'
      ? 'Compared with the extraction before it'
      : `Since ${shortDate(start!.at)}${start!.trackingStarted ? ', when tracking began' : ''}`;
  return (
    <section className="changes-panel" aria-label={`Changes in ${modelName}`}>
      <header>
        <strong>Changes</strong>
        <span>{modelName}</span>
        <button type="button" aria-label="Close changes" title="Close" onClick={onClose}>
          <X size={14} />
        </button>
      </header>
      <fieldset className="changes-windows">
        <legend className="sr-only">Time window</legend>
        {CHANGE_WINDOWS.map((option) => (
          <button key={option.id} type="button" aria-pressed={window === option.id} onClick={() => { setOpenDiff(''); onWindowChange(option.id); }}>
            {option.label}
          </button>
        ))}
      </fieldset>
      <p className="changes-summary">
        {justStarted ? `Tracking started with this extraction (${shortDate(capturedAt)})` : `${summary} · ${describeChangeCount(entries.length)}`}
      </p>
      <div className="changes-list">
        {justStarted ? (
          <p className="changes-empty">Changes will appear here after the next extraction.</p>
        ) : groups.length === 0 ? (
          <p className="changes-empty">{window === 'last' ? 'Nothing changed in the last extraction.' : `Nothing changed in the last ${window} days.`}</p>
        ) : (
          groups.map((group) => (
            <section key={group.id}>
              <h3>{group.title} <span>{group.entries.length}</span></h3>
              {group.entries.map((change, index) => {
                const id = `${group.id}-${index}`;
                const hasDax = change.before !== undefined || change.after !== undefined;
                const removed = change.change === 'removed';
                const body = (
                  <>
                    <span className={`change-tag is-${change.change}`}>{change.change}</span>
                    <span className="change-name">
                      <strong>{changeTitle(change)}</strong>
                      <small>{[changeContext(change), change.detail].filter(Boolean).join(' · ')}</small>
                    </span>
                    <time dateTime={change.at}>{shortDate(change.at)}</time>
                  </>
                );
                return (
                  <div key={id} className="change-row">
                    <div className="change-line">
                      {removed ? (
                        <div className="change-main">{body}</div>
                      ) : (
                        <button type="button" className="change-main" title="Show in Tables" onClick={() => onOpen(change)}>
                          {body}
                        </button>
                      )}
                      {hasDax ? (
                        <button
                          type="button"
                          className="change-dax-toggle"
                          aria-expanded={openDiff === id}
                          aria-label={openDiff === id ? 'Hide DAX changes' : 'Show DAX changes'}
                          title={openDiff === id ? 'Hide DAX changes' : 'Show DAX changes'}
                          onClick={() => setOpenDiff(openDiff === id ? '' : id)}
                        >
                          <ChevronDown size={13} />
                        </button>
                      ) : (
                        <span className="change-dax-toggle" aria-hidden="true" />
                      )}
                    </div>
                    {hasDax && openDiff === id && <DaxChanges change={change} />}
                  </div>
                );
              })}
            </section>
          ))
        )}
      </div>
    </section>
  );
}
