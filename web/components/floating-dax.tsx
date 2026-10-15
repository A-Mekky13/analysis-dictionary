'use client';
import { useEffect, useRef, useState, type ReactNode } from 'react';
export function FloatingDax({
  children,
  open,
  motionReduced,
  header,
  onClose,
}: {
  children: ReactNode;
  open: boolean;
  motionReduced: boolean;
  header: ReactNode;
  onClose: () => void;
}) {
  const [present, setPresent] = useState(open);
  const [previousOpen, setPreviousOpen] = useState(open);
  if (open !== previousOpen) {
    setPreviousOpen(open);
    if (open) setPresent(true);
  }
  useEffect(() => {
    if (open) return;
    const timer = setTimeout(() => setPresent(false), motionReduced ? 0 : 160);
    return () => clearTimeout(timer);
  }, [open, motionReduced]);
  const panel = useRef<HTMLDialogElement>(null);
  const [position, setPosition] = useState<{ x: number; y: number }>();
  const drag = useRef<
    { x: number; y: number; left: number; top: number } | undefined
  >(undefined);
  const move = (x: number, y: number) => {
    const el = panel.current,
      parent = el?.parentElement;
    if (!el || !parent) return;
    setPosition({
      x: Math.max(0, Math.min(x, parent.clientWidth - el.offsetWidth)),
      y: Math.max(0, Math.min(y, parent.clientHeight - el.offsetHeight)),
    });
  };
  useEffect(() => {
    const el = panel.current,
      parent = el?.parentElement;
    if (!el || !parent) return;
    const observer = new ResizeObserver(() => {
      if (!parent.clientWidth || !parent.clientHeight) return;
      setPosition((previous) => {
        if (!previous) return previous;
        const x = Math.max(
          0,
          Math.min(previous.x, parent.clientWidth - el.offsetWidth),
        );
        const y = Math.max(
          0,
          Math.min(previous.y, parent.clientHeight - el.offsetHeight),
        );
        return x === previous.x && y === previous.y ? previous : { x, y };
      });
    });
    observer.observe(parent);
    observer.observe(el);
    return () => observer.disconnect();
  }, [present]);
  if (!present && !open) return null;
  return (
    <dialog
      open
      aria-modal="false"
      ref={panel}
      className={"lineage-dax floating-dax " + (open ? "dax-enter" : "dax-leave")}
      inert={!open}
      aria-label="Selected measure DAX"
      style={
        position
          ? { left: position.x, top: position.y, right: 'auto', bottom: 'auto' }
          : undefined
      }
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          onClose();
        }
      }}
    >
      <header
        onPointerDown={(e) => {
          if ((e.target as HTMLElement).closest('button:not(.dax-move)'))
            return;
          const el = panel.current!;
          drag.current = {
            x: e.clientX,
            y: e.clientY,
            left: el.offsetLeft,
            top: el.offsetTop,
          };
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          if (drag.current) {
            const d = drag.current;
            move(d.left + e.clientX - d.x, d.top + e.clientY - d.y);
          }
        }}
        onPointerUp={() => {
          drag.current = undefined;
        }}
        onPointerCancel={() => {
          drag.current = undefined;
        }}
      >
        <button
          className="dax-move"
          aria-label="Move DAX window with arrow keys"
          title="Drag to move · Arrow keys to reposition"
          onKeyDown={(e) => {
            if (
              !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(
                e.key,
              )
            )
              return;
            e.preventDefault();
            const el = panel.current!;
            move(
              el.offsetLeft +
                (e.key === 'ArrowRight' ? 20 : e.key === 'ArrowLeft' ? -20 : 0),
              el.offsetTop +
                (e.key === 'ArrowDown' ? 20 : e.key === 'ArrowUp' ? -20 : 0),
            );
          }}
        >
          ⠿
        </button>
        {header}
      </header>
      {children}
    </dialog>
  );
}
