import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { api, type Week, type ZonePoint } from './api';
import { RouteMap } from './art';
import { useApp } from './app';
import { Field, Loading, Modal, Toggle, downloadCsv, message, prettyDate, prettyPhone, useAction, useLoad, useToast } from './ui';

type Church = { churchId: string; churchName: string };

// ---- Church settings ----
export function SettingsPage({ churchId }: { churchId: string }) {
  const state = useLoad(() => api<Week>(`/admin/church/${churchId}/week`), [churchId]);
  return <><header><p className="eyebrow">{state.data?.church.churchName}</p><h1>Settings</h1></header><Loading state={state}>{state.data && <SettingsForm key={churchId} church={state.data.church} reload={state.reload} />}</Loading></>;
}
function SettingsForm({ church, reload }: { church: Record<string, string>; reload: () => Promise<void> }) {
  const { session, refresh } = useApp(); const { busy, run } = useAction();
  const isSuper = session.user!.role === 'SUPER_ADMIN';
  const [values, setValues] = useState(church);
  const dirty = Object.keys(church).some(key => values[key] !== church[key]);
  const text = (key: string, label: string, hint?: string, disabled?: boolean) => <Field label={label} hint={hint}><input className="input" value={values[key] ?? ''} disabled={disabled} onChange={event => setValues({ ...values, [key]: event.target.value })} /></Field>;
  const area = (key: string, label: string, hint: string) => <Field label={label} hint={<>{hint} <span style={{ color: (values[key]?.length ?? 0) > 2000 ? 'var(--bad)' : undefined }}>{values[key]?.length ?? 0}/2000</span></>}><textarea className="input" maxLength={2000} value={values[key] ?? ''} onChange={event => setValues({ ...values, [key]: event.target.value })} /></Field>;
  return (
    <form className="stack" style={{ gap: 20 }} onSubmit={event => { event.preventDefault(); const { churchId: _id, ...changes } = values; void run('save', async () => { await api(`/admin/church/${church.churchId}/settings`, changes); await reload(); await refresh(); }, 'Settings saved.'); }}>
      <section className="card stack">
        <h2>Church</h2>
        <div className="grid two" style={{ gap: 14 }}>{text('churchName', 'Name')}{text('timezone', 'Timezone', 'IANA name, for example America/Los_Angeles. It decides which Sunday is “this week”.')}</div>
      </section>
      <section className="card stack">
        <h2>Discord messages</h2>
        {area('weeklyMessageTemplate', 'Weekly ride request post', 'Posted in the rides channel. People react to ask for a ride.')}
        {area('driverAskMessageTemplate', 'Driver ask post', 'Posted in the driver channel. {churchName} and {weekDate} are filled in.')}
        {area('registrationDmTemplate', 'Registration DM (optional)', 'Sent to someone who reacts before registering. {churchName} is filled in. Blank uses the built-in message.')}
      </section>
      <section className="card stack">
        <h2>Discord routing</h2>
        <p className="small muted">{isSuper ? 'These decide where the bot posts. A wrong ID sends a church’s posts to the wrong place, so change them with care.' : 'Only a super-admin can change these.'}</p>
        <div className="grid three" style={{ gap: 14 }}>{text('discordGuildId', 'Server ID', undefined, !isSuper)}{text('weeklyPostChannelId', 'Rides channel ID', undefined, !isSuper)}{text('driverAskChannelId', 'Driver channel ID', undefined, !isSuper)}</div>
      </section>
      <div className="row"><button className="btn primary" disabled={!dirty || !!busy}>{busy ? 'Saving…' : 'Save settings'}</button><span className="small muted">{dirty ? 'Unsaved changes' : 'Saved'}</span></div>
    </form>
  );
}

// ---- Weekly history ----
interface HistoryWeek { week: string; requested: number; cancelled: number; seated: number; unseated: number; cars: number }
export function HistoryPage({ churchId }: { churchId: string }) {
  const { session } = useApp();
  const state = useLoad(() => api<{ weeks: HistoryWeek[] }>(`/admin/church/${churchId}/history`), [churchId]);
  const weeks = state.data?.weeks ?? []; const top = Math.max(1, ...weeks.map(week => week.seated + week.unseated));
  const total = weeks.reduce((sum, week) => sum + week.seated, 0);
  return (
    <>
      <header><p className="eyebrow">{session.churches.find(church => church.churchId === churchId)?.churchName}</p><h1>History</h1></header>
      <Loading state={state}>
        {weeks.length ? <>
          <div className="grid stats">
            <div className="stat"><b className="num">{weeks.length}</b><span>Sundays</span></div>
            <div className="stat"><b className="num">{total}</b><span>Rides given</span></div>
            <div className="stat"><b className="num">{Math.round(total / weeks.length)}</b><span>Per Sunday</span></div>
            <div className="stat"><b className="num">{weeks.reduce((sum, week) => sum + week.unseated, 0)}</b><span>Not seated</span></div>
          </div>
          <section className="card stack">
            <div className="row between"><h2>Riders each Sunday</h2><span className="row small"><span className="pill ok">Seated</span><span className="pill bad">Not seated</span></span></div>
            <div className="bars" role="img" aria-label="Seated and not-seated riders per Sunday; the table below has the numbers">
              {weeks.map(week => <div key={week.week} className="bar" title={`${prettyDate(week.week, { month: 'short', day: 'numeric' })}: ${week.seated} seated, ${week.unseated} not seated`}><small>{week.week.slice(5).replace('-', '/')}</small>{week.seated > 0 && <i className="a" style={{ height: `${(week.seated / top) * 100}%` }} />}{week.unseated > 0 && <i className="b" style={{ height: `${(week.unseated / top) * 100}%` }} />}</div>)}
            </div>
          </section>
          <div className="tablewrap"><table>
            <thead><tr><th>Sunday</th><th>Requests</th><th>Cancelled</th><th>Seated</th><th>Not seated</th><th>Cars</th></tr></thead>
            <tbody>{[...weeks].reverse().map(week => <tr key={week.week}><td>{prettyDate(week.week, { year: 'numeric', month: 'short', day: 'numeric' })}</td><td>{week.requested}</td><td>{week.cancelled}</td><td>{week.seated}</td><td>{week.unseated ? <span className="pill bad">{week.unseated}</span> : 0}</td><td>{week.cars}</td></tr>)}</tbody>
          </table></div>
        </> : <div className="card flat center muted">No weeks on record yet.</div>}
      </Loading>
    </>
  );
}

// ---- Schedules and broadcasts ----
interface Job { jobId: string; enabled: boolean; churchId: string; day: string; time: string; command: string; message: string; channel: string; lastStatus: string; lastError: string; lastRunAt: string; problem: string }
interface Broadcast { broadcastId: string; type: string; churches: string; greeting: string; greetingWeek: string }
const blankJob = (churchId: string): Job => ({ jobId: '', enabled: true, churchId, day: 'Wednesday', time: '09:00', command: `/rides post church:${churchId}`, message: '', channel: 'rides', lastStatus: '', lastError: '', lastRunAt: '', problem: '' });
export function AutomationsPage({ churches }: { churches: Church[] }) {
  const { session } = useApp(); const isSuper = session.user!.role === 'SUPER_ADMIN';
  const jobs = useLoad(() => api<{ jobs: Job[]; days: string[] }>('/admin/schedules'), []);
  const broadcasts = useLoad(() => isSuper ? api<{ broadcasts: Broadcast[]; discord: boolean }>('/admin/broadcasts') : Promise.resolve({ broadcasts: [], discord: false }), [isSuper]);
  const [job, setJob] = useState<Job>(); const [broadcast, setBroadcast] = useState<Broadcast>();
  const { busy, run } = useAction(); const toast = useToast();
  const name = (id: string) => churches.find(church => church.churchId === id)?.churchName ?? id;
  return (
    <>
      <header className="row between"><div><p className="eyebrow">Automatic posts</p><h1>Schedules</h1></div><button className="btn primary" disabled={!churches.length} onClick={() => setJob(blankJob(churches[0].churchId))}>New schedule</button></header>
      <p className="muted">The bot checks these every minute and runs each one once a week, in its church's own timezone. A job missed while the bot was off runs when it is back, if it is still the same week.</p>
      <Loading state={jobs}>
        <div className="grid two">
          {jobs.data?.jobs.map(entry => (
            <article key={entry.jobId} className={`card stack tight ${entry.enabled ? '' : 'flat'}`} style={entry.enabled ? undefined : { opacity: 0.7 }}>
              <div className="row between"><h3>{entry.jobId}</h3><Toggle label={`${entry.jobId} enabled`} on={entry.enabled} disabled={!!busy} onChange={enabled => void run('job', async () => { await api('/admin/schedules', { ...entry, enabled }); await jobs.reload(); }, enabled ? 'Schedule on.' : 'Schedule off.')} /></div>
              <div><span className="num" style={{ fontSize: '1.7rem' }}>{entry.day.slice(0, 3)} {entry.time}</span> <span className="muted">· {name(entry.churchId)}</span></div>
              {entry.command && <code className="small">{entry.command}</code>}
              {entry.message && <p className="small">“{entry.message}” <span className="muted">→ {entry.channel} channel</span></p>}
              <div className="row">
                {entry.problem ? <span className="pill bad">Needs fixing</span> : entry.lastStatus ? <span className={`pill ${entry.lastStatus === 'OK' ? 'ok' : entry.lastStatus === 'FAILED' ? 'bad' : 'quiet'}`}>Last run: {entry.lastStatus}</span> : <span className="pill quiet">Not run yet</span>}
                {entry.lastRunAt && <span className="small muted">{new Date(entry.lastRunAt).toLocaleString()}</span>}
                <button className="btn small right" onClick={() => setJob(entry)}>Edit</button>
              </div>
              {(entry.problem || (entry.lastStatus === 'FAILED' && entry.lastError)) && <p className="small" style={{ color: 'var(--bad)' }}>{entry.problem || entry.lastError}</p>}
            </article>
          ))}
        </div>
        {jobs.data && !jobs.data.jobs.length && <div className="card flat center muted">No schedules yet. Nothing is posted automatically until you add one.</div>}
      </Loading>
      {isSuper && <>
        <header className="row between" style={{ marginTop: 14 }}><div><h2>Broadcasts</h2><p className="muted">One greeting, then each church's post underneath it.</p></div><button className="btn" onClick={() => setBroadcast({ broadcastId: '', type: 'post', churches: churches.map(church => church.churchId).join(', '), greeting: '', greetingWeek: '' })}>New broadcast</button></header>
        <Loading state={broadcasts}>
          <div className="grid two">
            {broadcasts.data?.broadcasts.map(entry => (
              <article key={entry.broadcastId} className="card stack tight tint-lilac">
                <div className="row between"><h3>{entry.broadcastId}</h3><span className="pill">{entry.type === 'ask' ? 'Driver ask' : 'Ride request'}</span></div>
                <p className="small">“{entry.greeting}”</p>
                <p className="small muted">{entry.churches.split(',').map(id => name(id.trim())).join(' → ')}</p>
                <div className="row">
                  <button className="btn small" onClick={() => setBroadcast(entry)}>Edit</button>
                  <button className="btn small sun" disabled={!!busy || !broadcasts.data?.discord} title={broadcasts.data?.discord ? '' : 'Discord is not connected to this web app'} onClick={() => { if (confirm(`Post “${entry.broadcastId}” to Discord now? If this week's block is already up, it is replaced${entry.type === 'ask' ? ' and every driver is reset to not driving' : ' and this week’s open ride requests are cancelled until people react again'}.`)) void run('broadcast', async () => { const result = await api('/admin/broadcasts/run', { broadcastId: entry.broadcastId }); toast(result.lines.join(' ')); await broadcasts.reload(); }); }}>Post now</button>
                </div>
              </article>
            ))}
          </div>
        </Loading>
      </>}
      {job && <JobModal job={job} churches={churches} days={jobs.data?.days ?? []} broadcasts={broadcasts.data?.broadcasts ?? []} onClose={() => setJob(undefined)} reload={jobs.reload} />}
      {broadcast && <BroadcastModal broadcast={broadcast} onClose={() => setBroadcast(undefined)} reload={broadcasts.reload} />}
    </>
  );
}
function JobModal({ job, churches, days, broadcasts, onClose, reload }: { job: Job; churches: Church[]; days: string[]; broadcasts: Broadcast[]; onClose: () => void; reload: () => Promise<void> }) {
  const toast = useToast(); const isNew = !job.jobId;
  const [values, setValues] = useState(job); const [busy, setBusy] = useState(false);
  const kind = values.command.startsWith('/rides broadcast') ? 'broadcast' : /^\/rides (post|ask-drivers|sync|assign|notify|message-drivers)/.exec(values.command)?.[1] ?? '';
  const target = /(?:church|name):(\S+)/.exec(values.command)?.[1] ?? '';
  const command = (nextKind: string, nextTarget: string) => !nextKind ? '' : nextKind === 'broadcast' ? `/rides broadcast name:${nextTarget || broadcasts[0]?.broadcastId || ''}` : `/rides ${nextKind} church:${churches.some(church => church.churchId === nextTarget) ? nextTarget : values.churchId}`;
  const save = async (event: FormEvent) => { event.preventDefault(); setBusy(true); try { await api('/admin/schedules', values); await reload(); toast('Schedule saved.'); onClose(); } catch (error) { toast(message(error), true); } finally { setBusy(false); } };
  return (
    <Modal title={isNew ? 'New schedule' : `Edit ${job.jobId}`} onClose={onClose}>
      <form className="stack" onSubmit={save}>
        {isNew && <Field label="Name" hint="Letters, numbers and dashes, for example weekly-post."><input className="input" required pattern="[\w.\-]+" value={values.jobId} onChange={event => setValues({ ...values, jobId: event.target.value })} /></Field>}
        <div className="grid three" style={{ gap: 12 }}>
          <Field label="Church"><select className="input" value={values.churchId} onChange={event => setValues({ ...values, churchId: event.target.value, command: kind && kind !== 'broadcast' ? `/rides ${kind} church:${event.target.value}` : values.command })}>{churches.map(church => <option key={church.churchId} value={church.churchId}>{church.churchName}</option>)}</select></Field>
          <Field label="Day"><select className="input" value={values.day} onChange={event => setValues({ ...values, day: event.target.value })}>{days.map(day => <option key={day}>{day}</option>)}</select></Field>
          <Field label="Time"><input className="input" type="time" required value={values.time} onChange={event => setValues({ ...values, time: event.target.value })} /></Field>
        </div>
        <div className="grid two" style={{ gap: 12 }}>
          <Field label="What to run"><select className="input" value={kind} onChange={event => setValues({ ...values, command: command(event.target.value, target) })}><option value="">Nothing, just a message</option><option value="post">Post the ride request</option><option value="ask-drivers">Ask drivers</option><option value="sync">Sync reactions</option><option value="message-drivers">Message drivers who have not answered</option><option value="assign">Run matching</option><option value="notify">Publish and send results</option>{broadcasts.length > 0 && <option value="broadcast">Run a broadcast</option>}</select></Field>
          {kind === 'broadcast' && <Field label="Broadcast"><select className="input" value={target} onChange={event => setValues({ ...values, command: command('broadcast', event.target.value) })}>{broadcasts.map(entry => <option key={entry.broadcastId}>{entry.broadcastId}</option>)}</select></Field>}
        </div>
        <Field label="Message to post first (optional)" hint="{churchName} and {weekDate} are filled in."><textarea className="input" maxLength={2000} value={values.message} onChange={event => setValues({ ...values, message: event.target.value })} /></Field>
        {values.message && <Field label="Post the message in"><select className="input" value={values.channel || 'rides'} onChange={event => setValues({ ...values, channel: event.target.value })}><option value="rides">Rides channel</option><option value="drivers">Driver channel</option></select></Field>}
        <label className="row"><Toggle label="Enabled" on={values.enabled} onChange={enabled => setValues({ ...values, enabled })} /> <span>Enabled</span></label>
        <button className="btn primary" disabled={busy}>{busy ? 'Saving…' : 'Save schedule'}</button>
      </form>
    </Modal>
  );
}
function BroadcastModal({ broadcast, onClose, reload }: { broadcast: Broadcast; onClose: () => void; reload: () => Promise<void> }) {
  const toast = useToast(); const isNew = !broadcast.broadcastId;
  const [values, setValues] = useState(broadcast); const [busy, setBusy] = useState(false);
  const save = async (event: FormEvent) => { event.preventDefault(); setBusy(true); try { await api('/admin/broadcasts', values); await reload(); toast('Broadcast saved.'); onClose(); } catch (error) { toast(message(error), true); } finally { setBusy(false); } };
  return (
    <Modal title={isNew ? 'New broadcast' : `Edit ${broadcast.broadcastId}`} onClose={onClose}>
      <form className="stack" onSubmit={save}>
        {isNew && <Field label="Name" hint="What you type after /rides broadcast name:"><input className="input" required pattern="[\w.\-]+" value={values.broadcastId} onChange={event => setValues({ ...values, broadcastId: event.target.value })} /></Field>}
        <Field label="Kind"><select className="input" value={values.type} onChange={event => setValues({ ...values, type: event.target.value })}><option value="post">Ride request (rides channel)</option><option value="ask">Driver ask (driver channel)</option></select></Field>
        <Field label="Churches, in posting order" hint="Church IDs separated by commas."><input className="input" required value={values.churches} onChange={event => setValues({ ...values, churches: event.target.value })} /></Field>
        <Field label="Greeting" hint="Posted first. {weekDate} becomes the service Sunday."><textarea className="input" required maxLength={2000} value={values.greeting} onChange={event => setValues({ ...values, greeting: event.target.value })} /></Field>
        <button className="btn primary" disabled={busy}>{busy ? 'Saving…' : 'Save broadcast'}</button>
      </form>
    </Modal>
  );
}

// ---- Pickup locations ----
export function ZonesPage() {
  const { refresh, session } = useApp(); const toast = useToast(); const { busy: working, run } = useAction();
  const [address, setAddress] = useState('');
  const state = useLoad(() => api<{ rows: { index: number; row: Record<string, string> }[] }>('/admin/data/Zones'), []);
  const blank = { zoneName: '', priority: '9', latitude: '', longitude: '' };
  const [editing, setEditing] = useState<typeof blank & { existing?: boolean }>(); const [busy, setBusy] = useState(false);
  const zones = (state.data?.rows ?? []).map(({ row }) => row).filter(row => row.zoneName).sort((a, b) => Number(a.zonePriorityOrder) - Number(b.zonePriorityOrder) || a.zoneName.localeCompare(b.zoneName));
  const points: ZonePoint[] = zones.map(zone => ({ zoneName: zone.zoneName, latitude: Number(zone.latitude) || null, longitude: Number(zone.longitude) || null }));
  const save = async (event: FormEvent) => { event.preventDefault(); setBusy(true); try { await api('/admin/zones', editing); await state.reload(); await refresh(); toast('Location saved.'); setEditing(undefined); } catch (error) { toast(message(error), true); } finally { setBusy(false); } };
  return (
    <>
      <header className="row between"><div><p className="eyebrow">Shared by every church</p><h1>Pickup locations</h1></div><div className="row">{session.config.distanceMatrix && <button className="btn" disabled={!!working} title="Asks Google for the driving distance between every pair of locations. Matching uses these." onClick={() => { if (confirm('Recompute driving distances between all pickup locations now? On the Google Sheet this can take a few minutes.')) void run('distances', async () => { const result = await api('/admin/zones/distances', {}); toast(`${result.pairs} of ${result.expected} pairs have a driving route; ${result.written} updated.`); }); }}>{working === 'distances' ? 'Computing…' : 'Recompute distances'}</button>}<button className="btn primary" onClick={() => { setAddress(''); setEditing(blank); }}>Add a location</button></div></header>
      <Loading state={state}>
        <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', alignItems: 'start' }}>
          {points.length > 0 && <RouteMap zones={points} cars={[]} />}
          <div className="tablewrap"><table>
            <thead><tr><th>Location</th><th title="Lower numbers are seated first when seats run short">Priority</th><th>On map</th><th /></tr></thead>
            <tbody>{zones.map(zone => <tr key={zone.zoneId}><td><strong>{zone.zoneName}</strong></td><td>{zone.zonePriorityOrder}</td><td>{zone.latitude && zone.longitude ? <span className="pill ok">Yes</span> : <span className="pill quiet">No coordinates</span>}</td><td style={{ textAlign: 'right' }}><button className="btn small" onClick={() => setEditing({ zoneName: zone.zoneName, priority: zone.zonePriorityOrder, latitude: zone.latitude ?? '', longitude: zone.longitude ?? '', existing: true })}>Edit</button></td></tr>)}</tbody>
          </table></div>
        </div>
        <p className="small muted">“Other / Not Listed” is always offered as well. Riders who choose it are never matched automatically: an admin places them by hand.</p>
      </Loading>
      {editing && (
        <Modal title={editing.existing ? `Edit ${editing.zoneName}` : 'Add a pickup location'} onClose={() => setEditing(undefined)}>
          <form className="stack" onSubmit={save}>
            <Field label="Name" hint={editing.existing ? 'Members are matched by this name, so it cannot be renamed here.' : undefined}><input className="input" required maxLength={100} disabled={editing.existing} value={editing.zoneName} onChange={event => setEditing({ ...editing, zoneName: event.target.value })} /></Field>
            <Field label="Priority" hint="1 is seated first when there are not enough seats."><input className="input" type="number" min={1} max={99} required value={editing.priority} onChange={event => setEditing({ ...editing, priority: event.target.value })} /></Field>
            {session.config.geocoding && <Field label="Find on the map" hint="Looks the address up on OpenStreetMap and fills in the coordinates below.">
              <div className="row"><input className="input grow" placeholder="Mesa Court, Irvine, CA" value={address} onChange={event => setAddress(event.target.value)} /><button type="button" className="btn small" disabled={!!working || address.trim().length < 3} onClick={() => void run('lookup', async () => { const place = await api('/admin/zones/lookup', { query: address }); setEditing(current => current && { ...current, latitude: String(place.latitude), longitude: String(place.longitude) }); toast(`Found: ${place.displayName}`); })}>{working === 'lookup' ? 'Looking…' : 'Look up'}</button></div>
            </Field>}
            <div className="grid two" style={{ gap: 12 }}>
              <Field label="Latitude (optional)"><input className="input" inputMode="decimal" value={editing.latitude} onChange={event => setEditing({ ...editing, latitude: event.target.value })} /></Field>
              <Field label="Longitude (optional)"><input className="input" inputMode="decimal" value={editing.longitude} onChange={event => setEditing({ ...editing, longitude: event.target.value })} /></Field>
            </div>
            <button className="btn primary" disabled={busy}>Save</button>
          </form>
        </Modal>
      )}
    </>
  );
}

// ---- Who can do what ----
interface AccountRow { accountId: string; name: string; phone: string; role: string; adminChurches: string[]; active: boolean; discordLinked: boolean; lastLoginAt: string }
export function AccessPage() {
  const { session, refresh } = useApp(); const toast = useToast();
  const state = useLoad(() => api<{ accounts: AccountRow[] }>('/admin/accounts'), []);
  const [editing, setEditing] = useState<AccountRow>(); const [adding, setAdding] = useState(false); const [busy, setBusy] = useState(false);
  const [church, setChurch] = useState({ churchId: '', churchName: '', timezone: 'America/Los_Angeles', discordGuildId: '', weeklyPostChannelId: '', driverAskChannelId: '' });
  const name = (id: string) => session.churches.find(entry => entry.churchId === id)?.churchName ?? id;
  const submit = (work: () => Promise<void>) => async (event: FormEvent) => { event.preventDefault(); setBusy(true); try { await work(); } catch (error) { toast(message(error), true); } finally { setBusy(false); } };
  const accounts = [...(state.data?.accounts ?? [])].sort((a, b) => Number(b.role !== 'MEMBER') - Number(a.role !== 'MEMBER') || a.name.localeCompare(b.name));
  return (
    <>
      <header className="row between"><div><p className="eyebrow">Super-admin</p><h1>Access</h1></div><button className="btn primary" onClick={() => setAdding(true)}>Add a church</button></header>
      <Loading state={state}>
        <div className="tablewrap"><table>
          <thead><tr><th>Person</th><th>Phone</th><th>Role</th><th>Last sign-in</th><th /></tr></thead>
          <tbody>{accounts.map(account => (
            <tr key={account.accountId}>
              <td><strong>{account.name}</strong>{!account.active && <span className="pill quiet" style={{ marginLeft: 6 }}>not activated</span>}</td>
              <td>{prettyPhone(account.phone)}</td>
              <td>{account.role === 'SUPER_ADMIN' ? <span className="pill bad">Super-admin</span> : account.role === 'ADMIN' ? <><span className="pill warn">Admin</span> <span className="small muted">{account.adminChurches.map(name).join(', ')}</span></> : <span className="pill quiet">Member</span>}</td>
              <td className="small muted">{account.lastLoginAt ? new Date(account.lastLoginAt).toLocaleDateString() : 'Never'}</td>
              <td style={{ textAlign: 'right' }}><button className="btn small" onClick={() => setEditing(account)}>Change</button></td>
            </tr>
          ))}</tbody>
        </table></div>
      </Loading>
      {editing && (
        <Modal title={`Access for ${editing.name}`} onClose={() => setEditing(undefined)}>
          <form className="stack" onSubmit={submit(async () => { await api(`/admin/accounts/${editing.accountId}`, editing); await state.reload(); toast('Access updated. They will need to sign in again.'); setEditing(undefined); })}>
            <Field label="Role"><select className="input" value={editing.role} onChange={event => setEditing({ ...editing, role: event.target.value })}><option value="MEMBER">Member: their own rides only</option><option value="ADMIN">Admin: manages chosen churches</option><option value="SUPER_ADMIN">Super-admin: everything</option></select></Field>
            {editing.role === 'ADMIN' && <fieldset className="stack tight" style={{ border: 0, padding: 0, margin: 0 }}><legend style={{ fontWeight: 700, marginBottom: 6 }}>Churches they manage</legend>{session.churches.map(entry => <label key={entry.churchId} className="row"><input type="checkbox" checked={editing.adminChurches.includes(entry.churchId)} onChange={event => setEditing({ ...editing, adminChurches: event.target.checked ? [...editing.adminChurches, entry.churchId] : editing.adminChurches.filter(id => id !== entry.churchId) })} /> {entry.churchName}</label>)}</fieldset>}
            <button className="btn primary" disabled={busy}>Save</button>
          </form>
        </Modal>
      )}
      {adding && (
        <Modal title="Add a church" onClose={() => setAdding(false)}>
          <form className="stack" onSubmit={submit(async () => { await api('/admin/churches', church); await refresh(); toast('Church added. Set its messages in Settings.'); setAdding(false); })}>
            <div className="grid two" style={{ gap: 12 }}>
              <Field label="Church ID" hint="Short and permanent, for example CH03."><input className="input" required value={church.churchId} onChange={event => setChurch({ ...church, churchId: event.target.value })} /></Field>
              <Field label="Name"><input className="input" required value={church.churchName} onChange={event => setChurch({ ...church, churchName: event.target.value })} /></Field>
            </div>
            <Field label="Timezone"><input className="input" required value={church.timezone} onChange={event => setChurch({ ...church, timezone: event.target.value })} /></Field>
            <p className="small muted">Discord IDs are optional here: without them the church works on the web only. Every church normally shares the same server and rides channel.</p>
            <div className="grid three" style={{ gap: 12 }}>
              <Field label="Server ID"><input className="input" value={church.discordGuildId} onChange={event => setChurch({ ...church, discordGuildId: event.target.value })} /></Field>
              <Field label="Rides channel ID"><input className="input" value={church.weeklyPostChannelId} onChange={event => setChurch({ ...church, weeklyPostChannelId: event.target.value })} /></Field>
              <Field label="Driver channel ID"><input className="input" value={church.driverAskChannelId} onChange={event => setChurch({ ...church, driverAskChannelId: event.target.value })} /></Field>
            </div>
            <button className="btn primary" disabled={busy}>Add church</button>
          </form>
        </Modal>
      )}
    </>
  );
}

// ---- The Sheet, tab by tab ----
const TABS = ['Churches', 'Members', 'Drivers', 'Zones', 'RideRequests', 'Assignments', 'Broadcasts', 'Schedules', 'ZoneDistances'];
export function DataPage() {
  const toast = useToast();
  const [tab, setTab] = useState('Members'); const [query, setQuery] = useState(''); const [sort, setSort] = useState<{ column: string; down: boolean }>();
  const [cell, setCell] = useState<{ index: number; column: string; value: string }>(); const [adding, setAdding] = useState<Record<string, string>>();
  const state = useLoad(() => api<{ headers: string[]; rows: { index: number; row: Record<string, string> }[] }>(`/admin/data/${tab}`), [tab]);
  useEffect(() => { setSort(undefined); setCell(undefined); setQuery(''); }, [tab]);
  const headers = state.data?.headers ?? [];
  const rows = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const list = (state.data?.rows ?? []).filter(({ row }) => !needle || Object.values(row).some(value => value.toLowerCase().includes(needle)));
    if (sort) list.sort((a, b) => (a.row[sort.column] ?? '').localeCompare(b.row[sort.column] ?? '', undefined, { numeric: true }) * (sort.down ? -1 : 1));
    return list;
  }, [state.data, query, sort]);
  const commit = async () => {
    if (!cell) return;
    const entry = state.data?.rows.find(candidate => candidate.index === cell.index); setCell(undefined);
    if (!entry || (entry.row[cell.column] ?? '') === cell.value) return;
    try { await api(`/admin/data/${tab}`, { index: cell.index, original: entry.row, values: { [cell.column]: cell.value } }); toast('Saved.'); }
    catch (error) { toast(message(error), true); }
    await state.reload();
  };
  return (
    <>
      <header><p className="eyebrow">Super-admin</p><h1>Sheet data</h1></header>
      <div className="banner warn">This is the Google Sheet itself, every church together. Click a cell to edit it. The bot reads these rows live, so change IDs and bot-managed columns only if you know why.</div>
      <div className="row noprint">
        <select className="input" style={{ width: 'auto' }} aria-label="Tab" value={tab} onChange={event => setTab(event.target.value)}>{TABS.map(name => <option key={name}>{name}</option>)}</select>
        <input className="input grow" style={{ maxWidth: 320 }} type="search" placeholder="Filter rows" aria-label="Filter rows" value={query} onChange={event => setQuery(event.target.value)} />
        <span className="small muted">{rows.length} row{rows.length === 1 ? '' : 's'}</span>
        <button className="btn small right" onClick={() => setAdding(Object.fromEntries(headers.map(name => [name, ''])))}>Add a row</button>
        <button className="btn small" onClick={() => downloadCsv(`chariot-${tab}.csv`, [headers, ...rows.map(({ row }) => headers.map(name => row[name] ?? ''))])}>Export CSV</button>
      </div>
      <Loading state={state}>
        <div className="tablewrap sheet"><table>
          <thead><tr><th>#</th>{headers.map(name => <th key={name}><button onClick={() => setSort(sort?.column === name ? (sort.down ? undefined : { column: name, down: true }) : { column: name, down: false })}>{name}{sort?.column === name ? (sort.down ? ' ↓' : ' ↑') : ''}</button></th>)}</tr></thead>
          <tbody>{rows.map(({ index, row }) => (
            <tr key={index}>
              <td className="rownum">{index + 2}</td>
              {headers.map(name => <td key={name}>{cell?.index === index && cell.column === name
                ? <input autoFocus aria-label={`${name}, row ${index + 2}`} value={cell.value} onChange={event => setCell({ ...cell, value: event.target.value })} onBlur={() => void commit()} onKeyDown={event => { if (event.key === 'Enter') void commit(); if (event.key === 'Escape') setCell(undefined); }} />
                : <button className="cell" title={row[name]} onClick={() => setCell({ index, column: name, value: row[name] ?? '' })}>{row[name] || ' '}</button>}</td>)}
            </tr>
          ))}</tbody>
        </table></div>
      </Loading>
      {adding && (
        <Modal title={`Add a row to ${tab}`} onClose={() => setAdding(undefined)} wide>
          <form className="stack" onSubmit={event => { event.preventDefault(); void api(`/admin/data/${tab}`, { values: adding }).then(async () => { toast('Row added.'); setAdding(undefined); await state.reload(); }).catch(error => toast(message(error), true)); }}>
            <div className="grid two" style={{ gap: 10 }}>{headers.map(name => <Field key={name} label={name}><input className="input" value={adding[name]} onChange={event => setAdding({ ...adding, [name]: event.target.value })} /></Field>)}</div>
            <button className="btn primary">Add row</button>
          </form>
        </Modal>
      )}
    </>
  );
}

// ---- Which outside services are connected ----
interface ServiceRow { name: string; on: boolean; detail: string; needs: string }
export function ServicesPage() {
  const state = useLoad(() => api<{ services: ServiceRow[]; messages: { sent: number; failed: number; sms: number; failures: { at: string; type: string; channel: string; reason: string }[] } }>('/admin/services'), []);
  const messages = state.data?.messages;
  return (
    <>
      <header><p className="eyebrow">Super-admin</p><h1>Services</h1></header>
      <p className="muted">What this site is connected to right now. Each one switches on by itself when its settings are added to the server and it is restarted.</p>
      <Loading state={state}>
        <div className="grid two">
          {state.data?.services.map(service => (
            <article key={service.name} className={`card stack tight ${service.on ? '' : 'flat'}`}>
              <div className="row between"><h3>{service.name}</h3><span className={`pill ${service.on ? 'ok' : 'quiet'}`}>{service.on ? 'Connected' : 'Off'}</span></div>
              <p>{service.detail}</p>
              {!service.on && <p className="small muted">To switch on: <code>{service.needs}</code></p>}
            </article>
          ))}
        </div>
        {messages && <section className="card stack">
          <h2>Messages, last 7 days</h2>
          <div className="grid stats">
            <div className="stat"><b className="num">{messages.sent}</b><span>Delivered</span></div>
            <div className="stat"><b className="num">{messages.sms}</b><span>By text</span></div>
            <div className="stat"><b className="num">{messages.failed}</b><span>Failed</span></div>
          </div>
          {messages.failures.length > 0 && <div className="tablewrap"><table>
            <thead><tr><th>When</th><th>Message</th><th>Channel</th><th>Why</th></tr></thead>
            <tbody>{messages.failures.map((row, i) => <tr key={i}><td>{new Date(row.at).toLocaleString()}</td><td>{row.type.replaceAll('_', ' ').toLowerCase()}</td><td>{row.channel === 'SMS' ? 'Text' : 'Discord DM'}</td><td>{row.reason}</td></tr>)}</tbody>
          </table></div>}
        </section>}
      </Loading>
    </>
  );
}
