import '@fontsource-variable/overpass'; import './style.css';
import { useGSAP } from '@gsap/react'; import gsap from 'gsap';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { sunday, type BoardView, type DesignScreens, type TripView } from '../../core/app';
import { miles, type Person } from '../../core/model';
import { Act, MoreTools, MoveMenu, Nav, PlaceHere, SignInForm, TripActions } from '../../core/parts';
import { useWide } from '../../core/scene';
import { MessageSign } from './matrix';
import { Freeway } from './scene';

/** The headlight: every sign's lettering is painted with one gradient that is fixed to the window and centred here. */
function useHeadlight() {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => { const aim = (event: PointerEvent) => { root.current?.style.setProperty('--hx', `${event.clientX}px`); root.current?.style.setProperty('--hy', `${event.clientY}px`); }; addEventListener('pointermove', aim, { passive: true }); return () => removeEventListener('pointermove', aim); }, []);
  return root;
}
/** Signs start small at the vanishing point and arrive at full size, the way they do from the driver's seat. */
function Drive({ children, className }: { children: ReactNode; className: string }) {
  const root = useHeadlight();
  useGSAP(() => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    gsap.utils.toArray<HTMLElement>('.arrive').forEach((sign, i) => { const box = sign.getBoundingClientRect(); gsap.from(sign, { x: innerWidth / 2 - (box.left + box.width / 2), y: innerHeight * 0.74 - box.top, scale: 0.02, transformOrigin: '50% 0%', duration: 1.25, delay: 0.1 + i * 0.13, ease: 'expo.in', clearProps: 'transform' }); });
  }, { scope: root });
  return <div ref={root} className={`road ${className}`}><Freeway />{children}</div>;
}
function Sign({ tab, className = '', children }: { tab?: string; className?: string; children: ReactNode }) { return <section className={`sign arrive ${className}`}>{tab && <span className="tab">{tab}</span>}<div className="face">{children}</div></section>; }
const Arrow = () => <svg className="down" viewBox="0 0 60 60" aria-hidden="true"><path d="M23 2h14v28h15L30 58 8 30h15z" /></svg>;

function SignIn() {
  return <Drive className="entry"><main className="gantry"><Sign tab="Sunday" className="big"><h1>Everyone gets to church</h1><div className="arrows"><Arrow /><Arrow /></div></Sign><Sign className="form"><SignInForm /></Sign></main></Drive>;
}
function Rides({ trips }: { trips: TripView[] }) {
  const [at, setAt] = useState(0); const trip = trips[Math.min(at, trips.length - 1)];
  return (
    <Drive className="mine"><Nav /><main className="gantry">
      <Sign tab={sunday(trip.week)} className="big"><h1>{trip.headline}</h1><p>{trip.detail}</p><TripActions trip={trip} /></Sign>
      {trip.stops.length > 0 && <Sign className="stops"><ol><li><strong>{trip.start || 'Start'}</strong><span>{trip.state === 'driving' ? 'You start here' : `${trip.driver} starts here`}</span></li>{trip.stops.map((stop, i) => <li key={i} className={stop.mine ? 'only' : ''}><strong>{stop.mine ? 'Your stop' : stop.name || stop.zone}</strong><span>{stop.mine || stop.name ? stop.zone : 'Pickup'}</span></li>)}<li><strong>{trip.church}</strong><Arrow /></li></ol></Sign>}
      {trips.length > 1 && <div className="churches">{trips.map((entry, i) => <button key={entry.churchId} type="button" className="act" aria-pressed={i === at} onClick={() => setAt(i)}>{entry.church}</button>)}</div>}
    </main></Drive>
  );
}
function Board({ board }: { board: BoardView }) {
  const wide = useWide(700); const zones = new Map(board.zones.map(zone => [zone.zoneName, zone]));
  const Row = ({ person, distance }: { person: Person; distance?: string }) => <li className={board.picked === person.id ? 'picked' : ''}><button type="button" className="who" aria-pressed={board.picked === person.id} onClick={() => board.pick(person.id)}><strong>{person.name}</strong><span>{person.zone}</span></button>{distance && <b className="mi">{distance}</b>}<MoveMenu board={board} person={person} /></li>;
  return (
    <Drive className="week"><Nav />
      <main>
        <div className="arrive board-sign"><MessageSign columns={wide ? 28 : 17} lines={[sunday(board.week, { weekday: 'long', month: 'long', day: 'numeric' }), board.picked ? 'Now choose a car' : board.status]} /></div>
        <div className="acts"><Act action={board.actions.match} /><Act action={board.actions.publish} /><Act action={board.actions.send} /><MoreTools board={board} /></div>
        <div className="gantry">
          {board.waiting.length > 0 && <Sign className="works" tab={`${board.waiting.length} waiting`}><h2>Need a seat</h2><ul>{board.waiting.map(person => <Row key={person.id} person={person} />)}</ul></Sign>}
          {board.cars.map(car => {
            let from = zones.get(car.home); let total = 0;
            return <Sign key={car.id} tab={car.free ? `${car.free} of ${car.seats} seats free` : car.riders.length > car.seats ? 'Over capacity' : 'Full'}>
              <h2>{car.name}</h2><p className="from">{`from ${car.home || 'no location yet'}`}</p>
              <ul>{car.riders.map(person => { const next = zones.get(person.zone); if (from && next) total += miles(from, next); from = next ?? from; return <Row key={person.id} person={person} distance={`${total.toFixed(1)} mi`} />; })}</ul>
              {!car.riders.length && !board.picked && <p className="none">No riders yet</p>}<PlaceHere board={board} car={car} />
            </Sign>;
          })}
        </div>
      </main>
    </Drive>
  );
}
export default { SignIn, Rides, Board } satisfies DesignScreens;
