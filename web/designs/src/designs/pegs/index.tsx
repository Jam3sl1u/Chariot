import '@fontsource-variable/gabarito'; import './style.css';
import { useState } from 'react';
import { sunday, type BoardView, type DesignScreens, type TripView } from '../../core/app';
import type { Person } from '../../core/model';
import { Act, MoreTools, MoveMenu, Nav, PlaceHere, SignInForm, TripActions } from '../../core/parts';
import { paint } from '../../core/toys';
import { PegBoard, PegHero, PegTrip } from './scene';

function SignIn() { return <main className="box"><h1 aria-label="Chariot. Everyone gets to church."><span aria-hidden="true">Chariot</span></h1><PegHero /><SignInForm title="Hop in" /></main>; }

function Rides({ trips }: { trips: TripView[] }) {
  const [at, setAt] = useState(0); const trip = trips[Math.min(at, trips.length - 1)];
  return (
    <main className="box ride"><PegTrip trip={trip} /><Nav />
      <div className="say"><h1>{trip.headline}</h1><p>{trip.detail}</p><TripActions trip={trip} />
        {trip.stops.some(stop => stop.name) && trip.state === 'driving' && <ol>{trip.stops.map((stop, i) => <li key={i}><strong>{stop.name}</strong> {stop.zone}</li>)}</ol>}
        {trips.length > 1 && <div className="churches">{trips.map((entry, i) => <button key={entry.churchId} type="button" aria-pressed={i === at} onClick={() => setAt(i)}>{entry.church}</button>)}</div>}
      </div>
    </main>
  );
}
function Board({ board }: { board: BoardView }) {
  const Row = ({ person }: { person: Person }) => <li><button type="button" aria-pressed={board.picked === person.id} onClick={() => board.pick(person.id)}><strong>{person.name}</strong> {person.zone}</button><MoveMenu board={board} person={person} /></li>;
  return (
    <main className="box game">
      <Nav />
      <section className="table">
        <div className="score"><h1>{sunday(board.week)}</h1><p role="status">{board.picked ? 'Now choose a car.' : board.status}</p></div>
        <PegBoard board={board} />
        <div className="acts"><Act action={board.actions.match} /><Act action={board.actions.publish} /><Act action={board.actions.send} /><MoreTools board={board} /></div>
      </section>
      <section className="roster" aria-label="Everyone, by car">
        {board.waiting.length > 0 && <div className="wait"><h2>Waiting for a seat</h2><ul>{board.waiting.map(person => <Row key={person.id} person={person} />)}</ul></div>}
        {board.cars.map(car => <div key={car.id} style={{ '--car': paint(car.index) } as React.CSSProperties}><h2>{`${car.name}’s car`}</h2><p>{`From ${car.home || 'no location yet'}, ${car.free ? `${car.free} of ${car.seats} free` : car.riders.length > car.seats ? 'over capacity' : 'full'}`}</p><ul>{car.riders.map(person => <Row key={person.id} person={person} />)}</ul><PlaceHere board={board} car={car} /></div>)}
      </section>
    </main>
  );
}
export default { SignIn, Rides, Board } satisfies DesignScreens;
