import { useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import { DndContext, DragOverlay, KeyboardSensor, PointerSensor, TouchSensor, pointerWithin, useDraggable, useDroppable, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { AnimatePresence, LayoutGroup, motion } from 'motion/react';
import { api, type Week, type WeekDriver, type WeekMember } from './api';
import { CountUp, Seat, rise, spring } from './fx';
import { RouteMap } from './map';
import { useApp } from './app';
import { Avatar, HighlightGroup, Link, Loading, Toggle, colorAt, downloadCsv, go, prettyDate, useAction, useLoad, useToast } from './ui';
import { PeoplePage } from './admin-people';
import { AccessPage, AutomationsPage, DataPage, HistoryPage, ServicesPage, SettingsPage, ZonesPage } from './admin-config';

export function AdminArea({ path }: { path: string }) {
  const { session } = useApp();
  const user = session.user!; const isSuper = user.role === 'SUPER_ADMIN';
  const churches = session.churches.filter(church => isSuper || user.adminChurches.includes(church.churchId));
  const [, , scope, id, sub] = path.split('/');
  const churchId = scope === 'c' && churches.some(church => church.churchId === id) ? id : churches[0]?.churchId;
  const church = churches.find(entry => entry.churchId === churchId);
  let screen;
  if (scope === 'c' && church) screen = sub === 'people' ? <PeoplePage churchId={church.churchId} /> : sub === 'settings' ? <SettingsPage churchId={church.churchId} /> : sub === 'history' ? <HistoryPage churchId={church.churchId} /> : <WeekPage churchId={church.churchId} />;
  else if (scope === 'automations') screen = <AutomationsPage churches={churches} />;
  else if (scope === 'zones' && isSuper) screen = <ZonesPage />;
  else if (scope === 'access' && isSuper) screen = <AccessPage />;
  else if (scope === 'data' && isSuper) screen = <DataPage />;
  else if (scope === 'services' && isSuper) screen = <ServicesPage />;
  else screen = <Overview />;
  const base = `/admin/c/${churchId}`;
  return (
    <div className="page admin">
      <aside className="side noprint" aria-label="Admin">
        <HighlightGroup name="side">
        <Link to="/admin" on={path === '/admin'}>◎ All churches</Link>
        {church && <>
          <div className="label">{churches.length > 1 ? <select className="input" style={{ padding: '4px 8px', textTransform: 'none', letterSpacing: 0 }} aria-label="Church" value={churchId} onChange={event => go(`/admin/c/${event.target.value}${sub ? `/${sub}` : ''}`)}>{churches.map(entry => <option key={entry.churchId} value={entry.churchId}>{entry.churchName}</option>)}</select> : church.churchName}</div>
          <Link to={base} on={path === base}>🗓 This week</Link>
          <Link to={`${base}/people`} on={path === `${base}/people`}>👥 People</Link>
          <Link to={`${base}/history`} on={path === `${base}/history`}>📈 History</Link>
          <Link to={`${base}/settings`} on={path === `${base}/settings`}>⚙ Settings</Link>
        </>}
        <div className="label">Everything</div>
        <Link to="/admin/automations" on={scope === 'automations'}>⏱ Schedules</Link>
        {isSuper && <>
          <Link to="/admin/zones" on={scope === 'zones'}>📍 Pickup locations</Link>
          <Link to="/admin/access" on={scope === 'access'}>🔑 Access</Link>
          <Link to="/admin/data" on={scope === 'data'}>▦ Sheet data</Link>
          <Link to="/admin/services" on={scope === 'services'}>🔌 Services</Link>
        </>}
        </HighlightGroup>
      </aside>
      <main className="stack" style={{ gap: 22, minWidth: 0 }}>{screen}</main>
    </div>
  );
}

interface OverviewChurch { churchId: string; churchName: string; week: string; published: boolean; riders: number; drivers: number; seats: number; seated: number; unseated: number; planned: boolean }
function Overview() {
  const state = useLoad(() => api<{ churches: OverviewChurch[] }>('/admin/overview'), []);
  return (
    <>
      <header><p className="eyebrow">Admin</p><h1>This Sunday</h1></header>
      <Loading state={state}>
        <div className="grid two">
          {state.data?.churches.map((church, i) => {
            const short = church.riders - church.seats;
            const [tone, label] = church.published ? ['ok', 'Published'] : church.unseated ? ['bad', `${church.unseated} not seated`] : church.planned ? ['info', 'Matched'] : short > 0 ? ['warn', `${short} seat${short === 1 ? '' : 's'} short`] : ['quiet', 'Collecting requests'];
            return (
              <motion.div key={church.churchId} variants={rise} initial="hidden" animate="show" transition={{ ...spring, delay: i * 0.07 }}><Link to={`/admin/c/${church.churchId}`} className={`card click stack ${['tint-sun', 'tint-lilac', 'tint-mint', 'tint-sky'][i % 4]}`}>
                <div className="row between"><h2>{church.churchName}</h2><span className={`pill ${tone}`}>{label}</span></div>
                <p className="muted">{church.week ? prettyDate(church.week) : 'Timezone needs fixing in Settings'}</p>
                <div className="grid stats">
                  <div className="stat"><CountUp className="num" value={church.riders} /><span>Riders</span></div>
                  <div className="stat"><CountUp className="num" value={church.drivers} /><span>Drivers</span></div>
                  <div className="stat"><CountUp className="num" value={church.seats} /><span>Seats</span></div>
                </div>
              </Link></motion.div>
            );
          })}
        </div>
        {state.data && !state.data.churches.length && <div className="card flat">You do not manage any churches yet. Ask a super-admin to add you.</div>}
      </Loading>
    </>
  );
}

function WeekPage({ churchId }: { churchId: string }) {
  const state = useLoad(() => api<Week>(`/admin/church/${churchId}/week`), [churchId]);
  return <Loading state={state}>{state.data && <WeekBoard week={state.data} reload={state.reload} />}</Loading>;
}

function WeekBoard({ week, reload }: { week: Week; reload: () => Promise<void> }) {
  const { busy, run } = useAction(); const toast = useToast(); const { session } = useApp();
  const canNotify = session.config.canNotify;
  const [focus, setFocus] = useState(''); const [adding, setAdding] = useState('');
  const base = `/admin/church/${week.church.churchId}`;
  const act = (key: string, path: string, body: unknown, done?: string | ((result: any) => string)) => run(key, async () => { const result = await api(`${base}${path}`, body); await reload(); if (typeof done === 'function') toast(done(result)); }, typeof done === 'string' ? done : undefined);

  const model = useMemo(() => {
    const members = new Map(week.members.map(member => [member.memberId, member]));
    const open = week.requests.filter(request => request.status === 'PENDING');
    const rowOf = new Map(week.assignments.map(row => [row.memberId, row]));
    const seatedIn = (driverId: string) => week.assignments.filter(row => row.status === 'ASSIGNED' && row.driverId === driverId).sort((a, b) => a.stop - b.stop);
    const cars = week.drivers.filter(driver => driver.active && (driver.available || seatedIn(driver.driverId).length)).map((driver, i) => ({ driver, color: colorAt(i), riders: seatedIn(driver.driverId) }));
    const waiting = open.filter(request => rowOf.get(request.memberId)?.status !== 'ASSIGNED').map(request => ({ member: members.get(request.memberId), memberId: request.memberId, reason: rowOf.get(request.memberId)?.reason ?? '', source: request.source }));
    const seats = cars.filter(car => !car.driver.pending).reduce((sum, car) => sum + car.driver.seats, 0);
    const waitingByZone: Record<string, number> = {};
    for (const entry of waiting) if (entry.member?.zone) waitingByZone[entry.member.zone] = (waitingByZone[entry.member.zone] ?? 0) + 1;
    return { members, open, cars, waiting, seats, waitingByZone, seated: open.length - waiting.length, planned: week.assignments.length > 0, sourceOf: new Map(open.map(request => [request.memberId, request.source])) };
  }, [week]);
  const { members, cars, waiting } = model;
  const unnotified = week.assignments.filter(row => !row.notified).length;
  const status: [string, string] = !week.timezoneValid ? ['bad', 'This church has no valid timezone, so Chariot cannot tell which Sunday is next. Fix it in Settings.']
    : week.published ? ['ok', 'Published. Riders and drivers can see their result, and new requests are closed.']
    : model.planned && waiting.length ? ['bad', `${waiting.length} rider${waiting.length === 1 ? ' is' : 's are'} not seated. Drag them into a car, free up a driver, then publish.`]
    : model.planned ? ['ok', 'Everyone is seated. Publish when you are happy with the cars.']
    : model.open.length ? ['info', 'Requests are coming in. Run matching when you are ready.'] : ['info', 'No ride requests yet this week.'];

  const move = (memberId: string, driverId: string) => act('move', '/assign/move', { memberId, driverId });
  const cancel = (memberId: string) => act('move', '/request', { memberId, wanted: false }, 'Request cancelled.');
  const [dragging, setDragging] = useState('');
  // dnd-kit: a small drag distance before pickup so taps and the Move menu still work; arrow keys move riders too.
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }), useSensor(TouchSensor, { activationConstraint: { delay: 120, tolerance: 6 } }), useSensor(KeyboardSensor));
  const onDragEnd = (event: DragEndEvent) => {
    setDragging('');
    const memberId = String(event.active.id); const target = event.over?.id;
    if (target === undefined) return;
    const from = week.assignments.find(row => row.memberId === memberId && row.status === 'ASSIGNED')?.driverId ?? '';
    const to = target === 'waiting' ? '' : String(target);
    if (from !== to) void move(memberId, to);
  };
  const riderProps = { members, cars, busy, sourceOf: model.sourceOf, move, cancel };
  const manifest = () => downloadCsv(`chariot-${week.church.churchId}-${week.week}.csv`, [
    ['Week', 'Church', 'Status', 'Driver', 'Seats', 'Stop', 'Rider', 'Phone', 'Pickup', 'Preferences', 'Reason'],
    ...cars.flatMap(car => car.riders.map(row => { const member = members.get(row.memberId); return [week.week, week.church.churchName, 'ASSIGNED', car.driver.name, car.driver.seats, row.stop, member?.name ?? '', member?.phone ?? '', member?.zone ?? '', member?.preferences ?? '', '']; })),
    ...waiting.map(entry => [week.week, week.church.churchName, 'UNASSIGNED', '', '', '', entry.member?.name ?? '', entry.member?.phone ?? '', entry.member?.zone ?? '', entry.member?.preferences ?? '', entry.reason]),
  ]);
  const withoutRequest = week.members.filter(member => !member.pending && !model.open.some(request => request.memberId === member.memberId));

  return (
    <>
      <header className="row between">
        <div><p className="eyebrow">{week.church.churchName}</p><h1>{week.week ? prettyDate(week.week, { weekday: 'short', month: 'long', day: 'numeric' }) : 'This week'}</h1></div>
        <div className="row noprint">
          <button className="btn" onClick={manifest}>Export CSV</button>
          <button className="btn" onClick={() => window.print()}>Print</button>
        </div>
      </header>
      <div role="status"><AnimatePresence mode="wait" initial={false}><motion.div key={status[1]} className={`banner ${status[0]}`} initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 6 }} transition={{ duration: 0.2 }}>{status[1]}</motion.div></AnimatePresence></div>
      <div className="grid stats">
        <div className="stat"><CountUp className="num" value={model.open.length} /><span>Riders</span></div>
        <div className="stat"><CountUp className="num" value={cars.length} /><span>Cars</span></div>
        <div className="stat"><CountUp className="num" value={model.seats} /><span>Seats</span></div>
        <div className="stat"><CountUp className="num" value={model.seated} /><span>Seated</span></div>
        <div className="stat" style={waiting.length && model.planned ? { background: 'var(--coral)', color: '#0b1f4b' } : undefined}><CountUp className="num" value={waiting.length} /><span style={waiting.length && model.planned ? { color: '#0b1f4b' } : undefined}>Waiting</span></div>
      </div>
      <div className="card flat row noprint">
        <button className="btn primary" disabled={!!busy || week.published || !week.timezoneValid} onClick={() => void act('run', '/assign/run', {}, 'Matching done.')}>{busy === 'run' ? 'Matching…' : model.planned ? 'Match new riders' : 'Run matching'}</button>
        <button className="btn" disabled={!!busy || week.published || !model.planned} onClick={() => { if (confirm('Clear every car for this Sunday and start over? Ride requests are kept.')) void act('reset', '/assign/reset', {}, 'Cars cleared.'); }}>Start over</button>
        <button className={`btn ${week.published ? '' : 'mint'}`} disabled={!!busy || !week.timezoneValid} onClick={() => void act('publish', '/publish', { published: !week.published }, week.published ? 'Reopened for changes.' : 'Published.')}>{week.published ? 'Reopen week' : 'Publish'}</button>
        <button className="btn" disabled={!!busy || !canNotify || !unnotified} title={canNotify ? 'Each person gets a text or a Discord DM, whichever they chose' : 'Neither SMS nor Discord is connected'} onClick={() => void act('notify', '/notify', {}, result => `Sent ${result.sent} message${result.sent === 1 ? '' : 's'}${result.failed ? `; ${result.failed} could not be delivered and will be retried next time` : ''}.`)}>Send results{unnotified ? ` (${unnotified})` : ''}</button>
        <button className="btn" disabled={!!busy || !canNotify || week.published} title="Asks every driver who has not answered yet, by text or Discord DM" onClick={() => void act('ask', '/ask-drivers', {}, result => result.sent || result.failed ? `Asked ${result.sent} driver${result.sent === 1 ? '' : 's'}${result.failed ? `; ${result.failed} could not be reached` : ''}.` : 'Every driver has already answered or been asked this week.')}>Message drivers</button>
        <span className="grow" />
        <span className="small muted">Discord{week.discord.connected ? '' : ' (not connected)'}:</span>
        <button className="btn small" disabled={!!busy || !week.discord.connected} onClick={() => { if (week.discord.postLive ? true : confirm('Post this week’s ride request in the rides channel now?')) void act('discord', '/discord', { action: 'post' }, week.discord.postLive ? 'This week’s post is already live.' : 'Posted.'); }}>{week.discord.postLive ? '✓ Ride post live' : 'Post ride request'}</button>
        <button className="btn small" disabled={!!busy || !week.discord.connected} onClick={() => { if (week.discord.askLive ? true : confirm('Post the driver ask in the driver channel now?')) void act('discord', '/discord', { action: 'ask-drivers' }, week.discord.askLive ? 'The driver ask is already live.' : 'Posted.'); }}>{week.discord.askLive ? '✓ Driver ask live' : 'Ask drivers'}</button>
        <button className="btn small" disabled={!!busy || !week.discord.connected} onClick={() => void act('discord', '/discord', { action: 'sync' }, 'Reactions synced.')}>Sync reactions</button>
      </div>

      <LayoutGroup>
      <DndContext sensors={sensors} collisionDetection={pointerWithin} onDragStart={event => setDragging(String(event.active.id))} onDragCancel={() => setDragging('')} onDragEnd={onDragEnd}>
      <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', alignItems: 'start' }}>
        <section className="stack">
          <RouteMap zones={week.zones} focus={focus} waiting={model.waitingByZone} cars={cars.filter(car => car.riders.length).map(car => ({ id: car.driver.driverId, name: car.driver.name, color: car.color, route: [car.driver.homeZone, ...car.riders.map(row => members.get(row.memberId)?.zone ?? '')].filter(Boolean) }))} />
          <Zone id="waiting" className="card flat stack tight">
            <div className="row between"><h3>Waiting for a seat</h3><span className="pill">{waiting.length}</span></div>
            {waiting.map(entry => <Rider key={entry.memberId} {...riderProps} memberId={entry.memberId} reason={entry.reason} />)}
            {!waiting.length && <div className="drop">{model.open.length ? 'Everyone has a seat.' : 'Nobody has asked for a ride yet.'}</div>}
            <div className="row noprint">
              <select className="input grow" aria-label="Add a ride request for a member" value={adding} onChange={event => setAdding(event.target.value)}><option value="">Add a rider by hand…</option>{withoutRequest.map(member => <option key={member.memberId} value={member.memberId}>{member.name} — {member.zone}</option>)}</select>
              <button className="btn small" disabled={!adding || !!busy} onClick={() => void act('add', '/request', { memberId: adding, wanted: true }, 'Ride request added.').then(() => setAdding(''))}>Add</button>
            </div>
          </Zone>
        </section>
        <section className="stack">
          <div className="row between"><h2>Cars</h2><span className="small muted">Drag riders, or focus one and use arrow keys</span></div>
          {cars.map(car => <Car key={car.driver.driverId} driver={car.driver} color={car.color} riders={car.riders} members={members} onFocus={setFocus} riderProps={riderProps} />)}
          {!cars.length && <div className="card flat">No drivers have said yes for this Sunday. Switch one on below, or ask drivers on Discord.</div>}
          <div className="card flat stack tight noprint">
            <h3>Drivers</h3>
            {week.drivers.filter(driver => driver.active).map(driver => (
              <div key={driver.driverId} className="row">
                <Avatar name={driver.name || '?'} />
                <div className="grow"><strong>{driver.name || 'Unfinished sign-up'}</strong>{driver.pending && <span className="pill warn" style={{ marginLeft: 6 }}>seats unconfirmed</span>}<div className="small muted">{driver.seats} seats · {driver.homeZone || 'no home location'}</div></div>
                <Toggle label={`${driver.name} can drive this Sunday`} on={driver.available} disabled={!!busy} onChange={available => void act('driver', `/driver/${driver.driverId}`, { available })} />
              </div>
            ))}
            {!week.drivers.length && <p className="small muted">No drivers yet. Add one on the People page.</p>}
          </div>
        </section>
      </div>
      <DragOverlay dropAnimation={{ duration: 220, easing: 'cubic-bezier(.2,1.4,.4,1)' }}>{dragging ? <RiderFace member={members.get(dragging)} lifted /> : null}</DragOverlay>
      </DndContext>
      </LayoutGroup>
    </>
  );
}

type RiderProps = { members: Map<string, WeekMember>; cars: { driver: WeekDriver }[]; busy: string; sourceOf: Map<string, string>; move: (memberId: string, driverId: string) => unknown; cancel: (memberId: string) => unknown };
function RiderFace({ member, stop, lifted }: { member?: WeekMember; stop?: number; lifted?: boolean }) {
  return (
    <div className={`rider${lifted ? ' lifted' : ''}`}>
      {stop ? <span className="stop">{stop}</span> : <Avatar name={member?.name || '?'} />}
      <div className="grow"><strong>{member?.name || 'Unfinished sign-up'}</strong><div className="small muted">{member?.zone || 'No pickup location'}</div></div>
    </div>
  );
}
/** A rider card you can pick up (dnd-kit useDraggable). The Move menu stays for anyone who prefers it. */
function Rider({ memberId, stop, reason, members, cars, busy, sourceOf, move, cancel }: RiderProps & { memberId: string; stop?: number; reason?: string }) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: memberId });
  const member = members.get(memberId);
  return (
    <motion.div layoutId={`rider-${memberId}`} transition={spring}>
    <div ref={setNodeRef} {...listeners} {...attributes} className={`rider${isDragging ? ' ghost' : ''}`}>
      {stop ? <span className="stop">{stop}</span> : <Avatar name={member?.name || '?'} />}
      <div className="grow"><strong>{member?.name || 'Unfinished sign-up'}</strong>{sourceOf.get(memberId) === 'web' && <span className="pill quiet" style={{ marginLeft: 6 }}>web</span>}<div className="small muted">{member?.zone || 'No pickup location'}{reason ? ` · ${reason}` : ''}</div></div>
      <select aria-label={`Move ${member?.name ?? 'rider'}`} value="" disabled={busy === 'move'} onPointerDown={event => event.stopPropagation()} onKeyDown={event => event.stopPropagation()} onChange={event => { if (event.target.value) void (event.target.value === 'cancel' ? cancel(memberId) : move(memberId, event.target.value === 'none' ? '' : event.target.value)); }}>
        <option value="">Move…</option>
        {cars.map(car => <option key={car.driver.driverId} value={car.driver.driverId}>{car.driver.name || 'Driver'}</option>)}
        {stop ? <option value="none">Take out of car</option> : null}
        <option value="cancel">Cancel request</option>
      </select>
    </div>
    </motion.div>
  );
}
/** A place riders can be dropped (dnd-kit useDroppable). */
function Zone({ id, className, children, style }: { id: string; className: string; children: ReactNode; style?: CSSProperties }) {
  const { setNodeRef, isOver, active } = useDroppable({ id });
  return <div ref={setNodeRef} style={style} className={`${className}${active ? ' droppable' : ''}${isOver ? ' over' : ''}`}>{children}</div>;
}

function Car({ driver, color, riders, members, onFocus, riderProps }: {
  driver: WeekDriver; color: string; riders: Week['assignments']; members: Map<string, WeekMember>; onFocus: (id: string) => void; riderProps: RiderProps;
}) {
  const used = riders.length; const size = Math.max(driver.seats, used);
  return (
    <motion.div layout transition={spring} initial={{ opacity: 0, x: 24 }} animate={{ opacity: 1, x: 0 }} onMouseEnter={() => onFocus(driver.driverId)} onMouseLeave={() => onFocus('')}>
    <Zone id={driver.driverId} className="car">
      <header style={{ background: color, color: '#0b1f4b' }}>
        <strong className="grow">{driver.name || 'Driver'}</strong>
        <span className="small" style={{ fontWeight: 700 }}>{driver.homeZone}</span>
        <span className="seats" role="img" aria-label={`${used} of ${driver.seats} seats used`}>{Array.from({ length: size }, (_, i) => <Seat key={i} index={i} state={i < used ? (i >= driver.seats ? 'over' : 'full') : ''} />)}</span>
      </header>
      <div className="body">
        {riders.map(row => <Rider key={row.memberId} {...riderProps} memberId={row.memberId} stop={row.stop} />)}
        {!riders.length && <div className="drop">Drop a rider here</div>}
        {used > driver.seats && <div className="small" style={{ color: 'var(--bad)', fontWeight: 700 }}>Over capacity by {used - driver.seats}.</div>}
        {driver.pending && <div className="small muted">Seats are a guess until this driver confirms; matching skips them.</div>}
        {riders.some(row => !members.get(row.memberId)) && <div className="small muted">A rider here is missing from Members.</div>}
      </div>
    </Zone>
    </motion.div>
  );
}
