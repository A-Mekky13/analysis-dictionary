'use client';

import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { ChevronDown } from 'lucide-react';
import type { ModelOption } from '@/lib/model-loader';

type Props = {
  options: ModelOption[];
  activeId: string;
  activeName: string;
  activeTableCount: number;
  onSelect: (id: string) => void;
  className?: string;
};

/** Model switcher shared by the Tables and Lineage views; each instance owns its menu state. */
export function ModelPicker({ options, activeId, activeName, activeTableCount, onSelect, className = '' }: Props) {
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const root = useRef<HTMLDivElement | null>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const menuId = useId();

  useEffect(() => {
    if (!open) return;
    const closeWhenOutside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', closeWhenOutside);
    return () => document.removeEventListener('pointerdown', closeWhenOutside);
  }, [open]);

  const openMenu = () => {
    setActiveIndex(Math.max(0, options.findIndex((option) => option.id === activeId)));
    setOpen(true);
  };
  const choose = (id: string) => {
    setOpen(false);
    if (id !== activeId) onSelect(id);
    trigger.current?.focus();
  };
  const keyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (!options.length) return;
    if (event.key === 'Escape') {
      // Mark it handled so page-level Escape shortcuts don't also act on it.
      if (open) event.preventDefault();
      setOpen(false);
      return;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!open) {
        openMenu();
        return;
      }
      const direction = event.key === 'ArrowDown' ? 1 : -1;
      setActiveIndex((current) => Math.max(0, Math.min(options.length - 1, current + direction)));
      return;
    }
    if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      setActiveIndex(event.key === 'Home' ? 0 : options.length - 1);
      return;
    }
    if ((event.key === 'Enter' || event.key === ' ') && open) {
      event.preventDefault();
      const option = options[activeIndex];
      if (option) choose(option.id);
    }
  };

  return (
    <div className={`model-picker ${open ? 'open' : ''} ${className}`} ref={root}>
      <button
        ref={trigger}
        className="model-picker-trigger"
        type="button"
        aria-expanded={open}
        aria-controls={menuId}
        aria-haspopup="menu"
        onClick={() => (open ? setOpen(false) : openMenu())}
        onKeyDown={keyDown}
      >
        <span className="model-picker-label">MODEL</span>
        <span className="model-picker-value">{activeName}</span>
        <span className="model-picker-count">{activeTableCount} tables</span>
        <ChevronDown size={14} />
      </button>
      {open && (
        <div className="model-menu" id={menuId}>
          {options.map((option, index) => (
            <button
              type="button"
              aria-current={option.id === activeId ? 'true' : undefined}
              data-active={index === activeIndex}
              key={option.id}
              onMouseEnter={() => setActiveIndex(index)}
              onClick={() => choose(option.id)}
            >
              <strong>{option.name}</strong>
              <small>{option.tableCount} tables</small>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
