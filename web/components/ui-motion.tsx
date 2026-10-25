'use client';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Check, Copy } from 'lucide-react';

export function SlidingIndicator({ value }: { value: string }) {
  const ref = useRef<HTMLElement>(null);
  const [style, setStyle] = useState({ left: 0, width: 0 });
  useLayoutEffect(() => {
    const parent = ref.current?.parentElement;
    if (!parent) return;
    const measure = () => {
      const button = parent.querySelector<HTMLElement>('button[aria-pressed="true"]');
      if (button) setStyle({ left: button.offsetLeft, width: button.offsetWidth });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(parent);
    parent.querySelectorAll('button').forEach(button => observer.observe(button));
    return () => observer.disconnect();
  }, [value]);
  return <i ref={ref} className="sliding-indicator" aria-hidden="true" style={style} />;
}

export function Collapse({ open, children }: { open: boolean; children: ReactNode }) {
  const [lastContent, setLastContent] = useState(children);
  const [present, setPresent] = useState(open);
  if (open && !present) setPresent(true);
  if (open && lastContent !== children) setLastContent(children);
  useEffect(() => {
    if (open) return;
    const timer = setTimeout(() => setPresent(false), 180);
    return () => clearTimeout(timer);
  }, [open]);
  return <div className="motion-collapse" data-open={open} inert={!open} aria-hidden={!open}>
    <div>{open ? children : present ? lastContent : null}</div>
  </div>;
}
export function CopyFeedback({ copied, size = 14 }: { copied: boolean; size?: number }) {
  return <span className="copy-feedback" aria-hidden="true" style={{ width: size, height: size }}>
    <span key={String(copied)}>{copied ? <Check size={size} /> : <Copy size={size} />}</span>
  </span>;
}
export function CodeLoading() {
  return <span className="code-loading" aria-label="Loading expression">
    <span /><span /><span />
  </span>;
}

/** Delegated tooltips stay out of the thousands of diagram/list render paths. */
export function UiTooltips() {
  const [tip, setTip] = useState<{ text: string; x: number; y: number; above: boolean }>();
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    let trigger: HTMLElement | null = null;
    let originalTitle: string | null = null;
    let describedBy: string | null = null;
    const hide = () => {
      clearTimeout(timer);
      if (trigger) {
        if (originalTitle !== null) trigger.setAttribute('title', originalTitle);
        if (describedBy === null) trigger.removeAttribute('aria-describedby');
        else trigger.setAttribute('aria-describedby', describedBy);
      }
      trigger = null;
      setTip(undefined);
    };
    const show = (event: Event) => {
      const target = event.target instanceof Element ? event.target.closest<HTMLElement>('.catalog-shell button') : null;
      if (!target || target === trigger) return;
      // A mouse click also focuses the button; only keyboard focus should show a tooltip.
      if (event.type === 'focusin' && !target.matches(':focus-visible')) return;
      hide();
      const text = target.getAttribute('title') || (!target.textContent?.trim() ? target.getAttribute('aria-label') : null);
      if (!text) return;
      trigger = target;
      originalTitle = target.getAttribute('title');
      describedBy = target.getAttribute('aria-describedby');
      target.removeAttribute('title');
      timer = setTimeout(() => {
        if (!target.isConnected || !target.getClientRects().length) return hide();
        const rect = target.getBoundingClientRect();
        const above = rect.top > 64;
        target.setAttribute('aria-describedby', [describedBy, 'ui-tooltip'].filter(Boolean).join(' '));
        setTip({ text, x: rect.left + rect.width / 2, y: above ? rect.top - 8 : rect.bottom + 8, above });
      }, event.type === 'focusin' ? 0 : 350);
    };
    const leave = (event: Event) => {
      if (trigger && event.target instanceof Node && trigger.contains(event.target) &&
          !trigger.contains((event as MouseEvent).relatedTarget as Node | null)) hide();
    };
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') hide(); };
    document.addEventListener('pointerover', show);
    document.addEventListener('focusin', show);
    document.addEventListener('pointerout', leave);
    document.addEventListener('focusout', leave);
    document.addEventListener('pointerdown', hide);
    document.addEventListener('keydown', escape);
    window.addEventListener('scroll', hide, true);
    window.addEventListener('resize', hide);
    // Views that move their buttons (e.g. a diagram re-centring) can dismiss a stale tooltip.
    window.addEventListener('ui-tooltips:hide', hide);
    return () => {
      hide();
      document.removeEventListener('pointerover', show);
      document.removeEventListener('focusin', show);
      document.removeEventListener('pointerout', leave);
      document.removeEventListener('focusout', leave);
      document.removeEventListener('pointerdown', hide);
      document.removeEventListener('keydown', escape);
      window.removeEventListener('scroll', hide, true);
      window.removeEventListener('resize', hide);
      window.removeEventListener('ui-tooltips:hide', hide);
    };
  }, []);
  // Centre on the trigger, shifting only as far as this tooltip's own width needs to stay on screen.
  const tipRef = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    const element = tipRef.current;
    if (!tip || !element) return;
    const half = element.offsetWidth / 2;
    const margin = 12;
    element.style.left = `${Math.max(half + margin, Math.min(innerWidth - half - margin, tip.x))}px`;
  }, [tip]);
  return tip ? <div ref={tipRef} id="ui-tooltip" role="tooltip" className="ui-tooltip" style={{ left: tip.x, top: tip.y, transform: `translate(-50%, ${tip.above ? '-100%' : '0'})` }}>{tip.text}</div> : null;
}
