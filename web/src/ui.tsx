import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { ApiError } from './api';
import { spring } from './fx';

// ---- Tiny router: the app has few enough pages that the History API is all it needs. ----
const listeners = new Set<() => void>();
export function go(path: string, replace = false) {
  if (path === location.pathname) return;
  history[replace ? 'replaceState' : 'pushState'](null, '', path);
  listeners.forEach(notify => notify()); window.scrollTo(0, 0);
}
export function usePath() {
  const [path, setPath] = useState(location.pathname);
  useEffect(() => { const update = () => setPath(location.pathname); listeners.add(update); window.addEventListener('popstate', update); return () => { listeners.delete(update); window.removeEventListener('popstate', update); }; }, []);
  return path;
}
export function Link({ to, className, children, on }: { to: string; className?: string; children: ReactNode; on?: boolean }) {
  return <a href={to} className={`${className ?? ''}${on ? ' on' : ''}`} style={{ position: 'relative' }} aria-current={on ? 'page' : undefined} onClick={event => { if (event.metaKey || event.ctrlKey || event.shiftKey) return; event.preventDefault(); go(to); }}>{on && !className && <Highlight />}<span style={{ position: 'relative' }}>{children}</span></a>;
}

/**
 * Links in the same bar share one highlight, which slides between them. Each bar names its group, so the
 * top bar's "Admin" and the admin sidebar can both be highlighted without fighting over one element.
 */
const HighlightGroupContext = createContext('top');
export const HighlightGroup = ({ name, children }: { name: string; children: ReactNode }) => <HighlightGroupContext.Provider value={name}>{children}</HighlightGroupContext.Provider>;
function Highlight() { return <motion.span layoutId={`hl-${useContext(HighlightGroupContext)}`} className="hl" transition={spring} />; }

// ---- Toasts ----
type Toast = { id: number; text: string; bad?: boolean };
const ToastContext = createContext<(text: string, bad?: boolean) => void>(() => {});
export const useToast = () => useContext(ToastContext);
export function Toasts({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Toast[]>([]);
  const push = useCallback((text: string, bad = false) => {
    const id = Date.now() + Math.random();
    setItems(list => [...list.slice(-2), { id, text, bad }]);
    setTimeout(() => setItems(list => list.filter(item => item.id !== id)), bad ? 7000 : 3500);
  }, []);
  return <ToastContext.Provider value={push}>{children}<div className="toasts" role="status" aria-live="polite"><AnimatePresence>{items.map(item => <motion.div layout key={item.id} className={`toast${item.bad ? ' bad' : ''}`} initial={{ opacity: 0, y: 24, scale: 0.9 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, x: 60, transition: { duration: 0.18 } }} transition={spring}>{item.text}</motion.div>)}</AnimatePresence></div></ToastContext.Provider>;
}
export const message = (error: unknown) => error instanceof ApiError || error instanceof Error ? error.message : 'Something went wrong.';

/** Loads data for a page and lets it refresh after a change. */
export function useLoad<T>(load: () => Promise<T>, deps: unknown[]) {
  const [state, setState] = useState<{ data?: T; error?: string; loading: boolean }>({ loading: true });
  const latest = useRef(0);
  const reload = useCallback(async () => {
    const turn = ++latest.current;
    try { const data = await load(); if (turn === latest.current) setState({ data, loading: false }); }
    catch (error) { if (turn === latest.current) setState(previous => ({ data: previous.data, error: message(error), loading: false })); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(() => { setState(previous => ({ ...previous, loading: true })); void reload(); }, [reload]);
  return { ...state, reload };
}
/** Runs one action with a busy flag, a success toast and the error shown as a toast. */
export function useAction() {
  const toast = useToast();
  const [busy, setBusy] = useState('');
  const run = useCallback(async (key: string, work: () => Promise<unknown>, done?: string) => {
    setBusy(key);
    try { await work(); if (done) toast(done); return true; }
    catch (error) { toast(message(error), true); return false; }
    finally { setBusy(''); }
  }, [toast]);
  return { busy, run };
}

export function Loading({ state, children }: { state: { data?: unknown; error?: string; loading: boolean }; children: ReactNode }) {
  if (state.data === undefined) return state.error ? <div className="banner bad" role="alert">{state.error}</div> : <div className="spinner" role="status" aria-label="Loading" />;
  return <>{state.error && <div className="banner bad" role="alert" style={{ marginBottom: 14 }}>{state.error}</div>}{children}</>;
}
export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return <label className="field"><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>;
}
export function Toggle({ on, onChange, label, disabled }: { on: boolean; onChange: (next: boolean) => void; label: string; disabled?: boolean }) {
  return <motion.button whileTap={{ scale: 0.9 }} type="button" role="switch" aria-checked={on} aria-label={label} title={label} className="toggle" disabled={disabled} onClick={() => onChange(!on)} />;
}
export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  useEffect(() => { const close = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); }; window.addEventListener('keydown', close); return () => window.removeEventListener('keydown', close); }, [onClose]);
  return (
    <motion.div className="scrim" initial={{ opacity: 0 }} animate={{ opacity: 1 }} onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
      <motion.div initial={{ opacity: 0, y: 30, scale: 0.94 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={spring} className="card modal stack" role="dialog" aria-modal="true" aria-label={title} style={wide ? { width: 'min(760px, 100%)' } : undefined}>
        <div className="row between"><h2>{title}</h2><button className="btn ghost small" onClick={onClose} aria-label="Close">✕</button></div>
        {children}
      </motion.div>
    </motion.div>
  );
}
// Car and avatar colors: the brand yellow and blues first, then two quieter hues so six cars stay tellable apart.
const COLORS = ['#ffc72c', '#6f9bff', '#a9c1f5', '#7cc4f8', '#4fd6a0', '#f7a66b'];
export const colorAt = (index: number) => COLORS[index % COLORS.length];
export function Avatar({ name, index }: { name: string; index?: number }) {
  const initials = name.trim().split(/\s+/).map(part => part[0]).slice(0, 2).join('').toUpperCase() || '?';
  const hash = index ?? [...name].reduce((sum, char) => sum + char.charCodeAt(0), 0);
  return <span className="avatar" style={{ background: colorAt(hash) }} aria-hidden="true">{initials}</span>;
}
export const ordinal = (n: number) => `${n}${['th', 'st', 'nd', 'rd'][n % 100 > 10 && n % 100 < 14 ? 0 : Math.min(n % 10, 4) % 4]}`;
export function prettyDate(iso: string, options: Intl.DateTimeFormatOptions = { weekday: 'long', month: 'long', day: 'numeric' }) {
  if (!/^\d{4}-\d{2}-\d{2}/.test(iso)) return iso || '—';
  return new Date(`${iso.slice(0, 10)}T12:00:00`).toLocaleDateString(undefined, options);
}
export const prettyPhone = (digits: string) => /^\d{10}$/.test(digits) ? `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}` : digits;
export function downloadCsv(name: string, rows: (string | number)[][]) {
  // A leading = + - @ would run as a formula when the file is opened in a spreadsheet.
  const cell = (value: string | number) => { const text = String(value ?? ''); const safe = /^[=+\-@]/.test(text) ? `'${text}` : text; return /[",\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe; };
  const url = URL.createObjectURL(new Blob([rows.map(row => row.map(cell).join(',')).join('\n')], { type: 'text/csv' }));
  const link = Object.assign(document.createElement('a'), { href: url, download: name });
  link.click(); URL.revokeObjectURL(url);
}
