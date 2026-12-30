import '@fontsource-variable/texturina'; import '@fontsource-variable/funnel-display'; import './style.css';
import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { sunday, type BoardView, type DesignScreens, type TripView } from '../../core/app';
import { dye } from '../../core/glass';
import type { Person } from '../../core/model';
import { Act, MoreTools, MoveMenu, Nav, SignInForm, TripActions, carLine, startLine } from '../../core/parts';
import { RoseScene, type Petal } from './scene';

const OPEN: Petal[] = Array.from({ length: 6 }, (_, i) => ({ id: `p${i}`, color: dye(i), driver: '', lights: [0, 1].map(k => ({ id: `${i}-${k}`, name: '', lit: 1 })) }));
/** With nobody driving there are still seats to imagine: clear glass, and the weather behind it. */
const EMPTY: Petal[] = OPEN.map(petal => ({ ...petal, lights: petal.lights.map(light => ({ ...light, lit: 0 })) }));

function SignIn() { return <><RoseScene petals={OPEN} chosen="" spin glow={1} fog={0.4} label="A lit rose window" /><main className="hall"><h1>Everyone gets to church</h1><SignInForm /></main></>; }

function Rides({ trips }: { trips: TripView[] }) {
  const [at, setAt] = useState(0); const trip = trips[Math.min(at, trips.length - 1)]; const mine = trip.stops.findIndex(stop => stop.mine); const wide = Math.max(1, Math.round(5 / Math.max(1, trip.stops.length)) * 2 - 1);
  // Here each petal is a stop on the way, clockwise in driving order, and yours is turned to face you.
  const petals: Petal[] = trip.stops.length ? trip.stops.map((stop, i) => ({ id: `s${i}`, driver: '', color: stop.mine ? '#f29a12' : dye([5, 0, 1, 3][i % 4]), lights: Array.from({ length: wide }, (_, k) => ({ id: `s${i}-${k}`, name: k === Math.floor(wide / 2) ? stop.mine ? 'You' : stop.name.split(' ')[0] || stop.zone : '', lit: 1 })) })) : EMPTY.map((petal, i) => i || !trip.canCancel ? petal : { ...petal, color: '#f29a12', lights: petal.lights.map(light => ({ ...light, lit: 1 })) });
  return (
    <><RoseScene key={trip.churchId + trip.state} petals={petals} chosen={trip.stops.length ? `s${Math.max(0, mine)}` : 'p0'} names glow={trip.stops.length ? 1 : 0.35} fog={trip.stops.length ? 0.04 : 0.76} label={`${trip.stops.length} stops lit`} /><Nav />
      <main className="hall ride"><h1>{trip.headline}</h1><p className="lead">{trip.detail}</p>
        {trip.stops.length > 0 && <ol className="route"><li>{startLine(trip)}</li>{trip.stops.map((stop, i) => <li key={i} className={stop.mine ? 'mine' : ''}>{stop.mine ? `${stop.zone}, that’s you` : stop.name ? `${stop.name}, ${stop.zone}` : stop.zone}</li>)}<li>{trip.church}</li></ol>}
        <TripActions trip={trip} />
        {trips.length > 1 && <div className="tabs">{trips.map((entry, i) => <button key={entry.churchId} type="button" aria-pressed={i === at} onClick={() => setAt(i)}>{entry.church}</button>)}</div>}
      </main></>
  );
}

function Board({ board }: { board: BoardView }) {
  const [chosen, setChosen] = useState(''); const waiting = board.waiting.length > 0;
  // Start on whoever still needs a seat. Once everyone has one, start on the first car.
  useEffect(() => { setChosen(now => board.cars.some(car => car.id === now) || (now === 'waiting' && waiting) ? now : waiting ? 'waiting' : board.cars[0]?.id ?? ''); }, [board.cars, waiting]);
  const petals = useMemo((): Petal[] => board.cars.length ? board.cars.map(car => ({ id: car.id, color: dye(car.index), driver: car.first, lights: Array.from({ length: Math.max(car.seats, car.riders.length) }, (_, i) => { const person = car.riders[i]; return { id: person?.id ?? `${car.id}-${i}`, name: person?.first ?? '', lit: person ? 1 : 0 }; }) })) : EMPTY, [board.cars]);
  const car = board.cars.find(entry => entry.id === chosen); const picked = [...board.waiting, ...board.cars.flatMap(entry => entry.riders)].find(person => person.id === board.picked);
  const choose = (id: string) => { if (!board.cars.some(entry => entry.id === id)) return; if (board.picked) board.move(board.picked, id); setChosen(id); };
  const Row = ({ person }: { person: Person }) => <li><button type="button" className="who" aria-pressed={board.picked === person.id} onClick={() => board.pick(person.id)}><strong>{person.name}</strong><span>{person.zone}</span></button><MoveMenu board={board} person={person} /></li>;
  return (
    <><RoseScene petals={petals} chosen={car?.id ?? board.cars[0]?.id ?? ''} hot={board.picked} names glow={0.25 + board.settled * 0.75} fog={0.78 - board.settled * 0.75} waiting={board.waiting.map(person => person.id)} onChoose={choose} onPick={board.pick} label={`A rose window with ${board.seated} of ${board.riders} riders lit`} /><Nav />
      <main className="hall board">
        <header><h1>{sunday(board.week)}</h1><p className="lead" role="status">{picked ? `Choose a car for ${picked.first}.` : board.status}</p><div className="acts"><Act action={board.actions.match} /><Act action={board.actions.publish} /><Act action={board.actions.send} /><MoreTools board={board} /></div></header>
        <div className="tabs" role="group" aria-label="Turn the window to">{waiting && <button type="button" aria-pressed={chosen === 'waiting'} onClick={() => setChosen('waiting')}>{`Waiting (${board.waiting.length})`}</button>}{board.cars.map(entry => <button key={entry.id} type="button" style={{ '--glass': dye(entry.index) } as CSSProperties} aria-pressed={chosen === entry.id} onClick={() => choose(entry.id)}><i />{entry.first}</button>)}</div>
        {chosen === 'waiting' && <section className="who-list many"><ul>{board.waiting.map(person => <Row key={person.id} person={person} />)}</ul></section>}
        {car && <section className="who-list" key={car.id}><h2>{car.name}</h2><p>{carLine(car)}</p><ol>{car.riders.map(person => <Row key={person.id} person={person} />)}</ol></section>}
        {!board.cars.length && <p className="lead">Nobody is down to drive yet. Open “Drivers and more” to add a driver.</p>}
      </main></>
  );
}
export default { SignIn, Rides, Board } satisfies DesignScreens;
