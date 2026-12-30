// Session, routing and data for every design. A design only supplies three screens: SignIn, Rides and Board.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ComponentType, type ReactNode } from 'react';
import { ApiError, api, hooks, type Portal, type SessionInfo, type Week } from '../../../src/api';
import { buildBoard, buildTrips, count, type Board, type Trip } from './model';
import { Switcher } from './parts';
import './core.css';

export interface DesignScreens { SignIn: ComponentType; Rides: ComponentType<{ trips: TripView[] }>; Board: ComponentType<{ board: BoardView }> }
export interface Action { key: string; label: string; run: () => void; disabled: boolean; busy: boolean; main?: boolean }
export interface TripView extends Trip { ask: () => void; cancel: () => void; drive_: (available: boolean) => void; busy: boolean }
export interface BoardView extends Board {
  busy: string; actions: Record<'match' | 'clear' | 'publish' | 'send' | 'ask' | 'post' | 'sync' | 'export', Action>;
  /** Tap-to-move, the path that works everywhere: pick someone up, then choose a car. */
  picked: string; pick: (memberId: string) => void;
  move: (memberId: string, driverId: string) => void; cancel: (memberId: string) => void; add: (memberId: string) => void; setDriver: (driverId: string, available: boolean) => void;
}

const listeners = new Set<() => void>();
export function go(path: string, replace = false) { history[replace ? 'replaceState' : 'pushState'](null, '', path + location.search); listeners.forEach(tell => tell()); window.scrollTo(0, 0); }
function usePath() {
  const [path, setPath] = useState(location.pathname);
  useEffect(() => { const update = () => setPath(location.pathname); listeners.add(update); addEventListener('popstate', update); return () => { listeners.delete(update); removeEventListener('popstate', update); }; }, []);
  return path;
}
const text = (error: unknown) => error instanceof ApiError || error instanceof Error ? error.message : 'Something went wrong. Try again.';
export const sunday = (iso: string, options: Intl.DateTimeFormatOptions = { month: 'long', day: 'numeric' }) => /^\d{4}-\d\d-\d\d/.test(iso) ? new Date(`${iso.slice(0, 10)}T12:00:00`).toLocaleDateString('en-US', options) : 'Sunday';

interface Shared {
  id: string; session: SessionInfo; screen: 'login' | 'rides' | 'board'; churchId: string; churches: { churchId: string; churchName: string }[]; admin: boolean;
  to: (screen: 'login' | 'rides' | 'board', churchId?: string) => string; accept: (session: SessionInfo) => void; signOut: () => void; say: (text: string, bad?: boolean) => void; notice: string;
}
const Context = createContext<Shared | null>(null);
export const useApp = () => useContext(Context)!;

export function DesignApp({ id, screens }: { id: string; screens: DesignScreens }) {
  const path = usePath(); const [, , wanted = '', church = ''] = path.split('/');
  const [session, setSession] = useState<SessionInfo>(); const [failed, setFailed] = useState(''); const [notice, setNotice] = useState('');
  const [toast, setToast] = useState<{ text: string; bad: boolean; at: number }>();
  const accept = useCallback((next: SessionInfo) => { hooks.csrf(next.csrf); setSession(next); }, []);
  const say = useCallback((message: string, bad = false) => setToast({ text: message, bad, at: Date.now() }), []);
  useEffect(() => {
    const load = () => api<SessionInfo>('/session').then(accept);
    hooks.set(() => { setNotice('You were signed out. Sign in again to carry on.'); void load().catch(() => undefined); }, () => {});
    load().catch(error => setFailed(text(error)));
  }, [accept]);
  useEffect(() => { if (!toast) return; const timer = setTimeout(() => setToast(undefined), toast.bad ? 7000 : 3200); return () => clearTimeout(timer); }, [toast]);

  if (failed) return <p className="core-note" role="alert">{failed} Start the demo with “npm run web:designs”.</p>;
  if (!session) return null;
  const role = session.user?.role; const admin = role === 'ADMIN' || role === 'SUPER_ADMIN';
  const churches = session.churches.filter(entry => role === 'SUPER_ADMIN' || session.user?.adminChurches.includes(entry.churchId));
  const home = admin ? 'board' : 'rides';
  const screen = !session.user || wanted === 'login' ? 'login' : wanted === 'board' && admin ? 'board' : wanted === 'rides' ? 'rides' : home;
  const shared: Shared = {
    id, session, screen, admin, churches, churchId: churches.some(entry => entry.churchId === church) ? church : churches[0]?.churchId ?? '',
    to: (next, churchId) => `/${id}/${next}${churchId ? `/${churchId}` : ''}`, say, notice,
    accept: next => { setNotice(''); accept(next); go(`/${id}/${next.user?.role === 'MEMBER' ? 'rides' : 'board'}`); },
    signOut: () => { void api('/auth/logout', {}).catch(() => undefined).then(() => api<SessionInfo>('/session')).then(accept).catch(() => undefined).then(() => go(`/${id}/login`)); },
  };
  return (
    <Context.Provider value={shared}>
      <div className={`d d-${id} on-${screen}`}>
        {screen === 'login' ? <screens.SignIn /> : screen === 'rides' ? <RidesData View={screens.Rides} /> : <BoardData key={shared.churchId} View={screens.Board} />}
        <div className="toast-slot" role="status" aria-live="polite">{toast && <div key={toast.at} className={`toast${toast.bad ? ' bad' : ''}`}>{toast.text}</div>}</div>
      </div>
      <Switcher id={id} />
    </Context.Provider>
  );
}

function useData<T>(path: string) {
  const [data, setData] = useState<T>(); const [error, setError] = useState(''); const turn = useRef(0);
  const reload = useCallback(async () => { const mine = ++turn.current; try { const next = await api<T>(path); if (mine === turn.current) { setData(next); setError(''); } } catch (failure) { if (mine === turn.current) setError(text(failure)); } }, [path]);
  useEffect(() => { void reload(); }, [reload]);
  return { data, error, reload };
}
function Wait({ error, children }: { error: string; children?: ReactNode }) { return error ? <p className="core-note" role="alert">{error}</p> : <>{children ?? <p className="core-note" role="status">Loading this Sunday…</p>}</>; }

function RidesData({ View }: { View: DesignScreens['Rides'] }) {
  const { say } = useApp(); const { data, error, reload } = useData<Portal>('/portal'); const [busy, setBusy] = useState(false);
  if (!data) return <Wait error={error} />;
  const send = async (path: string, body: unknown, done: string) => { setBusy(true); try { await api(path, body); await reload(); say(done); } catch (failure) { say(text(failure), true); } finally { setBusy(false); } };
  const trips = buildTrips(data).map((trip): TripView => ({
    ...trip, busy,
    ask: () => void send(`/portal/church/${trip.churchId}/ride`, { wanted: true }, 'You’re on the list for Sunday.'),
    cancel: () => { if (confirm('Cancel your ride for this Sunday?')) void send(`/portal/church/${trip.churchId}/ride`, { wanted: false }, 'Ride cancelled.'); },
    drive_: available => void send(`/portal/church/${trip.churchId}/driver`, { available }, available ? 'You’re down to drive.' : 'You’re not driving this Sunday.'),
  }));
  if (!trips.length) return <p className="core-note">Finish your profile in the current app first, so we know where to pick you up.</p>;
  return <View trips={trips} />;
}

function BoardData({ View }: { View: DesignScreens['Board'] }) {
  const { churchId, say, session } = useApp();
  const { data, error, reload } = useData<Week>(`/admin/church/${churchId}/week`);
  const [busy, setBusy] = useState(''); const [picked, setPicked] = useState('');
  const model = useMemo(() => data && buildBoard(data), [data]);
  if (!data || !model) return <Wait error={error} />;
  const act = async (key: string, path: string, body: unknown, done?: string | ((result: any) => string)) => {
    setBusy(key);
    try { const result = await api(`/admin/church/${churchId}${path}`, body); await reload(); if (done) say(typeof done === 'string' ? done : done(result)); }
    catch (failure) { say(text(failure), true); await reload(); } finally { setBusy(''); }
  };
  const nameOf = (id: string) => [...model.waiting, ...model.cars.flatMap(car => car.riders)].find(person => person.id === id)?.first ?? 'Rider';
  const carOf = (id: string) => model.cars.find(car => car.riders.some(person => person.id === id))?.id ?? '';
  const action = (key: string, label: string, run: () => unknown, disabled = false, main = false): Action => ({ key, label, run: () => void run(), disabled: !!busy || disabled, busy: busy === key, main });
  const { canNotify } = session.config; const locked = model.published || !model.timezoneValid;
  const board: BoardView = {
    ...model, busy, picked, pick: id => setPicked(current => current === id ? '' : id),
    move: (memberId, driverId) => { setPicked(''); if (carOf(memberId) === driverId) return; void act('move', '/assign/move', { memberId, driverId }, driverId ? `${nameOf(memberId)} moved to ${model.cars.find(car => car.id === driverId)?.first ?? 'the car'}’s car.` : `${nameOf(memberId)} is waiting for a seat.`); },
    cancel: memberId => { setPicked(''); void act('move', '/request', { memberId, wanted: false }, 'Request cancelled.'); },
    add: memberId => void act('add', '/request', { memberId, wanted: true }, 'Rider added.'),
    setDriver: (driverId, available) => void act('driver', `/driver/${driverId}`, { available }, available ? 'Driver added.' : 'Driver removed.'),
    actions: {
      match: action('match', model.planned ? 'Match new riders' : 'Match riders', () => act('match', '/assign/run', {}, 'Riders matched.'), locked, !model.planned || model.waiting.length > 0),
      clear: action('clear', 'Clear the cars', () => { if (confirm('Clear every car for this Sunday? Ride requests are kept.')) return act('clear', '/assign/reset', {}, 'Cars cleared.'); }, locked || !model.planned),
      publish: action('publish', model.published ? 'Reopen the week' : 'Publish', () => act('publish', '/publish', { published: !model.published }, model.published ? 'Reopened.' : 'Published.'), !model.timezoneValid || (!model.planned && !model.published), model.planned && !model.waiting.length && !model.published),
      send: action('send', model.unsent ? `Send ${count(model.unsent, 'result')}` : 'Results sent', () => act('send', '/notify', {}, result => `Sent ${count(result.sent, 'message')}${result.failed ? `. ${result.failed} failed and will be retried.` : '.'}`), !canNotify || !model.unsent, model.published && model.unsent > 0),
      ask: action('ask', 'Message drivers', () => act('ask', '/ask-drivers', {}, result => result.sent || result.failed ? `Asked ${count(result.sent, 'driver')}${result.failed ? `. ${result.failed} could not be reached.` : '.'}` : 'Every driver has already answered.'), !canNotify || model.published),
      post: action('post', model.discord.postLive ? 'Discord post is live' : 'Post on Discord', () => { if (confirm('Post this week’s ride request in the rides channel now?')) return act('post', '/discord', { action: 'post' }, 'Posted.'); }, !model.discord.connected || model.discord.postLive),
      sync: action('sync', 'Sync Discord reactions', () => act('sync', '/discord', { action: 'sync' }, 'Reactions synced.'), !model.discord.connected),
      export: { key: 'export', label: 'Export CSV', disabled: false, busy: false, run: () => exportCsv(model, data) },
    },
  };
  return <View board={board} />;
}

function exportCsv(board: Board, week: Week) {
  // A leading = + - @ would run as a formula when the file is opened in a spreadsheet.
  const cell = (value: string | number) => { const raw = String(value ?? ''); const safe = /^[=+\-@]/.test(raw) ? `'${raw}` : raw; return /[",\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe; };
  const phone = new Map(week.members.map(member => [member.memberId, member.phone]));
  const rows = [['Week', 'Church', 'Driver', 'Stop', 'Rider', 'Phone', 'Pickup'], ...board.cars.flatMap(car => car.riders.map(person => [board.week, board.church, car.name, person.stop, person.name, phone.get(person.id) ?? '', person.zone])), ...board.waiting.map(person => [board.week, board.church, 'No seat yet', '', person.name, phone.get(person.id) ?? '', person.zone])];
  const url = URL.createObjectURL(new Blob([rows.map(row => row.map(cell).join(',')).join('\n')], { type: 'text/csv' }));
  Object.assign(document.createElement('a'), { href: url, download: `chariot-${board.churchId}-${board.week}.csv` }).click(); URL.revokeObjectURL(url);
}
