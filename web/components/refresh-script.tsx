'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, Search } from 'lucide-react';
import { CopyFeedback } from '@/components/ui-motion';
import { formatDate } from '@/lib/date-format';
import type { Partition } from '@/lib/model-types';
import { REFRESH_TYPES, newestPartitions, refreshScript, type RefreshType } from '@/lib/refresh-script';
import './refresh-script.css';

/** Partition lists longer than this get a search box. */
const SEARCH_FROM = 9;

type Props = {
  database: string;
  table: string;
  partitions: Partition[];
  copied: boolean;
  onCopy: (script: string) => void;
};

/** Copies a table's refresh script: one click for a full refresh, the arrow for other types or partitions. */
export function RefreshScript({ database, table, partitions, copied, onCopy }: Props) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const arrow = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false);
    };
    // Captured so that Escape closes only the menu, not the table panel or the rows window behind it.
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      arrow.current?.focus();
    };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [open]);

  return (
    <div className="refresh-script" ref={root}>
      <div className="refresh-split">
        <button
          type="button"
          title="Copy a full refresh of this table, to run in SSMS"
          onClick={() => {
            setOpen(false);
            onCopy(refreshScript(database, table));
          }}
        >
          <CopyFeedback copied={copied} size={11} />
          Refresh script
        </button>
        <button
          ref={arrow}
          type="button"
          aria-label="Refresh script options"
          aria-expanded={open}
          aria-controls="refresh-menu"
          onClick={() => setOpen(!open)}
        >
          <ChevronDown size={12} />
        </button>
      </div>
      {open && (
        <RefreshMenu
          partitions={partitions}
          onCopy={(type, names) => {
            setOpen(false);
            arrow.current?.focus({ preventScroll: true });
            onCopy(refreshScript(database, table, type, names));
          }}
        />
      )}
    </div>
  );
}

/** Mounted only while open, so every opening starts again at Full and the whole table. */
function RefreshMenu({ partitions, onCopy }: { partitions: Partition[]; onCopy: (type: RefreshType, names: string[]) => void }) {
  const [type, setType] = useState<RefreshType>('full');
  const [choosing, setChoosing] = useState(false);
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [filter, setFilter] = useState('');
  const menu = useRef<HTMLDivElement>(null);
  const sorted = useMemo(() => newestPartitions(partitions), [partitions]);
  const shown = sorted.filter((partition) => partition.name.toLowerCase().includes(filter.trim().toLowerCase()));
  const note = REFRESH_TYPES.find((item) => item.type === type)?.note;

  useEffect(() => {
    menu.current?.scrollIntoView({ block: 'nearest' });
  }, [choosing]);

  const toggle = (name: string) => {
    const next = new Set(chosen);
    if (!next.delete(name)) next.add(name);
    setChosen(next);
  };

  return (
    <div className="refresh-menu" id="refresh-menu" ref={menu}>
      <fieldset>
        <legend>Refresh type</legend>
        {REFRESH_TYPES.map((item) => (
          <label key={item.type}>
            <input type="radio" name="refresh-type" checked={type === item.type} onChange={() => setType(item.type)} />
            {item.label}
          </label>
        ))}
      </fieldset>
      <p className="refresh-note" aria-live="polite">{note}</p>
      {partitions.length > 1 && (
        <div className="refresh-partitions">
          <button
            type="button"
            className="refresh-expand"
            aria-expanded={choosing}
            onClick={() => {
              // Folding the list goes back to the whole table, so no hidden tick can change the script.
              setChoosing(!choosing);
              setChosen(new Set());
              setFilter('');
            }}
          >
            <ChevronRight size={12} />
            Refresh specific partitions
          </button>
          {choosing && (
            <>
              {partitions.length >= SEARCH_FROM && (
                <div className="refresh-search">
                  <Search size={12} />
                  <input
                    value={filter}
                    onChange={(event) => setFilter(event.target.value)}
                    placeholder={`Search ${partitions.length} partitions`}
                    aria-label="Search partitions"
                  />
                </div>
              )}
              <div className="refresh-list">
                {shown.map((partition) => (
                  <label key={partition.name} title={partition.name}>
                    <input type="checkbox" checked={chosen.has(partition.name)} onChange={() => toggle(partition.name)} />
                    <b>{partition.name}</b>
                    <small>{partition.processedAt ? formatDate(partition.processedAt).split(',')[0] : 'Never'}</small>
                  </label>
                ))}
                {!shown.length && <p className="refresh-note">No partitions match.</p>}
              </div>
            </>
          )}
        </div>
      )}
      <button
        type="button"
        className="refresh-copy"
        disabled={choosing && !chosen.size}
        onClick={() => onCopy(type, sorted.filter((partition) => chosen.has(partition.name)).map((partition) => partition.name))}
      >
        {!choosing
          ? 'Copy script'
          : !chosen.size
            ? 'Tick the partitions to refresh'
            : `Copy script for ${chosen.size} ${chosen.size === 1 ? 'partition' : 'partitions'}`}
      </button>
    </div>
  );
}
