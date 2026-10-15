'use client';
import { useEffect } from 'react';

/** Reserve browser zoom shortcuts for the active diagram outside text editors. */
export function useDiagramZoom(active: boolean, zoom: (factor: number) => void) {
  useEffect(() => {
    if (!active) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || !(event.ctrlKey || event.metaKey) || event.altKey || event.isComposing) return;
      const target = event.target;
      if (target instanceof HTMLElement &&
          (target.isContentEditable || target.closest('input, textarea, select, [role="textbox"]'))) return;
      const direction = event.key === '+' || event.key === '=' ? 1
        : event.key === '-' || event.key === '_' ? -1 : 0;
      if (!direction) return;
      event.preventDefault();
      zoom(direction > 0 ? 1.2 : 1 / 1.2);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active, zoom]);
}
