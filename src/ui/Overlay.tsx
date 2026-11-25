import { X } from 'lucide-react';
import { useEffect, useRef, type ReactNode } from 'react';
import { Button } from './primitives';

const FOCUSABLE = 'button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),a[href],[tabindex="0"]';

/** Accessible dialog: focus trap, Escape to close, focus restored to the opener, click-outside to close. */
export function Overlay({ kind, label, onClose, children }: { kind: 'drawer' | 'modal'; label: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    ref.current?.querySelector<HTMLElement>(FOCUSABLE)?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseRef.current();
      if (e.key !== 'Tab' || !ref.current) return;
      const items = [...ref.current.querySelectorAll<HTMLElement>(FOCUSABLE)];
      if (!items.length) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      opener?.focus?.();
    };
  }, []);

  return (
    <div className="ui-overlay" data-kind={kind} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={ref} className="ui-dialog" data-kind={kind} role="dialog" aria-modal="true" aria-label={label}>
        {children}
      </div>
    </div>
  );
}

export function OverlayHeader({ eyebrow, title, subtitle, onClose, closeLabel }: { eyebrow?: ReactNode; title: ReactNode; subtitle?: ReactNode; onClose: () => void; closeLabel: string }) {
  return (
    <div className="ui-dialog-head">
      <div>
        {eyebrow}
        <h2>{title}</h2>
        {subtitle && <p>{subtitle}</p>}
      </div>
      <Button variant="ghost" size="icon" aria-label={closeLabel} onClick={onClose}>
        <X size={18} />
      </Button>
    </div>
  );
}
