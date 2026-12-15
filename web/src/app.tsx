import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { api, hooks, type SessionInfo } from './api';
import { Page } from './fx';
import { Logo } from './art';
import { Link, Modal, go, message, usePath, useToast } from './ui';
import { CodePage, JoinPage, LoginPage } from './auth';
import { PortalHistory, PortalHome, PortalProfile } from './portal';
import { AdminArea } from './admin';

interface AppState { session: SessionInfo; refresh: () => Promise<SessionInfo>; accept: (session: SessionInfo) => void; signOut: () => Promise<void> }
const AppContext = createContext<AppState | null>(null);
export const useApp = () => useContext(AppContext)!;
export const isAdmin = (session: SessionInfo) => session.user?.role === 'ADMIN' || session.user?.role === 'SUPER_ADMIN';

export function App() {
  const [session, setSession] = useState<SessionInfo>();
  const [failed, setFailed] = useState('');
  const [notice, setNotice] = useState('');
  const [secondsLeft, setSecondsLeft] = useState<number>();
  const lastActivity = useRef(Date.now());
  const toast = useToast();
  const path = usePath();

  const accept = useCallback((next: SessionInfo) => { hooks.csrf(next.csrf); lastActivity.current = Date.now(); setSession(next); }, []);
  const refresh = useCallback(async () => { const next = await api<SessionInfo>('/session'); hooks.csrf(next.csrf); setSession(next); return next; }, []);
  const signOut = useCallback(async () => { try { await api('/auth/logout', {}); } catch { /* signing out locally either way */ } await refresh(); go('/login'); }, [refresh]);

  useEffect(() => {
    hooks.set(() => { setNotice('You were signed out. Sign in again to carry on.'); void refresh().catch(() => undefined); }, () => { lastActivity.current = Date.now(); });
    refresh().catch(error => setFailed(message(error)));
  }, [refresh]);

  // Sign-ins end after a quiet spell (PRD WEB-010). Warn first, with a way to stay.
  const signedIn = !!session?.user; const minutes = session?.config.sessionMinutes ?? 30;
  useEffect(() => {
    if (!signedIn) { setSecondsLeft(undefined); return; }
    const warnAt = Math.min(60, minutes * 15);
    const timer = setInterval(() => {
      const left = Math.round((lastActivity.current + minutes * 60_000 - Date.now()) / 1000);
      if (left <= 0) { setSecondsLeft(undefined); setNotice(`You were signed out after ${minutes} minutes without activity.`); void refresh().catch(() => undefined); }
      else setSecondsLeft(left <= warnAt ? left : undefined);
    }, 1000);
    return () => clearInterval(timer);
  }, [signedIn, minutes, refresh]);

  if (failed) return <div className="page narrow"><div className="banner bad" role="alert">{failed}</div></div>;
  if (!session) return <div className="spinner" role="status" aria-label="Loading" />;
  const state: AppState = { session, refresh, accept: next => { setNotice(''); accept(next); }, signOut };
  const user = session.user;
  let screen;
  if (!user) screen = <AnimatePresence mode="wait"><motion.div key={path} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.18 }}>{path === '/join' ? <JoinPage /> : path === '/code' ? <CodePage /> : <LoginPage notice={notice} />}</motion.div></AnimatePresence>;
  else {
    const home = isAdmin(session) ? '/admin' : '/portal';
    if (path === '/' || path === '/login' || path === '/join' || path === '/code' || (path.startsWith('/admin') && !isAdmin(session))) { queueMicrotask(() => go(home, true)); screen = null; }
    else screen = (
      <>
        <header className="topbar noprint"><div className="inner">
          <Link to={home} className="brand"><Logo />Chariot</Link>
          <nav className="nav grow" aria-label="Main">
            <Link to="/portal" on={path === '/portal'}>My rides</Link>
            <Link to="/portal/history" on={path === '/portal/history'}>History</Link>
            <Link to="/portal/profile" on={path === '/portal/profile'}>Profile</Link>
            {isAdmin(session) && <Link to="/admin" on={path.startsWith('/admin')}>Admin</Link>}
          </nav>
          {session.config.demo && <span className="pill warn">Demo data</span>}
          <span className="small muted">{user.name}</span>
          <button className="btn small" onClick={() => void signOut()}>Sign out</button>
        </div></header>
        <AnimatePresence mode="wait" initial={false}>
          <Page key={path.startsWith('/admin') ? 'admin' : path}>{path.startsWith('/admin') ? <AdminArea path={path} /> : path === '/portal/profile' ? <PortalProfile /> : path === '/portal/history' ? <PortalHistory /> : <PortalHome />}</Page>
        </AnimatePresence>
      </>
    );
  }
  return (
    <AppContext.Provider value={state}>
      {screen}
      {secondsLeft !== undefined && user && (
        <Modal title="Still there?" onClose={() => void api('/session/touch', {}).catch(error => toast(message(error), true))}>
          <p>For your privacy you will be signed out in <strong className="num">{secondsLeft}</strong> seconds.</p>
          <div className="row"><button className="btn primary" onClick={() => void api('/session/touch', {}).then(() => setSecondsLeft(undefined)).catch(error => toast(message(error), true))}>Stay signed in</button><button className="btn" onClick={() => void signOut()}>Sign out now</button></div>
        </Modal>
      )}
      {session.config.demo && <DemoInbox />}
    </AppContext.Provider>
  );
}

/** Demo mode only: shows the messages Discord would have delivered, so sign-in codes can be read. */
function DemoInbox() {
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<{ to: string; content: string; at: string }[]>([]);
  useEffect(() => {
    if (!open) return;
    const load = () => api('/demo/outbox').then(result => setMessages(result.messages)).catch(() => undefined);
    void load(); const timer = setInterval(load, 3000); return () => clearInterval(timer);
  }, [open]);
  return (
    <div className="demo noprint">
      {open && <div className="card panel stack tight"><h3>Demo inbox</h3><p className="small muted">In the real app these arrive as Discord DMs.</p>{messages.length ? messages.map((item, i) => <div key={i} className="card flat" style={{ padding: 10 }}><div className="small muted">To {item.to}</div><div className="small">{item.content}</div></div>) : <p className="small">Nothing sent yet.</p>}</div>}
      <motion.button whileHover={{ scale: 1.04 }} whileTap={{ scale: 0.94 }} className="btn sun right" style={{ display: 'flex' }} onClick={() => setOpen(!open)}>{open ? 'Close inbox' : '✉ Demo inbox'}</motion.button>
    </div>
  );
}
