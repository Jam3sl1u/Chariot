import { useState, type FormEvent } from 'react';
import { api, type Week, type WeekDriver, type WeekMember } from './api';
import { useApp } from './app';
import { Avatar, Field, Loading, Modal, Toggle, message, prettyPhone, useAction, useLoad, useToast } from './ui';

const VIA: Record<string, [string, string]> = { web: ['info', 'Web'], discord: ['lilac', 'Discord'], sheet: ['quiet', 'Added by hand'] };

export function PeoplePage({ churchId }: { churchId: string }) {
  const state = useLoad(() => api<Week>(`/admin/church/${churchId}/week`), [churchId]);
  const [tab, setTab] = useState<'members' | 'drivers'>('members');
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState<WeekMember | 'new'>(); const [driving, setDriving] = useState<{ member?: WeekMember; driver?: WeekDriver }>();
  const [code, setCode] = useState<{ name: string; code: string; phone?: string; sent?: boolean }>();
  const { busy, run } = useAction();
  const week = state.data; const base = `/admin/church/${churchId}`;
  const match = (text: string) => text.toLowerCase().includes(query.trim().toLowerCase());
  const riding = new Set(week?.requests.filter(request => request.status === 'PENDING').map(request => request.memberId));
  const act = (key: string, path: string, body: unknown, done?: string) => run(key, async () => { await api(`${base}${path}`, body); await state.reload(); }, done);
  return (
    <>
      <header className="row between">
        <div><p className="eyebrow">{week?.church.churchName}</p><h1>People</h1></div>
        <button className="btn primary noprint" onClick={() => setEditing('new')}>Add a member</button>
      </header>
      <div className="row noprint">
        <div className="tabs" role="tablist"><button role="tab" aria-selected={tab === 'members'} onClick={() => setTab('members')}>Members{week ? ` (${week.members.length})` : ''}</button><button role="tab" aria-selected={tab === 'drivers'} onClick={() => setTab('drivers')}>Drivers{week ? ` (${week.drivers.length})` : ''}</button></div>
        <input className="input grow" style={{ maxWidth: 320 }} type="search" placeholder="Search name, phone or location" aria-label="Search people" value={query} onChange={event => setQuery(event.target.value)} />
      </div>
      <Loading state={state}>
        {week && tab === 'members' && (
          <div className="tablewrap"><table>
            <thead><tr><th>Name</th><th>Phone</th><th>Pickup</th><th>Joined via</th><th>Ride this week</th><th /></tr></thead>
            <tbody>
              {week.members.filter(member => match(`${member.name} ${member.phone} ${member.zone} ${member.discordUsername}`)).map(member => (
                <tr key={member.memberId}>
                  <td><div className="row" style={{ flexWrap: 'nowrap' }}><Avatar name={member.name || '?'} /><div><strong>{member.name || 'Unfinished sign-up'}</strong>{member.pending && <span className="pill warn" style={{ marginLeft: 6 }}>incomplete</span>}{member.preferences && <div className="small muted" style={{ maxWidth: 260 }}>{member.preferences}</div>}</div></div></td>
                  <td>{member.phone || '—'}</td>
                  <td>{member.zone || '—'}</td>
                  <td><span className={`pill ${VIA[member.via][0]}`}>{VIA[member.via][1]}</span>{member.hasLogin && <span className="pill ok" style={{ marginLeft: 4 }}>can sign in</span>}</td>
                  <td><Toggle label={`${member.name} needs a ride this week`} on={riding.has(member.memberId)} disabled={!!busy || member.pending} onChange={wanted => void act('ride', '/request', { memberId: member.memberId, wanted })} /></td>
                  <td><div className="row" style={{ flexWrap: 'nowrap', justifyContent: 'flex-end' }}>
                    <button className="btn small" onClick={() => setEditing(member)}>Edit</button>
                    <button className="btn small" disabled={!!busy} title="Give this person a code to set their password" onClick={() => void run('invite', async () => { const result = await api(`${base}/member/${member.memberId}/invite`, {}); setCode({ name: member.name, ...result }); await state.reload(); })}>{member.hasLogin ? 'Reset code' : 'Invite'}</button>
                    {!week.drivers.some(driver => driver.memberId === member.memberId) && !member.pending && <button className="btn small" onClick={() => setDriving({ member })}>Make driver</button>}
                  </div></td>
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
        {week && tab === 'drivers' && (
          <div className="tablewrap"><table>
            <thead><tr><th>Driver</th><th>Seats</th><th>Drives from</th><th>Driving this week</th><th>Active</th><th /></tr></thead>
            <tbody>
              {week.drivers.filter(driver => match(`${driver.name} ${driver.homeZone} ${driver.discordUsername}`)).map(driver => (
                <tr key={driver.driverId} style={driver.active ? undefined : { opacity: 0.55 }}>
                  <td><div className="row" style={{ flexWrap: 'nowrap' }}><Avatar name={driver.name || '?'} /><div><strong>{driver.name || 'Unfinished sign-up'}</strong>{driver.pending && <span className="pill warn" style={{ marginLeft: 6 }}>seats unconfirmed</span>}<div className="small muted">{driver.phone}</div></div></div></td>
                  <td className="num" style={{ fontSize: '1.3rem' }}>{driver.seats}</td>
                  <td>{driver.homeZone || '—'}</td>
                  <td><Toggle label={`${driver.name} is driving this week`} on={driver.available} disabled={!!busy || !driver.active} onChange={available => void act('driver', `/driver/${driver.driverId}`, { available })} /></td>
                  <td><Toggle label={`${driver.name} is an active driver`} on={driver.active} disabled={!!busy} onChange={active => void act('driver', `/driver/${driver.driverId}`, { active }, active ? 'Driver switched back on.' : 'Driver switched off: they will not be asked or matched.')} /></td>
                  <td style={{ textAlign: 'right' }}><button className="btn small" onClick={() => setDriving({ driver })}>Edit</button></td>
                </tr>
              ))}
              {!week.drivers.length && <tr><td colSpan={6} className="center muted">No drivers yet. Use “Make driver” on a member.</td></tr>}
            </tbody>
          </table></div>
        )}
      </Loading>
      {editing && <MemberModal base={base} member={editing === 'new' ? undefined : editing} onClose={() => setEditing(undefined)} reload={state.reload} onCode={setCode} />}
      {driving && <DriverModal base={base} {...driving} onClose={() => setDriving(undefined)} reload={state.reload} />}
      {code && (
        <Modal title={`Sign-in code for ${code.name || 'this member'}`} onClose={() => setCode(undefined)}>
          <p>Pass this on in person or by text. They open the sign-in page, choose <strong>“Forgot password, or have a code?”</strong>, and enter {code.phone ? <>their phone number <strong>{prettyPhone(code.phone)}</strong> and</> : 'their phone number and'} this code to set a password.</p>
          <div className="center"><span className="code">{code.code}</span></div>
          <p className="small muted">Works once, for 72 hours. It is shown only now.{code.sent ? ' It was also sent to their Discord DMs.' : ''}</p>
          <button className="btn" onClick={() => void navigator.clipboard?.writeText(code.code)}>Copy code</button>
        </Modal>
      )}
    </>
  );
}

function MemberModal({ base, member, onClose, reload, onCode }: { base: string; member?: WeekMember; onClose: () => void; reload: () => Promise<void>; onCode: (code: { name: string; code: string }) => void }) {
  const { session } = useApp(); const toast = useToast();
  const [values, setValues] = useState({ name: member?.name ?? '', phone: member?.phone ?? '', zone: member?.zone ?? '', preferences: member?.preferences ?? '' });
  const [busy, setBusy] = useState(false);
  const save = async (event: FormEvent) => {
    event.preventDefault(); setBusy(true);
    try {
      const result = await api(member ? `${base}/member/${member.memberId}` : `${base}/members`, values);
      await reload(); onClose();
      if (!member && result.code) onCode({ name: values.name, code: result.code }); else toast(member ? 'Member saved.' : 'Member added.');
    } catch (error) { toast(message(error), true); } finally { setBusy(false); }
  };
  return (
    <Modal title={member ? `Edit ${member.name || 'member'}` : 'Add a member'} onClose={onClose}>
      <form className="stack" onSubmit={save}>
        <Field label="Full name"><input className="input" required maxLength={100} value={values.name} onChange={event => setValues({ ...values, name: event.target.value })} /></Field>
        <Field label="Phone number" hint={member ? 'Shown to their driver. Changing it here does not change the number they sign in with.' : 'They will sign in with this.'}><input className="input" type="tel" required={!member} value={values.phone} onChange={event => setValues({ ...values, phone: event.target.value })} /></Field>
        <Field label="Pickup location"><select className="input" required value={values.zone} onChange={event => setValues({ ...values, zone: event.target.value })}><option value="">Choose a location</option>{!session.zones.includes(values.zone) && values.zone && <option>{values.zone}</option>}{session.zones.map(zone => <option key={zone}>{zone}</option>)}</select></Field>
        <Field label="Notes for the driver"><textarea className="input" maxLength={1000} value={values.preferences} onChange={event => setValues({ ...values, preferences: event.target.value })} /></Field>
        <button className="btn primary" disabled={busy}>{busy ? 'Saving…' : member ? 'Save' : 'Add member'}</button>
      </form>
    </Modal>
  );
}

function DriverModal({ base, member, driver, onClose, reload }: { base: string; member?: WeekMember; driver?: WeekDriver; onClose: () => void; reload: () => Promise<void> }) {
  const { session } = useApp(); const toast = useToast();
  const [seats, setSeats] = useState(String(driver?.seats || 4)); const [homeZone, setHomeZone] = useState(driver?.homeZone || member?.zone || '');
  const [busy, setBusy] = useState(false);
  const save = async (event: FormEvent) => {
    event.preventDefault(); setBusy(true);
    try { await api(driver ? `${base}/driver/${driver.driverId}` : `${base}/drivers`, { memberId: member?.memberId, seats, homeZone }); await reload(); toast('Driver saved.'); onClose(); }
    catch (error) { toast(message(error), true); } finally { setBusy(false); }
  };
  return (
    <Modal title={driver ? `Edit ${driver.name || 'driver'}` : `Make ${member?.name} a driver`} onClose={onClose}>
      <form className="stack" onSubmit={save}>
        <Field label="Seats they can offer" hint="Not counting the driver."><input className="input" type="number" min={1} max={20} required value={seats} onChange={event => setSeats(event.target.value)} /></Field>
        <Field label="Drives from"><select className="input" required value={homeZone} onChange={event => setHomeZone(event.target.value)}><option value="">Choose a location</option>{session.zones.map(zone => <option key={zone}>{zone}</option>)}</select></Field>
        <button className="btn primary" disabled={busy}>Save</button>
      </form>
    </Modal>
  );
}
