// Controls every design reuses for behaviour and accessibility. They carry class names and no look of their own:
// each design styles them, and the only shared visuals are in core.css (built on --ink, --paper and --accent).
import { useRef, useState, type CSSProperties, type FormEvent, type ReactNode } from 'react';
import { api, type SessionInfo } from '../../../src/api';
import { go, useApp, type Action, type BoardView, type TripView } from './app';
import type { Car, Person } from './model';
import { DESIGNS } from '../list';

export function Link({ to, className, on, children }: { to: string; className?: string; on?: boolean; children: ReactNode }) {
  return <a href={to} className={className} aria-current={on ? 'page' : undefined} onClick={event => { if (event.metaKey || event.ctrlKey || event.shiftKey) return; event.preventDefault(); go(to); }}>{children}</a>;
}
/** Where you can go from here. Admins also get the board, and a church picker when they run several. */
export function Nav({ mark }: { mark?: ReactNode }) {
  const { to, screen, admin, churches, churchId, signOut } = useApp();
  return (
    <nav className="nav" aria-label="Main">
      <span className="mark">{mark ?? 'Chariot'}</span>
      {admin && <Link to={to('board', churchId)} on={screen === 'board'}>This Sunday</Link>}
      <Link to={to('rides')} on={screen === 'rides'}>My ride</Link>
      {screen === 'board' && churches.length > 1 && <select aria-label="Church" value={churchId} onChange={event => go(to('board', event.target.value))}>{churches.map(church => <option key={church.churchId} value={church.churchId}>{church.churchName}</option>)}</select>}
      <button type="button" className="out" onClick={signOut}>Sign out</button>
    </nav>
  );
}

export function SignInForm({ title = 'Sign in', submit = 'Sign in', phoneLabel = 'Phone number', passwordLabel = 'Password' }: { title?: string; submit?: string; phoneLabel?: string; passwordLabel?: string }) {
  const { session, accept, notice } = useApp();
  const [phone, setPhone] = useState(''); const [password, setPassword] = useState(''); const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  const send = async (event: FormEvent) => { event.preventDefault(); setBusy(true); setError(''); try { accept(await api<SessionInfo>('/auth/login', { phone, password })); } catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not sign in. Try again.'); setBusy(false); } };
  return (
    <form className="signin" onSubmit={send}>
      <h2>{title}</h2>
      {notice && <p className="note" role="status">{notice}</p>}
      <label><span>{phoneLabel}</span><input type="tel" autoComplete="username" required value={phone} onChange={event => setPhone(event.target.value)} /></label>
      <label><span>{passwordLabel}</span><input type="password" autoComplete="current-password" required value={password} onChange={event => setPassword(event.target.value)} /></label>
      {error && <p className="note bad" role="alert">{error}</p>}
      <button className="act main" disabled={busy}>{busy ? 'Signing in…' : submit}</button>
      {session.config.demo && <p className="demo-as"><span>Fill in a demo account:</span> {session.config.demoAccounts.map(account => <button key={account.phone} type="button" onClick={() => { setPhone(account.phone); setPassword(account.password); }}>{account.label}</button>)}</p>}
    </form>
  );
}

export const Act = ({ action, className = '', children }: { action: Action; className?: string; children?: ReactNode }) =>
  <button type="button" className={`act ${action.main ? 'main' : ''} ${className}`} disabled={action.disabled} aria-busy={action.busy} onClick={action.run}>{children ?? action.label}</button>;

/** The menu version of moving someone, for keyboards, screen readers and anyone who would rather not drag. */
export function MoveMenu({ board, person, label = 'Move' }: { board: BoardView; person: Person; label?: string }) {
  const here = board.cars.find(car => car.riders.some(rider => rider.id === person.id))?.id;
  return (
    <select className="move" aria-label={`Move ${person.name}`} value="" disabled={!!board.busy} onPointerDown={event => event.stopPropagation()}
      onChange={event => { const to = event.target.value; if (to === 'cancel') board.cancel(person.id); else if (to) board.move(person.id, to === 'none' ? '' : to); }}>
      <option value="">{label}</option>
      {board.cars.filter(car => car.id !== here).map(car => <option key={car.id} value={car.id}>{`To ${car.name}, ${car.free ? `${car.free} free` : 'full'}`}</option>)}
      {here && <option value="none">Take out of the car</option>}
      <option value="cancel">Cancel their request</option>
    </select>
  );
}
/** Everyone by car as plain lists: what the picture says, for reading, tabbing and tapping. */
export function Roster({ board, tint }: { board: BoardView; tint: (index: number) => string }) {
  const row = (person: Person) => <li key={person.id}><button type="button" className="who" aria-pressed={board.picked === person.id} onClick={() => board.pick(person.id)}><strong>{person.name}</strong><span>{person.zone}</span></button><MoveMenu board={board} person={person} /></li>;
  return (
    <section className="roster" aria-label="Everyone, by car">
      {board.waiting.length > 0 && <div className="wait"><h2>Waiting for a seat</h2><ul>{board.waiting.map(row)}</ul></div>}
      {board.cars.map(car => <div key={car.id} style={{ '--car': tint(car.index) } as CSSProperties}><h2>{car.name}</h2><p>{carLine(car)}</p><ul>{car.riders.map(row)}</ul><PlaceHere board={board} car={car} /></div>)}
    </section>
  );
}
export const carLine = (car: Car) => `From ${car.home || 'no location yet'}. ${car.free ? `${car.free} of ${car.seats} seats free.` : car.riders.length > car.seats ? `${car.riders.length - car.seats} over capacity.` : 'Full.'}`;
/** Shown on a car while someone is picked up. */
export function PlaceHere({ board, car }: { board: BoardView; car: Car }) {
  if (!board.picked || car.riders.some(rider => rider.id === board.picked)) return null;
  const person = [...board.waiting, ...board.cars.flatMap(entry => entry.riders)].find(entry => entry.id === board.picked);
  return person ? <button type="button" className="act place" onClick={() => board.move(person.id, car.id)}>{`Seat ${person.first} with ${car.first}`}</button> : null;
}

/** Drivers, extra riders and the Discord jobs: needed weekly, not constantly, so they live behind one button. */
export function MoreTools({ board, label = 'Drivers and more' }: { board: BoardView; label?: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  return (
    <>
      <button type="button" className="act more" onClick={() => dialog.current?.showModal()}>{label}</button>
      <dialog ref={dialog} className="tools" aria-label={label} onClick={event => { if (event.target === dialog.current) dialog.current.close(); }}>
        <div className="tools-body">
          <header><h2>Who can drive?</h2><button type="button" className="close" onClick={() => dialog.current?.close()}>Close</button></header>
          <ul>{board.drivers.map(driver => <li key={driver.id}><span><strong>{driver.name}</strong> {`${driver.seats} seats, from ${driver.home || 'no location yet'}`}</span><button type="button" role="switch" aria-checked={driver.available} aria-label={`${driver.name} can drive this Sunday`} disabled={!!board.busy} onClick={() => board.setDriver(driver.id, !driver.available)}><i /></button></li>)}</ul>
          <h2>Add a rider</h2>
          <select aria-label="Add a rider" value="" disabled={!!board.busy} onChange={event => { if (event.target.value) board.add(event.target.value); }}><option value="">Choose a member</option>{board.idle.map(member => <option key={member.id} value={member.id}>{`${member.name}, ${member.zone}`}</option>)}</select>
          <h2>Other jobs</h2>
          <div className="tools-acts">{[board.actions.ask, board.actions.post, board.actions.sync, board.actions.clear, board.actions.export].map(action => <Act key={action.key} action={action} />)}</div>
        </div>
      </dialog>
    </>
  );
}

export const startLine = (trip: TripView) => `${trip.state === 'driving' ? 'You start' : `${trip.driver.split(' ')[0]} starts`} at ${trip.start || 'home'}`;
/** Ask, cancel, or offer to drive: whichever the trip allows. */
export function TripActions({ trip }: { trip: TripView }) {
  return (
    <div className="trip-acts">
      {trip.canAsk && trip.state !== 'driving' && <button type="button" className="act main" disabled={trip.busy} onClick={trip.ask}>Ask for a ride</button>}
      {trip.canCancel && <button type="button" className="act" disabled={trip.busy} onClick={trip.cancel}>Cancel my ride</button>}
      {trip.drive?.active && !trip.canCancel && <button type="button" className={`act ${trip.state === 'driving' ? '' : 'alt'}`} disabled={trip.busy} onClick={() => trip.drive_(!trip.drive!.available)}>{trip.drive.available ? 'I can’t drive this Sunday' : 'I can drive'}</button>}
    </div>
  );
}

/** Exploration chrome: step between designs without going back to the gallery. Not part of any design. */
export function Switcher({ id }: { id: string }) {
  const { screen, churchId, session } = useApp();
  if (new URLSearchParams(location.search).has('bare')) return null;
  const at = DESIGNS.findIndex(design => design.id === id); const step = (by: number) => DESIGNS[(at + by + DESIGNS.length) % DESIGNS.length];
  const path = (to: string) => `/${to}/${session.user ? screen : 'login'}${screen === 'board' ? `/${churchId}` : ''}`;
  return <aside className="switcher" aria-label="Compare designs"><a href={path(step(-1).id)} aria-label={`Previous: ${step(-1).name}`}>‹</a><a href="/">{DESIGNS[at].name}</a><a href={path(step(1).id)} aria-label={`Next: ${step(1).name}`}>›</a></aside>;
}
