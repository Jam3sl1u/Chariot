// The way in: eight tall slivers side by side. The one you point at opens up; the others make room.
import '@fontsource-variable/schibsted-grotesk'; import './gallery.css';
import { useState, type CSSProperties } from 'react';
import { api, hooks, type SessionInfo } from '../../src/api';
import { DESIGNS, type Entry } from './list';

const shots = import.meta.glob<string>('../shots/*.jpg', { eager: true, query: '?url', import: 'default' });
const nameOf = (id: string) => DESIGNS.find(design => design.id === id)?.name ?? id;
const list = (items: string[]) => items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;

/** Which part of each picture to show while it is only a sliver. */
const CUT: Record<string, string> = { window: '14%', pegs: '27%', keys: '12%', rose: '9%', lane: '5%', suncatcher: '36%' };

/** Signs in to the demo as someone who can see the screen, then opens it. */
async function open(design: Entry, screen: 'board' | 'rides') {
  const session = await api<SessionInfo>('/session'); hooks.csrf(session.csrf);
  const account = session.config.demoAccounts.find(entry => entry.label === (screen === 'board' ? 'Super-admin' : 'Rider'));
  if (account) await api('/auth/login', { phone: account.phone, password: account.password });
  location.href = `/${design.id}/${screen}`;
}
export default function Gallery() {
  const [on, setOn] = useState('window'); const [error, setError] = useState('');
  const go = (design: Entry, screen: 'board' | 'rides') => void open(design, screen).catch(() => setError('The demo server isn’t answering. Start it with “npm run web:designs”.'));
  return (
    <main className="gallery">
      <header><h1>Eight ways Chariot could look</h1><p>Five separate ideas, then three that combine them. They all run on the same made-up church, so you can seat people, publish and sign in as a rider in each one.</p>{error && <p role="alert"><strong>{error}</strong></p>}</header>
      <ul className="fan">
        {DESIGNS.map(design => <li key={design.id} className={`${on === design.id ? 'on' : ''}${design.from ? ' mix' : ''}`} style={{ '--c': design.color, '--cut': CUT[design.id] } as CSSProperties} onPointerEnter={event => { if (event.pointerType === 'mouse') setOn(design.id); }} onFocus={() => setOn(design.id)}>
          <button type="button" className="sliver" aria-expanded={on === design.id} aria-label={`${design.name}: show more`} onClick={() => setOn(design.id)}><img src={shots[`../shots/${design.id}.jpg`]} alt={`${design.name}, the Sunday board`} width={1200} height={750} /><span aria-hidden="true">{design.name}</span></button>
          <div className="about" inert={on !== design.id}>
            <h2>{design.name}</h2><p>{design.idea}</p>
            <p className="made">{design.from ? `Combines ${list(design.from.map(nameOf))}. ` : ''}{`Built with ${list(design.made)}.`}</p>
            <div className="ways"><button type="button" onClick={() => go(design, 'board')}>Plan the Sunday</button><button type="button" onClick={() => go(design, 'rides')}>See my ride</button><a href={`/${design.id}/login`}>Sign-in page</a></div>
          </div>
        </li>)}
      </ul>
    </main>
  );
}
