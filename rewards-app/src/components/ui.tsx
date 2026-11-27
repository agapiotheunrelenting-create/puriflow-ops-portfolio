import { createPortal } from 'react-dom';
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { X } from 'lucide-react';

/* ── Toasts: one short line, then gone ─────────────────────────── */
type Tone = 'good' | 'bad' | 'info';
interface ToastItem { id: number; text: string; tone: Tone; action?: { label: string; run: () => void } }
const ToastCtx = createContext<(text: string, tone?: Tone, action?: ToastItem['action']) => void>(() => undefined);
export const useToast = () => useContext(ToastCtx);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const seq = useRef(0);
  const push = useCallback((text: string, tone: Tone = 'good', action?: ToastItem['action']) => {
    const id = ++seq.current;
    setItems((xs) => [...xs.slice(-2), { id, text, tone, action }]);
    setTimeout(() => setItems((xs) => xs.filter((x) => x.id !== id)), action ? 9000 : 3800);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {items.map((t) => (
          <div key={t.id} className={`toast toast--${t.tone}`}>
            <span>{t.text}</span>
            {t.action && <button className="toast__action" onClick={() => { t.action!.run(); setItems((xs) => xs.filter((x) => x.id !== t.id)); }}>{t.action.label}</button>}
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

/* ── A dialog: Escape and the shade close it; focus starts inside ── */
export function Modal({ title, onClose, children, footer, wide }: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    const first = box.current?.querySelector<HTMLElement>('input, select, textarea, button:not(.modal__close)');
    first?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('keydown', onKey); prev?.focus?.(); };
  }, [onClose]);
  /* Drawn at the top of the page (22 Nov 2026): inside the counter's panels a dialog sat under the sticky Record refill
     bar and the top bar, its Save out of reach on a 768 px till. */
  return createPortal(
    <div className="shade" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={`modal${wide ? ' modal--wide' : ''}`} role="dialog" aria-modal="true" aria-label={title} ref={box}>
        <div className="modal__head">
          <h2>{title}</h2>
          <button className="modal__close icon-btn" onClick={onClose} aria-label="Close"><X size={20} /></button>
        </div>
        <div className="modal__body">{children}</div>
        {footer && <div className="modal__foot">{footer}</div>}
      </div>
    </div>,
    document.body
  );
}

export function Field({ label, children, error, hint }: { label: string; children: ReactNode; error?: string | null; hint?: string }) {
  return (
    <label className={`field${error ? ' field--bad' : ''}`}>
      <span className="field__label">{label}</span>
      {children}
      {error ? <span className="field__error">{error}</span> : hint ? <span className="field__hint">{hint}</span> : null}
    </label>
  );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return <div className="empty"><p className="empty__title">{title}</p>{children}</div>;
}

export function Spinner({ label = 'Loading' }: { label?: string }) {
  return <span className="spinner" role="progressbar" aria-label={label} />;
}

/** A button that shows it is working and cannot be pressed twice while it is — not even twice in the same instant,
    before the screen has caught up (the press is ignored while the last one's promise is still running). */
export function Busy({ busy, children, className = 'btn btn--primary', ref, onClick, ...rest }: React.ButtonHTMLAttributes<HTMLButtonElement> & { busy: boolean; ref?: React.Ref<HTMLButtonElement> }) {
  const running = useRef(false);
  const press = onClick && ((e: React.MouseEvent<HTMLButtonElement>) => {
    if (running.current) { e.preventDefault(); return; }
    const out = (onClick as (ev: typeof e) => unknown)(e);
    if (out && typeof (out as Promise<unknown>).finally === 'function') {
      running.current = true;
      void (out as Promise<unknown>).finally(() => { running.current = false; });
    }
  });
  return (
    <button {...rest} ref={ref} onClick={press} className={className} disabled={busy || rest.disabled} aria-busy={busy}>
      {busy ? <Spinner label="Saving" /> : null}
      {children}
    </button>
  );
}
