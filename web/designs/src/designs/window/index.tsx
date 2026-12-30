import '@fontsource-variable/texturina'; import '@fontsource-variable/schibsted-grotesk'; import './style.css';
import { useMemo, useState } from 'react';
import { sunday, type BoardView, type DesignScreens, type TripView } from '../../core/app';
import type { Point } from '../../core/geometry';
import { dye } from '../../core/glass';
import type { Person } from '../../core/model';
import { Act, MoreTools, MoveMenu, Nav, PlaceHere, SignInForm, TripActions, startLine } from '../../core/parts';
import { SunriseScene, WindowScene, type Bay } from './scene';

function SignIn() {
  return <><SunriseScene /><main className="hall"><div className="wall"><h1>Everyone gets to church</h1><SignInForm /></div></main></>;
}

function Rides({ trips }: { trips: TripView[] }) {
  const [at, setAt] = useState(0); const trip = trips[Math.min(at, trips.length - 1)];
  const seats = Math.max(trip.seats, trip.stops.length);
  // One light per seat, stacked from the start of the drive at the sill to the last stop at the point.
  const bays: Bay[] = seats ? Array.from({ length: seats }, (_, i) => ({ id: String(i), at: [i % 2 ? 0.5 : -0.5, -3.3 + (i + 0.5) * 6.2 / seats] as Point, color: trip.stops[i]?.mine ? '#f29a12' : dye(i % 2 ? 1 : 3), lit: trip.stops[i] ? 1 : 0 }))
    : [[0, 0.4], [-1, -3], [1, -3], [0, 3.3], [-1.2, -0.4], [1.2, -0.4]].map((point, i) => ({ id: String(i), at: point as Point, color: '#f29a12', lit: i === 0 && trip.canCancel ? 1 : 0 }));
  return (
    <>
      <WindowScene bays={bays} hot="" label={`${trip.stops.length} of ${seats} seats lit`} /><Nav />
      <main className="hall"><div className="wall">
        <h1>{trip.headline}</h1><p className="lead">{trip.detail}</p>
        {trip.stops.length > 0 && <ol className="route"><li>{startLine(trip)}</li>{trip.stops.map((stop, i) => <li key={i} className={stop.mine ? 'mine' : ''}>{stop.name && !stop.mine ? <><strong>{stop.name}</strong> {stop.zone}</> : <strong>{stop.mine ? `${stop.zone}, that’s you` : stop.zone}</strong>}</li>)}<li>{trip.church}</li></ol>}
        <TripActions trip={trip} />
        {trips.length > 1 && <div className="churches">{trips.map((entry, i) => <button key={entry.churchId} type="button" aria-pressed={i === at} onClick={() => setAt(i)}>{entry.church}</button>)}</div>}
      </div></main>
    </>
  );
}

function Board({ board }: { board: BoardView }) {
  const [over, setOver] = useState('');
  const people = useMemo(() => [...board.waiting.map(person => ({ person, car: -1 })), ...board.cars.flatMap(car => car.riders.map(person => ({ person, car: car.index })))], [board.cars, board.waiting]);
  // A rider's place in the window is where they wait on the map, so the order must not depend on their car.
  const bays = useMemo(() => {
    const zones = new Map(board.zones.filter(zone => zone.latitude !== null).map(zone => [zone.zoneName, zone])); const all = [...zones.values()];
    const [south, north] = [Math.min(...all.map(z => z.latitude!)), Math.max(...all.map(z => z.latitude!))]; const [west, east] = [Math.min(...all.map(z => z.longitude!)), Math.max(...all.map(z => z.longitude!))];
    return [...people].sort((a, b) => a.person.id.localeCompare(b.person.id)).map(({ person, car }, i): Bay => { const zone = zones.get(person.zone); return { id: person.id, at: zone ? [((zone.longitude! - west) / (east - west) - .5) * 3 + Math.sin(i * 9) * .1, ((zone.latitude! - south) / (north - south) - .5) * 6.4 + Math.cos(i * 7) * .1] : [Math.sin(i) * 1.2, -3.6], color: car < 0 ? '#9aa8ac' : dye(car), lit: car < 0 ? 0 : 1 }; });
  }, [people, board.zones]);
  const hot = board.picked || over; const hovered = people.find(entry => entry.person.id === over)?.person;
  const Row = ({ person }: { person: Person }) => (
    <li className={hot === person.id ? 'hot' : ''} onMouseEnter={() => setOver(person.id)} onMouseLeave={() => setOver('')}>
      <button type="button" className="who" aria-pressed={board.picked === person.id} onClick={() => board.pick(person.id)}><strong>{person.name}</strong> <span>{person.zone}</span></button><MoveMenu board={board} person={person} />
    </li>
  );
  return (
    <>
      <WindowScene bays={bays} hot={hot} onOver={setOver} onPick={board.pick} label={`A window with ${board.seated} of ${board.riders} riders lit`} /><Nav />
      <main className="hall board"><div className="wall">
        <header><h1>{sunday(board.week)}</h1><p className="lead" role="status">{hovered ? `${hovered.name}, waiting at ${hovered.zone}` : board.status}</p></header>
        <div className="acts"><Act action={board.actions.match} /><Act action={board.actions.publish} /><Act action={board.actions.send} /><MoreTools board={board} /></div>
        <div className="cars">
          {board.waiting.length > 0 && <section className="waiting"><h2><i />Waiting</h2><ul>{board.waiting.map(person => <Row key={person.id} person={person} />)}</ul></section>}
          {board.cars.map(car => <section key={car.id} style={{ '--glass': dye(car.index) } as React.CSSProperties}>
            <h2><i />{car.name}</h2><p className="from">{`From ${car.home || 'no location yet'}. ${car.free ? `${car.free} of ${car.seats} seats free.` : car.riders.length > car.seats ? `${car.riders.length - car.seats} over capacity.` : 'Full.'}`}</p>
            <ul>{car.riders.map(person => <Row key={person.id} person={person} />)}</ul><PlaceHere board={board} car={car} />
          </section>)}
          {!board.cars.length && <p>No drivers yet. Open “Drivers and more” to add one.</p>}
        </div>
      </div></main>
    </>
  );
}
export default { SignIn, Rides, Board } satisfies DesignScreens;
