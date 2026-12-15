import { useState, type FormEvent, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { api, type SessionInfo } from './api';
import { spring } from './fx';
import { Logo, Scene } from './art';
import { useApp } from './app';
import { Field, Link, go, message } from './ui';

/** What the join form hands to the code screen when a Discord profile has to be confirmed first. */
let handoff: { phone: string; password: string; sent: boolean } | undefined;

function Frame({ headline, children }: { headline: string; children: ReactNode }) {
  return (
    <main className="auth">
      <section className="art">
        <div className="brand"><Logo size={40} />Chariot</div>
        <h1 aria-label={headline}>{headline.split(' ').map((word, i) => <motion.span key={`${headline}-${i}`} aria-hidden="true" style={{ display: 'inline-block', marginRight: '0.24em' }} initial={{ opacity: 0, y: 40, rotate: 6 }} animate={{ opacity: 1, y: 0, rotate: 0 }} transition={{ ...spring, delay: 0.1 + i * 0.08 }}>{word}</motion.span>)}</h1>
        <Scene />
      </section>
      <section className="form"><motion.div className="stack" initial={{ opacity: 0, x: 30 }} animate={{ opacity: 1, x: 0 }} transition={{ ...spring, delay: 0.15 }}>{children}</motion.div></section>
    </main>
  );
}
function useSubmit(work: () => Promise<void>) {
  const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  const submit = async (event: FormEvent) => { event.preventDefault(); setBusy(true); setError(''); try { await work(); } catch (failure) { setError(message(failure)); } finally { setBusy(false); } };
  return { busy, error, submit, setError };
}

export function LoginPage({ notice }: { notice: string }) {
  const { session, accept } = useApp();
  const [phone, setPhone] = useState(''); const [password, setPassword] = useState('');
  const form = useSubmit(async () => { accept(await api<SessionInfo>('/auth/login', { phone, password })); });
  return (
    <Frame headline="Everyone gets to church.">
      <div><p className="eyebrow">Welcome back</p><h2>Sign in</h2></div>
      {notice && <div className="banner info" role="status">{notice}</div>}
      <form className="stack" onSubmit={form.submit}>
        <Field label="Phone number"><input className="input" type="tel" autoComplete="username" inputMode="tel" required value={phone} onChange={event => setPhone(event.target.value)} placeholder="(949) 555-0123" /></Field>
        <Field label="Password"><input className="input" type="password" autoComplete="current-password" required value={password} onChange={event => setPassword(event.target.value)} /></Field>
        {form.error && <div className="banner bad" role="alert">{form.error}</div>}
        <button className="btn primary big block" disabled={form.busy}>{form.busy ? 'Signing in…' : 'Sign in'}</button>
      </form>
      <div className="row between"><Link to="/code">Forgot password, or have a code?</Link><Link to="/join"><strong>Create an account</strong></Link></div>
      {session.config.demo && (
        <div className="card flat tint-sun stack tight">
          <strong>Try the demo</strong><p className="small">Pick someone to sign in as. Nothing here is real or saved.</p>
          <div className="chips">{session.config.demoAccounts.map(account => <button key={account.phone} type="button" className="btn small" onClick={() => { setPhone(account.phone); setPassword(account.password); }}>{account.label}</button>)}</div>
        </div>
      )}
    </Frame>
  );
}

export function JoinPage() {
  const { session, accept } = useApp();
  const [step, setStep] = useState(0);
  const [direction, setDirection] = useState(1);
  const [values, setValues] = useState({ name: '', phone: '', password: '', churchId: session.churches.length === 1 ? session.churches[0].churchId : '', zone: '', preferences: '', isDriver: false, seats: '4' });
  const set = (patch: Partial<typeof values>) => setValues(current => ({ ...current, ...patch }));
  const form = useSubmit(async () => {
    if (step < 2) { setDirection(1); setStep(step + 1); return; }
    const result = await api('/auth/signup', values);
    if (result.needsCode) { handoff = { phone: values.phone, password: values.password, sent: result.sent }; go('/code'); }
    else accept(result);
  });
  return (
    <Frame headline="Save your seat for Sunday.">
      <div><p className="eyebrow">Step {step + 1} of 3</p><h2>{['About you', 'Your church and pickup', 'Riding or driving?'][step]}</h2></div>
      <div className="steps" aria-hidden="true">{[0, 1, 2].map(i => <i key={i} style={{ position: 'relative', overflow: 'hidden' }}><motion.b style={{ position: 'absolute', inset: 0, background: 'var(--sun)', transformOrigin: 'left' }} initial={false} animate={{ scaleX: i <= step ? 1 : 0 }} transition={spring} /></i>)}</div>
      <form className="stack" onSubmit={form.submit}>
        <AnimatePresence mode="wait" custom={direction} initial={false}><motion.div key={step} className="stack" custom={direction} variants={{ enter: (d: number) => ({ x: 60 * d, opacity: 0 }), center: { x: 0, opacity: 1 }, leave: (d: number) => ({ x: -60 * d, opacity: 0 }) }} initial="enter" animate="center" exit="leave" transition={spring}>
        {step === 0 && <>
          <Field label="Full name"><input className="input" autoComplete="name" required maxLength={100} value={values.name} onChange={event => set({ name: event.target.value })} /></Field>
          <Field label="Phone number" hint="You will sign in with this."><input className="input" type="tel" autoComplete="tel" inputMode="tel" required value={values.phone} onChange={event => set({ phone: event.target.value })} /></Field>
          <Field label="Password" hint={`At least ${session.config.minPassword} characters.`}><input className="input" type="password" autoComplete="new-password" required minLength={session.config.minPassword} value={values.password} onChange={event => set({ password: event.target.value })} /></Field>
        </>}
        {step === 1 && <>
          <Field label="Church"><select className="input" required value={values.churchId} onChange={event => set({ churchId: event.target.value })}><option value="">Choose your church</option>{session.churches.map(church => <option key={church.churchId} value={church.churchId}>{church.churchName}</option>)}</select></Field>
          <Field label="Pickup location" hint="Where you need a pickup, or where you would drive from."><select className="input" required value={values.zone} onChange={event => set({ zone: event.target.value })}><option value="">Choose a location</option>{session.zones.map(zone => <option key={zone}>{zone}</option>)}</select></Field>
          <Field label="Anything your driver should know? (optional)"><textarea className="input" maxLength={1000} value={values.preferences} onChange={event => set({ preferences: event.target.value })} /></Field>
        </>}
        {step === 2 && <>
          <div className="grid two" style={{ gap: 10 }}>
            <button type="button" className="choice" aria-pressed={!values.isDriver} onClick={() => set({ isDriver: false })}><strong>I need rides</strong><span className="small">Ask for a ride each week you need one.</span></button>
            <button type="button" className="choice" aria-pressed={values.isDriver} onClick={() => set({ isDriver: true })}><strong>I can drive</strong><span className="small">Offer seats on the Sundays you are free.</span></button>
          </div>
          <AnimatePresence>{values.isDriver && <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} style={{ overflow: 'hidden' }}><Field label="Seats you can offer" hint="Not counting you. You choose each week whether you are driving."><input className="input" type="number" min={1} max={20} required value={values.seats} onChange={event => set({ seats: event.target.value })} /></Field></motion.div>}</AnimatePresence>
        </>}
        </motion.div></AnimatePresence>
        {form.error && <div className="banner bad" role="alert">{form.error}</div>}
        <div className="row">
          {step > 0 && <button type="button" className="btn" onClick={() => { form.setError(''); setDirection(-1); setStep(step - 1); }}>Back</button>}
          <button className="btn primary big grow" disabled={form.busy}>{step < 2 ? 'Continue' : form.busy ? 'Creating…' : 'Create my account'}</button>
        </div>
      </form>
      <p>Already have an account? <Link to="/login"><strong>Sign in</strong></Link></p>
    </Frame>
  );
}

export function CodePage() {
  const { session, accept } = useApp();
  const claim = handoff;
  const [stage, setStage] = useState<'ask' | 'enter'>(claim ? 'enter' : 'ask');
  const [phone, setPhone] = useState(claim?.phone ?? ''); const [code, setCode] = useState(''); const [password, setPassword] = useState(claim?.password ?? '');
  const ask = useSubmit(async () => { await api('/auth/forgot', { phone }); setStage('enter'); });
  const enter = useSubmit(async () => { const next = await api<SessionInfo>('/auth/reset', { phone, code, password }); handoff = undefined; accept(next); });
  return (
    <Frame headline="Back on the road in a minute.">
      {stage === 'ask' ? <>
        <div><p className="eyebrow">Reset your password</p><h2>Get a sign-in code</h2></div>
        <p>We send a 6-digit code to your Discord DMs. No Discord? Ask your church admin for a code instead.</p>
        <form className="stack" onSubmit={ask.submit}>
          <Field label="Phone number"><input className="input" type="tel" inputMode="tel" autoComplete="username" required value={phone} onChange={event => setPhone(event.target.value)} /></Field>
          {ask.error && <div className="banner bad" role="alert">{ask.error}</div>}
          <button className="btn primary big block" disabled={ask.busy}>{ask.busy ? 'Sending…' : 'Send my code'}</button>
        </form>
        <div className="row between"><button className="btn ghost small" onClick={() => setStage('enter')}>I already have a code</button><Link to="/login">Back to sign in</Link></div>
      </> : <>
        <div><p className="eyebrow">{claim ? 'One more step' : 'Enter your code'}</p><h2>{claim ? 'Confirm it is you' : 'Choose a new password'}</h2></div>
        {claim
          ? <div className="banner info">{claim.sent ? 'This phone number is already registered through Discord. We sent a code to your Discord DMs so your rides stay on one profile.' : 'This phone number is already registered through Discord, and we could not message you there. Ask your church admin for a sign-in code.'}</div>
          : <p>If that phone number has an account, a code is on its way{session.config.demo ? ' (open the demo inbox, bottom right)' : ''}. Codes from an admin work here too.</p>}
        <form className="stack" onSubmit={enter.submit}>
          <Field label="Phone number"><input className="input" type="tel" inputMode="tel" autoComplete="username" required value={phone} onChange={event => setPhone(event.target.value)} /></Field>
          <Field label="Code"><input className="input" autoComplete="one-time-code" required maxLength={12} value={code} onChange={event => setCode(event.target.value)} style={{ letterSpacing: '0.2em', fontWeight: 700 }} /></Field>
          {!claim && <Field label="New password" hint={`At least ${session.config.minPassword} characters.`}><input className="input" type="password" autoComplete="new-password" required minLength={session.config.minPassword} value={password} onChange={event => setPassword(event.target.value)} /></Field>}
          {enter.error && <div className="banner bad" role="alert">{enter.error}</div>}
          <button className="btn primary big block" disabled={enter.busy}>{enter.busy ? 'Checking…' : 'Sign in'}</button>
        </form>
        <div className="row between">{!claim && <button className="btn ghost small" onClick={() => setStage('ask')}>Send a new code</button>}<Link to="/login">Back to sign in</Link></div>
      </>}
    </Frame>
  );
}
