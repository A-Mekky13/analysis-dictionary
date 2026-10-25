'use client';

import { useEffect, useEffectEvent, useId, useRef } from 'react';
import { X } from 'lucide-react';
import { DaxCode } from './dax-code';
import { CodeLoading, CopyFeedback } from './ui-motion';
import { formatDax } from '@/lib/dax-format';

type Props = {
  /** Small caption above the title, e.g. "Measure expression". */
  label: string;
  title: string;
  /** Empty while the expression is still loading. */
  expression: string;
  copied: boolean;
  onCopy: () => void;
  onClose: () => void;
};

/** Full-screen reading view for a DAX expression, shared by the Tables and Lineage views. Mount it to open it. */
export function DaxReadingDialog({ label, title, expression, copied, onCopy, onClose }: Props) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const titleId = useId();
  const close = useEffectEvent(() => onClose());

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const closed = () => close();
    const closeOnBackdrop = (event: MouseEvent) => {
      if (event.target === dialog) dialog.close();
    };
    dialog.addEventListener('close', closed);
    dialog.addEventListener('click', closeOnBackdrop);
    if (!dialog.open) dialog.showModal();
    return () => {
      dialog.removeEventListener('close', closed);
      dialog.removeEventListener('click', closeOnBackdrop);
      if (dialog.open) dialog.close();
    };
  }, []);

  return (
    <div className="dax-dialog-backdrop" role="presentation">
      <dialog
        ref={dialogRef}
        className="dax-dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onKeyDown={(event) => {
          if (event.key !== 'Escape') return;
          // Close only this dialog: page-level Escape handlers (closing panels, deselecting) must not also act.
          event.preventDefault();
          event.stopPropagation();
          dialogRef.current?.close();
        }}
      >
        <header>
          <div>
            <span>{label}</span>
            <h2 id={titleId}>{title}</h2>
          </div>
          <div>
            <button onClick={onCopy} aria-label="Copy expression" disabled={!expression}>
              <CopyFeedback copied={copied} /> Copy expression
            </button>
            <button onClick={() => dialogRef.current?.close()} aria-label="Close expanded DAX reading view">
              <X size={18} />
            </button>
          </div>
        </header>
        <pre className="dax-expanded-view">
          {/* The reading view lays formulas out; the smaller DAX views keep them compact. */}
          {expression ? <DaxCode code={formatDax(expression)} /> : <CodeLoading />}
        </pre>
      </dialog>
    </div>
  );
}
