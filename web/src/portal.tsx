import { useState, type FormEvent } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { api, type Portal, type PortalChurch, type ZonePoint } from './api';
import { rise, spring } from './fx';
import { RouteMap } from './map';
import { useApp } from './app';
import { Avatar, Field, Loading, Modal, Toggle, message, ordinal, prettyDate, prettyPhone, useAction, useLoad, useToast } from './ui';

const RIDE_PILL: Record<string, [string, string]> = { PENDING: ['warn', 'Requested'], ASSIGNED: ['ok', 'Ride confirmed'], UNASSIGNED: ['bad', 'Not seated yet'], CANCELLED: ['quiet', 'Cancelled'] };

export function PortalHome() {
  const { session } = useApp();
  const state = useLoad(() => api<Portal>('/portal'), []);
  const data = state.data;
  return (
    <main className="page">
      <Loading state={state}>
        {data && !data.profile ? <ProfileSetup onDone={state.reload} /> : data && (() => {
          const mine = data.churches.filter(church => church.joined || church.driver);
          const others = data.churches.filter(church => !church.joined && !church.driver);
          const sunday = (mine[0] ?? data.churches[0])?.week;
          return (
            <div className="stack" style={{ gap: 26 }}>
              <header className="stack tight">
                <p className="eyebrow">Hi {session.user!.name.split(' ')[0]} — this Sunday</p>
                <h1>{sunday ? prettyDate(sunday, { month: 'long', day: 'numeric' }) : 'Your rides'}</h1>
              </header>
              <motion.div className="grid two" initial="hidden" animate="show" transition={{ staggerChildren: 0.08 }}>{mine.map(church => <ChurchCard key={church.churchId} church={church} zones={data.zones} reload={state.reload} />)}</motion.div>
              {others.length > 0 && (
                <section className="stack">
                  <h2>Other churches</h2>
                  <div className="grid three">{others.map(church => <JoinCard key={church.churchId} church={church} reload={state.reload} />)}</div>
                </section>
              )}
            </div>
          );
        })()}
      </Loading>
    </main>
  );
}

function ChurchCard({ church, zones, reload }: { church: PortalChurch; zones: ZonePoint[]; reload: () => Promise<void> }) {
  const { busy, run } = useAction();
  const [offering, setOffering] = useState(false);
  const ride = church.ride; const driver = church.driver;
  const setRide = (wanted: boolean) => run('ride', async () => { await api(`/portal/church/${church.churchId}/ride`, { wanted }); await reload(); }, wanted ? 'You are on the list for Sunday.' : 'Your ride is cancelled.');
  const active = ride && ride.status !== 'CANCELLED';
  const tint = ride?.status === 'ASSIGNED' ? 'tint-mint' : ride?.status === 'UNASSIGNED' ? 'tint-coral' : ride?.status === 'PENDING' ? 'tint-sun' : '';
  return (
    <motion.article layout transition={spring} variants={rise} className={`card stack ${tint}`}>
      <div className="row between">
        <h2>{church.churchName}</h2>
        <AnimatePresence mode="wait" initial={false}><motion.span key={ride?.status ?? 'none'} initial={{ scale: 0.4, opacity: 0, rotate: -8 }} animate={{ scale: 1, opacity: 1, rotate: 0 }} exit={{ scale: 0.6, opacity: 0 }} transition={spring}>{ride ? <span className={`pill ${RIDE_PILL[ride.status][0]}`}>{RIDE_PILL[ride.status][1]}</span> : <span className="pill quiet">No ride requested</span>}</motion.span></AnimatePresence>
      </div>
      <AnimatePresence mode="popLayout" initial={false}><motion.div key={ride?.status ?? 'none'} className="stack" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -10 }} transition={{ duration: 0.22 }}>
      {ride?.status === 'ASSIGNED' && <>
        <div className="row"><Avatar name={ride.driverName || 'Driver'} /><div><div className="eyebrow">Your driver</div><h3 style={{ fontSize: '1.5rem' }}>{ride.driverName || 'Your driver'}</h3></div></div>
        <p>You are the <strong>{ordinal(ride.stop ?? 1)} of {ride.stops} pickup{ride.stops === 1 ? '' : 's'}</strong>, at <strong>{church.pickup || 'your pickup location'}</strong>.</p>
        {ride.route && ride.route.length > 1 && <RouteMap zones={zones} cars={[{ id: 'mine', name: ride.driverName ?? 'Driver', route: ride.route }]} waiting={church.pickup ? { [church.pickup]: 1 } : {}} height={240} />}
      </>}
      {ride?.status === 'PENDING' && <p>{church.published ? 'This week is already matched. An admin will place you by hand.' : <>You are on the list. Riders and drivers are matched on Saturday, and your driver will show up here. Pickup: <strong>{church.pickup || 'not set'}</strong>.</>}</p>}
      {ride?.status === 'UNASSIGNED' && <div className="banner bad" role="status">We could not seat you yet. {ride.reason} Your church admin can see this and will follow up.</div>}
      {ride?.status === 'CANCELLED' && <p>You cancelled this week's ride. Changed your mind?</p>}
      {!ride && <p>{church.published ? 'Rides for this Sunday are already matched. Ask your church admin if you still need one.' : 'Need a ride this Sunday? One tap and you are on the list.'}</p>}
      </motion.div></AnimatePresence>
      <div className="row">
        {active
          ? <button className="btn danger" disabled={busy === 'ride'} onClick={() => { if (confirm('Cancel your ride for this Sunday?')) void setRide(false); }}>Cancel my ride</button>
          : <motion.button whileHover={{ scale: 1.03 }} whileTap={{ scale: 0.93, rotate: -1 }} className="btn primary big" disabled={busy === 'ride' || (church.published && !ride)} onClick={() => void setRide(true)}>{ride ? 'Request a ride again' : 'I need a ride'}</motion.button>}
      </div>
      <hr style={{ border: 0, borderTop: '2px dashed var(--line)', opacity: 0.25, width: '100%' }} />
      {driver ? (
        <div className="stack tight">
          <div className="row between">
            <div><strong>Driving this Sunday?</strong><div className="small muted">{driver.seats} seat{driver.seats === 1 ? '' : 's'} from {driver.homeZone || 'your pickup location'}</div></div>
            <Toggle label="I can drive this Sunday" on={driver.available} disabled={busy === 'drive' || !driver.active} onChange={available => void run('drive', async () => { await api(`/portal/church/${church.churchId}/driver`, { available }); await reload(); }, available ? 'Thank you! You are down to drive.' : 'Marked as not driving this week.')} />
          </div>
          {!driver.active && <p className="small">Your driver access for this church is turned off. Ask an admin.</p>}
          {driver.pending && <div className="banner warn">Confirm how many seats you have so riders can be matched to you. <button className="btn small" onClick={() => setOffering(true)}>Set my seats</button></div>}
          {driver.passengers && (driver.passengers.length ? <>
            <div className="eyebrow">Your riders, in pickup order</div>
            {driver.passengers.map((rider, i) => <motion.div initial={{ opacity: 0, x: -14 }} animate={{ opacity: 1, x: 0 }} transition={{ ...spring, delay: i * 0.08 }} key={rider.stop} className="rider" style={{ cursor: 'default' }}><span className="stop">{rider.stop}</span><div className="grow"><strong>{rider.name}</strong><div className="small muted">{rider.zone}{rider.phone ? ` · ${rider.phone}` : ''}</div>{rider.preferences && <div className="small">“{rider.preferences}”</div>}</div></motion.div>)}
            {driver.route.length > 1 && <RouteMap zones={zones} cars={[{ id: 'me', name: 'You', route: driver.route }]} height={240} />}
          </> : driver.available ? <p className="small">No riders needed your seats this week. Thank you for offering!</p> : null)}
          <button className="btn ghost small" style={{ justifySelf: 'start' }} onClick={() => setOffering(true)}>Change seats</button>
        </div>
      ) : <div className="row between"><span className="small muted">Have a car? Offer seats on the Sundays you are free.</span><button className="btn small" onClick={() => setOffering(true)}>I can drive</button></div>}
      {offering && <SeatsModal church={church} onClose={() => setOffering(false)} reload={reload} />}
    </motion.article>
  );
}

function SeatsModal({ church, onClose, reload }: { church: PortalChurch; onClose: () => void; reload: () => Promise<void> }) {
  const { session } = useApp(); const toast = useToast();
  const [seats, setSeats] = useState(String(church.driver?.seats || 4)); const [homeZone, setHomeZone] = useState(church.driver?.homeZone || church.pickup || '');
  const [busy, setBusy] = useState(false);
  const save = async (event: FormEvent) => {
    event.preventDefault(); setBusy(true);
    try { await api(`/portal/church/${church.churchId}/driver`, { seats, homeZone }); await reload(); toast('Saved. Flip the switch on the weeks you can drive.'); onClose(); }
    catch (error) { toast(message(error), true); } finally { setBusy(false); }
  };
  return (
    <Modal title={`Drive for ${church.churchName}`} onClose={onClose}>
      <form className="stack" onSubmit={save}>
        <Field label="Seats you can offer" hint="Not counting you."><input className="input" type="number" min={1} max={20} required value={seats} onChange={event => setSeats(event.target.value)} /></Field>
        <Field label="Where you drive from"><select className="input" required value={homeZone} onChange={event => setHomeZone(event.target.value)}><option value="">Choose a location</option>{session.zones.map(zone => <option key={zone}>{zone}</option>)}</select></Field>
        <button className="btn primary" disabled={busy}>Save</button>
      </form>
    </Modal>
  );
}

function JoinCard({ church, reload }: { church: PortalChurch; reload: () => Promise<void> }) {
  const { busy, run } = useAction();
  return (
    <article className="card flat stack tight">
      <h3>{church.churchName}</h3>
      <p className="small muted">Your profile and pickup location carry over.</p>
      <button className="btn small" style={{ justifySelf: 'start' }} disabled={!!busy} onClick={() => void run('join', async () => { await api(`/portal/church/${church.churchId}/join`, {}); await reload(); }, `You can now request rides to ${church.churchName}.`)}>Add this church</button>
    </article>
  );
}

function ProfileSetup({ onDone }: { onDone: () => Promise<void> }) {
  const { session } = useApp(); const toast = useToast();
  const [values, setValues] = useState({ name: session.user!.name, churchId: session.churches[0]?.churchId ?? '', zone: '', preferences: '' });
  const [busy, setBusy] = useState(false);
  const save = async (event: FormEvent) => { event.preventDefault(); setBusy(true); try { await api('/portal/profile', values); await onDone(); } catch (error) { toast(message(error), true); } finally { setBusy(false); } };
  return (
    <div className="card stack" style={{ maxWidth: 560, margin: '0 auto' }}>
      <div><p className="eyebrow">Almost there</p><h2>Finish your profile</h2></div>
      <p>Riders and drivers are matched by pickup location, so we need yours.</p>
      <form className="stack" onSubmit={save}>
        <Field label="Full name"><input className="input" required maxLength={100} value={values.name} onChange={event => setValues({ ...values, name: event.target.value })} /></Field>
        <Field label="Church"><select className="input" required value={values.churchId} onChange={event => setValues({ ...values, churchId: event.target.value })}>{session.churches.map(church => <option key={church.churchId} value={church.churchId}>{church.churchName}</option>)}</select></Field>
        <Field label="Pickup location"><select className="input" required value={values.zone} onChange={event => setValues({ ...values, zone: event.target.value })}><option value="">Choose a location</option>{session.zones.map(zone => <option key={zone}>{zone}</option>)}</select></Field>
        <button className="btn primary" disabled={busy}>Save and continue</button>
      </form>
    </div>
  );
}

export function PortalHistory() {
  const state = useLoad(() => api<Portal>('/portal'), []);
  return (
    <main className="page narrow stack">
      <h1>Past rides</h1>
      <Loading state={state}>
        {state.data && (state.data.history.length ? (
          <div className="tablewrap"><table>
            <thead><tr><th>Sunday</th><th>Church</th><th>Result</th><th>Driver</th></tr></thead>
            <tbody>{state.data.history.map((entry, i) => <tr key={i}><td>{prettyDate(entry.week, { year: 'numeric', month: 'short', day: 'numeric' })}</td><td>{entry.churchName}</td><td><span className={`pill ${entry.status === 'ASSIGNED' ? 'ok' : entry.status === 'UNASSIGNED' ? 'bad' : 'quiet'}`}>{entry.status === 'ASSIGNED' ? 'Rode' : entry.status === 'UNASSIGNED' ? 'Not seated' : entry.status === 'CANCELLED' ? 'Cancelled' : 'Requested'}</span></td><td>{entry.driverName || '—'}</td></tr>)}</tbody>
          </table></div>
        ) : <div className="card flat center muted">No past rides yet. Your Sundays will show up here.</div>)}
      </Loading>
    </main>
  );
}

export function PortalProfile() {
  const { session, refresh, signOut } = useApp(); const toast = useToast();
  const state = useLoad(() => api<Portal>('/portal'), []);
  const user = session.user!;
  return (
    <main className="page narrow stack" style={{ gap: 22 }}>
      <h1>Profile</h1>
      <Loading state={state}>
        {state.data?.profile ? <ProfileForm key={JSON.stringify(state.data.profile)} profile={state.data.profile} onSaved={async () => { await state.reload(); await refresh(); }} /> : state.data && <div className="card flat">Finish your profile on the My rides page first.</div>}
        <section className="card stack">
          <h2>Sign-in</h2>
          <div className="row"><span className="grow"><strong>Phone</strong><div className="muted">{prettyPhone(user.phone)}</div></span><span className={`pill ${user.discordLinked ? 'lilac' : 'quiet'}`}>{user.discordLinked ? 'Linked to Discord' : 'Web only'}</span></div>
          <p className="small muted">Your phone number is how you sign in, so only a church admin can change it.</p>
          <PasswordForm />
        </section>
        {session.config.calendar && state.data?.churches.some(church => church.driver) && <CalendarCard connected={state.data.calendarConnected} reload={state.reload} />}
        <section className="card stack tint-coral">
          <h2>Delete my account</h2>
          <p>This removes your name, phone and preferences, cancels any open ride request, and signs you out for good. Past rides stay in your church's counts without your name.</p>
          <DeleteForm onDone={async () => { toast('Your account was deleted.'); await signOut(); }} />
        </section>
      </Loading>
    </main>
  );
}
function ProfileForm({ profile, onSaved }: { profile: NonNullable<Portal['profile']>; onSaved: () => Promise<void> }) {
  const { session } = useApp(); const { busy, run } = useAction();
  const [values, setValues] = useState({ name: profile.name, zone: profile.zone, preferences: profile.preferences, notificationPreference: profile.notificationPreference, smsOptedOut: profile.smsOptedOut });
  const dirty = (Object.keys(values) as (keyof typeof values)[]).some(key => values[key] !== profile[key]);
  const user = session.user!;
  return (
    <form className="card stack" onSubmit={event => { event.preventDefault(); void run('save', async () => { await api('/portal/profile', values); await onSaved(); }, 'Profile saved.'); }}>
      <h2>About you</h2>
      <Field label="Full name"><input className="input" required maxLength={100} value={values.name} onChange={event => setValues({ ...values, name: event.target.value })} /></Field>
      <Field label="Pickup location" hint="Used for every church you ride with, from now on."><select className="input" required value={values.zone} onChange={event => setValues({ ...values, zone: event.target.value })}>{!session.zones.includes(values.zone) && <option value={values.zone}>{values.zone || 'Choose a location'}</option>}{session.zones.map(zone => <option key={zone}>{zone}</option>)}</select></Field>
      <Field label="Anything your driver should know?"><textarea className="input" maxLength={1000} value={values.preferences} onChange={event => setValues({ ...values, preferences: event.target.value })} /></Field>
      <fieldset className="stack tight" style={{ border: 0, padding: 0, margin: 0 }}>
        <legend style={{ fontWeight: 700, fontSize: '0.9rem', marginBottom: 6 }}>How should we reach you?</legend>
        <div className="grid two" style={{ gap: 10 }}>
          <button type="button" className="choice" aria-pressed={values.notificationPreference === 'SMS'} onClick={() => setValues({ ...values, notificationPreference: 'SMS' })}><strong>Text message</strong><span className="small">To the phone number you sign in with.</span></button>
          <button type="button" className="choice" aria-pressed={values.notificationPreference === 'DISCORD_DM'} onClick={() => setValues({ ...values, notificationPreference: 'DISCORD_DM' })}><strong>Discord DM</strong><span className="small">{user.discordLinked ? 'To your linked Discord account.' : 'Needs a Discord account linked to this profile.'}</span></button>
        </div>
        <p className="small muted">{session.config.sms ? 'If your first choice cannot be delivered we try the other.' : 'Text messages are not switched on for this site yet, so everything goes by Discord or shows here in the portal.'}</p>
        <label className="row"><Toggle label="Never text me" on={values.smsOptedOut} onChange={smsOptedOut => setValues({ ...values, smsOptedOut })} /> <span>Never text me <span className="small muted">(replying STOP to a text does the same)</span></span></label>
      </fieldset>
      <div className="row"><button className="btn primary" disabled={!dirty || !!busy}>{busy ? 'Saving…' : 'Save changes'}</button><span className="small muted">{dirty ? 'Unsaved changes' : 'Saved'}</span></div>
    </form>
  );
}
function PasswordForm() {
  const { session } = useApp(); const { busy, run } = useAction();
  const [current, setCurrent] = useState(''); const [next, setNext] = useState('');
  return (
    <form className="stack" onSubmit={event => { event.preventDefault(); void run('password', async () => { await api('/auth/password', { current, next }); setCurrent(''); setNext(''); }, 'Password changed. Other devices were signed out.'); }}>
      <h3>Change password</h3>
      <div className="grid two" style={{ gap: 12 }}>
        <Field label="Current password"><input className="input" type="password" autoComplete="current-password" required value={current} onChange={event => setCurrent(event.target.value)} /></Field>
        <Field label="New password"><input className="input" type="password" autoComplete="new-password" required minLength={session.config.minPassword} value={next} onChange={event => setNext(event.target.value)} /></Field>
      </div>
      <button className="btn" style={{ justifySelf: 'start' }} disabled={!!busy}>Change password</button>
    </form>
  );
}
function DeleteForm({ onDone }: { onDone: () => Promise<void> }) {
  const { busy, run } = useAction(); const [password, setPassword] = useState('');
  return (
    <form className="row" onSubmit={event => { event.preventDefault(); if (confirm('Delete your account for good? This cannot be undone.')) void run('delete', async () => { await api('/auth/delete', { password }); await onDone(); }); }}>
      <input className="input grow" type="password" autoComplete="current-password" required placeholder="Your password" aria-label="Your password" value={password} onChange={event => setPassword(event.target.value)} style={{ maxWidth: 280 }} />
      <button className="btn danger" disabled={!!busy}>Delete my account</button>
    </form>
  );
}
function CalendarCard({ connected, reload }: { connected: boolean; reload: () => Promise<void> }) {
  const { busy, run } = useAction();
  const outcome = new URLSearchParams(location.search).get('calendar');
  return (
    <section className="card stack">
      <div className="row between"><h2>Google Calendar</h2><span className={`pill ${connected ? 'ok' : 'quiet'}`}>{connected ? 'Connected' : 'Not connected'}</span></div>
      {outcome === 'failed' && !connected && <div className="banner bad" role="alert">Google Calendar was not connected. Please try again.</div>}
      <p>{connected ? 'When a week is published, your Sunday pickups appear on your calendar as an all-day event, and it updates if your riders change.' : 'Put your Sunday pickups on your own calendar. Chariot can only add and change its own events; it cannot read your calendar.'}</p>
      {connected
        ? <button className="btn" style={{ justifySelf: 'start' }} disabled={!!busy} onClick={() => void run('calendar', async () => { await api('/portal/calendar/disconnect', {}); await reload(); }, 'Calendar disconnected.')}>Disconnect</button>
        : <button className="btn primary" style={{ justifySelf: 'start' }} disabled={!!busy} onClick={() => void run('calendar', async () => { const { url } = await api('/portal/calendar/connect', {}); location.href = url; })}>Connect Google Calendar</button>}
    </section>
  );
}
