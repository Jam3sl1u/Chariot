import '@fontsource-variable/sofia-sans'; import '@fontsource-variable/sofia-sans-extra-condensed'; import './style.css';
import { motion } from 'motion/react';
import { useRef, useState } from 'react';
import { sunday, type BoardView, type DesignScreens, type TripView } from '../../core/app';
import { Act, MoreTools, Nav, Roster, SignInForm, TripActions } from '../../core/parts';
import { useWide } from '../../core/scene';
import { KeyRack, type Tag, type TagChain } from './rack';

/** Enamel colours: the plastic, then the stamping that reads on it. */
const ENAMEL = [['#7d1233', '#f9e9c8'], ['#006f78', '#f9f1dc'], ['#f04e1c', '#fff4dc'], ['#1b2a70', '#f6e7c6'], ['#f59db9', '#6b0f2c'], ['#1d5b36', '#f3ecc4']] as const;
const enamel = (index: number) => ENAMEL[index % ENAMEL.length];
const BLANK = ['#fbf4df', '#6b0f2c'] as const;

/** The motel lozenge: a long diamond with a hole at the top and one at the foot for the next tag. */
function Lozenge({ w, h, color, title, sub, big }: { w: number; h: number; color: readonly [string, string]; title: string; sub?: string; big?: boolean }) {
  const path = (inset: number) => `M${w / 2} ${inset} L${w - inset * 1.9} ${h / 2} L${w / 2} ${h - inset} L${inset * 1.9} ${h / 2}Z`; const size = Math.min(big ? h * 0.36 : 34, w * (big ? 0.92 : 0.8) / Math.max(4, title.length) * 2.15);
  return (
    <svg viewBox={`0 0 ${w} ${h}`} width={w} height={h} aria-hidden="true">
      <path d={path(13)} transform="translate(7 10)" fill="#5f6a12" stroke="#5f6a12" strokeWidth="22" strokeLinejoin="round" opacity=".38" />
      <path d={path(13)} fill={color[0]} stroke={color[0]} strokeWidth="22" strokeLinejoin="round" /><path d={path(16)} fill="none" stroke={color[1]} strokeWidth="1.6" strokeLinejoin="round" opacity=".8" />
      <circle cx={w / 2} cy={12} r="5" fill="#d6de57" /><circle cx={w / 2} cy={h - 12} r="5" fill="#d6de57" />
      <text x={w / 2} y={h / 2 + (sub ? size * 0.16 : size * 0.33)} textAnchor="middle" fill={color[1]} style={{ font: `800 ${size}px 'Sofia Sans Extra Condensed Variable'` }}>{title}</text>
      {sub && <text x={w / 2} y={h / 2 + size * 0.16 + 19} textAnchor="middle" fill={color[1]} style={{ font: `600 ${Math.min(17, w * 0.62 / sub.length * 2.3)}px 'Sofia Sans Extra Condensed Variable'` }}>{sub}</text>}
    </svg>
  );
}
/** The driver's own fob: a round of the same enamel, on the car key. */
function Fob({ color, title, sub }: { color: readonly [string, string]; title: string; sub: string }) {
  const size = Math.min(40, 250 / Math.max(5, title.length));
  return (
    <svg viewBox="0 0 190 176" width="190" height="176" aria-hidden="true">
      <g transform="translate(7 10)" fill="#5f6a12" opacity=".38"><circle cx="95" cy="100" r="68" /></g>
      <circle cx="95" cy="17" r="13" fill="none" stroke="#8d8a78" strokeWidth="5" /><circle cx="95" cy="100" r="70" fill={color[0]} /><circle cx="95" cy="100" r="62" fill="none" stroke={color[1]} strokeWidth="1.6" opacity=".8" /><circle cx="95" cy="42" r="5" fill="#d6de57" /><circle cx="95" cy="160" r="5" fill="#d6de57" />
      <text x="95" y="104" textAnchor="middle" fill={color[1]} style={{ font: `800 ${size}px 'Sofia Sans Extra Condensed Variable'` }}>{title}</text><text x="95" y="126" textAnchor="middle" fill={color[1]} style={{ font: "600 18px 'Sofia Sans Extra Condensed Variable'" }}>{sub}</text>
    </svg>
  );
}
const lozenge = (id: string, title: string, sub: string, color: readonly [string, string], more: Partial<Tag> = {}): Tag => ({ id, w: 212, h: 112, face: <Lozenge w={212} h={112} color={color} title={title} sub={sub} />, label: `${title}, ${sub}`, ...more });
const fob = (id: string, title: string, sub: string, color: readonly [string, string]): Tag => ({ id, w: 190, h: 176, face: <Fob color={color} title={title} sub={sub} /> });

function SignIn() {
  const wide = useWide(); const w = wide ? 470 : 216; const h = wide ? 232 : 108;
  const big = (id: string, title: string, i: number): Tag => ({ id, w, h, face: <Lozenge big w={w} h={h} color={enamel(i)} title={title} /> });
  return (
    <main className="front"><h1 className="sr">Chariot. Everyone gets to church.</h1>
      <KeyRack chains={[{ id: 'a', tags: [big('1', 'Everyone', 0), big('2', 'gets to', 2), big('3', 'church', 1)] }]} />
      <motion.div className="doortag" initial={{ rotate: -13 }} animate={{ rotate: 0 }} transition={{ type: 'spring', stiffness: 26, damping: 2.4 }}><i className="hook" /><SignInForm title="Check in" /></motion.div>
    </main>
  );
}
function Rides({ trips }: { trips: TripView[] }) {
  const [at, setAt] = useState(0); const trip = trips[Math.min(at, trips.length - 1)]; const mine = enamel(2);
  const tags: Tag[] = trip.stops.length ? [fob('car', trip.driver.split(' ')[0], trip.start || 'driving', enamel(1)), ...trip.stops.map((stop, i) => lozenge(`s${i}`, stop.mine ? 'You' : stop.name || stop.zone, stop.mine || stop.name ? stop.zone : 'pickup', stop.mine ? mine : enamel(1))), lozenge('church', trip.church, 'last stop', BLANK)]
    : [trip.state === 'driving' ? fob('car', 'You', `${trip.seats} seats`, enamel(1)) : lozenge('me', trip.canCancel ? 'You' : 'Nobody yet', trip.canCancel ? trip.pickup : 'ask for a ride', trip.canCancel ? mine : BLANK)];
  return (
    <><Nav /><main className="own"><KeyRack key={trip.churchId + trip.state} chains={[{ id: 'mine', tags }]} min={420} />
      <div className="say"><h1>{trip.headline}</h1><p>{trip.detail}</p><TripActions trip={trip} />{trips.length > 1 && <div className="churches">{trips.map((entry, i) => <button key={entry.churchId} type="button" aria-pressed={i === at} onClick={() => setAt(i)}>{entry.church}</button>)}</div>}</div></main></>
  );
}
function Board({ board }: { board: BoardView }) {
  const locked = board.published || !!board.busy; const roster = useRef<HTMLDivElement>(null);
  const cars: TagChain[] = board.cars.map(car => ({ id: car.id, tags: [fob(`d-${car.id}`, car.first, car.free ? `${car.free} of ${car.seats} free` : car.riders.length > car.seats ? 'too many' : 'full', enamel(car.index)), ...car.riders.map(person => lozenge(person.id, person.name, person.zone, enamel(car.index), { movable: !locked, picked: board.picked === person.id }))] }));
  const nails: TagChain[] = board.waiting.map(person => ({ id: `w-${person.id}`, tags: [lozenge(person.id, person.name, person.zone, BLANK, { movable: !locked, picked: board.picked === person.id })] }));
  const from = (id: string) => board.cars.find(car => car.riders.some(person => person.id === id))?.id ?? '';
  // Tap a tag, then tap one on the car it should join. Dragging does the same in one go.
  const tap = (id: string) => { const to = from(id); if (board.picked && board.picked !== id && to && from(board.picked) !== to) board.move(board.picked, to); else board.pick(id); };
  return (
    <><Nav /><main>
      <header className="head"><h1>{sunday(board.week)}</h1><p role="status">{board.picked ? 'Now tap the car they should join, or use the list below.' : board.status}</p><div className="acts"><Act action={board.actions.match} /><Act action={board.actions.publish} /><Act action={board.actions.send} /><MoreTools board={board} /></div></header>
      <KeyRack chains={[...cars, ...nails]} onTap={tap} onDrop={(id, chain) => { if (chain.startsWith('w-') || !chain) { if (from(id) && chain) board.move(id, ''); } else board.move(id, chain); }} />
      <div ref={roster}><Roster board={board} tint={index => enamel(index)[0]} /></div>
    </main></>
  );
}
export default { SignIn, Rides, Board } satisfies DesignScreens;
