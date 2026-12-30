import '@fontsource-variable/funnel-display'; import './style.css';
import { motion } from 'motion/react';
import { Children, isValidElement, useState, type ReactNode } from 'react';
import { sunday, type Action, type BoardView, type DesignScreens, type TripView } from '../../core/app';
import { Hills } from '../../core/hills';
import { count, list, type Person } from '../../core/model';
import { MoreTools, MoveMenu, Nav, SignInForm, TripActions } from '../../core/parts';
import { Stage, useStill } from '../../core/scene';

const Morning = ({ fog }: { fog: number }) => <Stage dpr={0.8} gl={{ antialias: false }}><Hills fog={fog} /></Stage>;

/** A line that comes out of the fog word by word. Each line does this once, when it is first read. */
function Line({ children, as: Tag = 'p', from = 0, className }: { children: ReactNode; as?: 'p' | 'h1'; from?: number; className?: string }) {
  const still = useStill(); let i = 0;
  const word = (node: ReactNode, key: string) => <motion.span key={key} className="word" initial={still ? false : { opacity: 0, filter: 'blur(14px)' }} animate={{ opacity: 1, filter: 'blur(0px)' }} transition={{ duration: 0.9, delay: from + i++ * 0.028, ease: [0.2, 0.7, 0.2, 1] }}>{node}</motion.span>;
  return <Tag className={className}>{Children.toArray(children).map((child, at) => isValidElement(child) ? word(child, `n${at}`) : String(child).split(/(\s+)/).map((part, j) => /^\s*$/.test(part) ? part : word(part, `${at}-${j}`)))}</Tag>;
}
/** A name in a sentence that is also the control for moving that person. */
const Name = ({ board, person }: { board: BoardView; person: Person }) => <span className="name"><MoveMenu board={board} person={person} />{person.first}</span>;
const Do = ({ action, children }: { action: Action; children: string }) => <button type="button" className={`do${action.main ? ' next' : ''}`} disabled={action.disabled} aria-label={action.label} onClick={action.run}>{children}</button>;
const spot = (zone: string) => /not listed|no pickup/i.test(zone) ? ' with no pickup spot listed' : ` at ${zone}`;
/** Commas and an "and", around elements instead of strings. */
const series = (nodes: ReactNode[]) => nodes.flatMap((node, i) => [i === 0 ? '' : i === nodes.length - 1 ? ' and ' : ', ', node]);

function SignIn() { return <><Morning fog={0.42} /><main className="sheet"><Line as="h1">Everyone gets to church.</Line><SignInForm phoneLabel="My phone number is" passwordLabel="and my password is" submit="Sign me in" /></main></>; }

function Rides({ trips }: { trips: TripView[] }) {
  const [at, setAt] = useState(0); const trip = trips[Math.min(at, trips.length - 1)]; const names = trip.stops.map(stop => stop.mine ? `you at ${stop.zone}` : stop.name ? `${stop.name.split(' ')[0]} at ${stop.zone}` : `another rider at ${stop.zone}`);
  return (
    <><Morning fog={trip.state === 'seated' || (trip.state === 'driving' && trip.stops.length > 0) ? 0.05 : trip.state === 'asked' || trip.state === 'driving' ? 0.45 : 0.95} /><Nav />
      <main className="sheet" key={trip.churchId + trip.state}>
        <Line as="h1">{`${trip.headline}${/[?.]$/.test(trip.headline) ? '' : '.'}`}</Line><Line from={0.3}>{trip.detail}</Line>
        {names.length > 0 && <Line from={0.5} className="quiet">{`The car starts at ${trip.start}, stops for ${list(names)}, then goes on to ${trip.church}.`}</Line>}
        <TripActions trip={trip} />
        {trips.length > 1 && <p className="quiet churches">{trips.map((entry, i) => <button key={entry.churchId} type="button" aria-pressed={i === at} onClick={() => setAt(i)}>{entry.church}</button>)}</p>}
      </main></>
  );
}
function Board({ board }: { board: BoardView }) {
  const { actions } = board; const status = board.riders === 0 ? 'Nobody has asked for a ride yet.' : board.waiting.length === 0 ? 'Everyone has a seat.' : board.planned ? `${count(board.waiting.length, 'person', 'people')} still need${board.waiting.length === 1 ? 's' : ''} a seat.` : `${count(board.riders, 'person', 'people')} need${board.riders === 1 ? 's' : ''} a seat.`;
  return (
    <><Morning fog={board.riders ? 1 - board.settled * 0.97 : 0.7} /><Nav />
      <main className="sheet">
        <Line as="h1" key={status}>{/^\d/.test(status) ? `It’s ${sunday(board.week)}, and ${status}` : `It’s ${sunday(board.week)}. ${status}`}</Line>
        <div className="todo">{board.published ? <>Riders and drivers can see their cars. You can <Do action={actions.send}>{board.unsent ? `send ${count(board.unsent, 'result')}` : 'send results'}</Do> or <Do action={actions.publish}>reopen the week</Do>.</> : <>You can <Do action={actions.match}>{board.planned ? 'match new riders' : 'match everyone'}</Do>, <Do action={actions.publish}>publish</Do> or <Do action={actions.send}>{board.unsent ? `send ${count(board.unsent, 'result')}` : 'send results'}</Do>.</>} <MoreTools board={board} label="Drivers and more" /></div>
        {board.waiting.length > 0 && <Line from={0.25} key={`w${board.waiting.length}`}>{series(board.waiting.map(person => <span key={person.id}><Name board={board} person={person} />{spot(person.zone)}</span>))}{` ${board.waiting.length === 1 ? 'is' : 'are'} waiting.`}</Line>}
        {board.cars.map((car, i) => <Line key={`${car.id}${car.riders.map(person => person.id)}`} from={0.35 + i * 0.12}><strong>{car.name}</strong>{car.riders.length ? ` leaves ${car.home} and picks up ` : ` can leave from ${car.home || 'an unknown spot'}, with nobody to pick up yet`}{car.riders.length ? series(car.riders.map(person => <span key={person.id}><Name board={board} person={person} />{person.zone === car.home ? ' right there' : spot(person.zone)}</span>)) : ''}{car.free ? `. ${count(car.free, 'seat')} still free.` : car.riders.length > car.seats ? `. That’s ${car.riders.length - car.seats} too many.` : '. The car is full.'}</Line>)}
        {!board.cars.length && <Line from={0.35}>Nobody has offered to drive yet.</Line>}
      </main></>
  );
}
export default { SignIn, Rides, Board } satisfies DesignScreens;
