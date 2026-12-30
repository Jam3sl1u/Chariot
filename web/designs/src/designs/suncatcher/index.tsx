import '@fontsource-variable/familjen-grotesk'; import './style.css';
import { useCallback, useMemo, useState, type CSSProperties } from 'react';
import { sunday, type BoardView, type DesignScreens, type TripView } from '../../core/app';
import type { Point } from '../../core/geometry';
import { dye } from '../../core/glass';
import { Act, MoreTools, Nav, Roster, SignInForm, TripActions, startLine } from '../../core/parts';
import { useWide } from '../../core/scene';
import { MobileScene, spread, type Branch, type Leaf } from './scene';

const SAMPLE: Branch[] = [4, 3, 5, 3].map((n, i) => ({ id: `c${i}`, name: '', color: dye([0, 1, 2, 3][i]), seats: n, leaves: Array.from({ length: n }, (_, k) => ({ id: `l${i}${k}`, name: '', color: k === 1 ? dye(i + 4) : undefined })) }));

function SignIn() {
  const wide = useWide(); const fit = useCallback((width: number) => wide ? { scale: width * 0.62 / spread(4), at: [width * 0.155, 0] as Point } : { scale: width / spread(4), at: [0, 0] as Point }, [wide]);
  return <><MobileScene branches={SAMPLE} fit={fit} label="A glass mobile turning in the sun" /><main className="door"><h1>Everyone gets to church</h1><SignInForm /></main></>;
}
function Rides({ trips }: { trips: TripView[] }) {
  const [at, setAt] = useState(0); const trip = trips[Math.min(at, trips.length - 1)]; const wide = useWide(); const seated = trip.state === 'seated' || trip.state === 'driving';
  const branches = useMemo((): Branch[] => seated ? [{ id: 'car', name: trip.state === 'driving' ? 'You' : trip.driver.split(' ')[0], color: dye(1), seats: Math.max(trip.seats, trip.stops.length), leaves: trip.stops.map((stop, i): Leaf => ({ id: `s${i}`, name: stop.mine ? 'You' : stop.name.split(' ')[0] || `Stop ${i + 1}`, color: stop.mine ? '#ffb21a' : undefined, big: stop.mine })) }] : [], [trip, seated]);
  const ledge = useMemo((): Leaf[] => seated || !trip.canCancel ? [] : [{ id: 'me', name: 'You', color: '#ffb21a', big: true }], [trip, seated]);
  const fit = useCallback((width: number) => wide ? { scale: 1.5, at: [width * 0.26, seated ? 0.3 : 0] as Point } : { scale: 0.95, at: [0, 0] as Point }, [wide, seated]);
  return (
    <><MobileScene key={trip.churchId + trip.state} branches={branches} ledge={ledge} ledgeAlways={!seated} fit={fit} label={trip.headline} /><Nav />
      <main className="door mine"><h1>{trip.headline}</h1><p className="lead">{trip.detail}</p>
        {trip.stops.length > 0 && <ol>{[startLine(trip), ...trip.stops.map(stop => stop.mine ? `You get in at ${stop.zone}` : `${stop.name || 'Another rider'} gets in at ${stop.zone}`), `Everyone arrives at ${trip.church}`].map((line, i) => <li key={i} className={trip.stops[i - 1]?.mine ? 'you' : ''}>{line}</li>)}</ol>}
        <TripActions trip={trip} />{trips.length > 1 && <div className="churches">{trips.map((entry, i) => <button key={entry.churchId} type="button" aria-pressed={i === at} onClick={() => setAt(i)}>{entry.church}</button>)}</div>}
      </main></>
  );
}
/** Says in words what the tilt shows. */
function balance(board: BoardView) {
  const cars = board.cars.filter(car => car.seats || car.riders.length); if (cars.length < 2 || !board.seated) return '';
  const most = cars.reduce((a, b) => b.riders.length > a.riders.length ? b : a); const least = cars.reduce((a, b) => b.riders.length < a.riders.length ? b : a); const gap = most.riders.length - least.riders.length;
  return gap === 0 ? 'Every car carries the same.' : gap === 1 ? 'The cars are nearly even.' : `${most.first} has ${gap} more riders than ${least.first}.`;
}
function Board({ board }: { board: BoardView }) {
  const wide = useWide(); const cars = board.cars.length;
  const branches = useMemo(() => board.cars.map((car): Branch => ({ id: car.id, name: car.first, color: dye(car.index), seats: car.seats, leaves: car.riders.map(person => ({ id: person.id, name: person.first })) })), [board.cars]); const ledge = useMemo(() => board.waiting.map((person): Leaf => ({ id: person.id, name: person.first })), [board.waiting]);
  const fit = useCallback((width: number) => { const room = wide ? width * (cars > 2 ? 0.7 : 0.6) : width; const scale = Math.min(wide ? 1.22 : 1, room / spread(cars)); return { scale, at: [wide ? (width - room) / 2 - width * 0.03 : 0, 0] as Point }; }, [wide, cars]);
  const seatOf = (id: string) => board.cars.find(car => car.riders.some(person => person.id === id))?.id ?? '';
  return (
    <><div className="scroller"><div className="room" style={{ '--cars': cars } as CSSProperties}><MobileScene branches={branches} ledge={ledge} hot={board.picked} fit={fit} locked={board.published || !!board.busy} onPick={board.pick} onHang={(id, car) => { if (seatOf(id) !== car) board.move(id, car); }} label={`A mobile of ${cars} cars with ${board.seated} riders hanging and ${board.waiting.length} on the ledge`} /></div></div><Nav />
      <main><header className="head"><h1>{sunday(board.week)}</h1><p className="lead" role="status">{board.picked ? 'Now choose a car to hang them from.' : `${board.status} ${board.published ? '' : balance(board)}`}</p><div className="acts"><Act action={board.actions.match} /><Act action={board.actions.publish} /><Act action={board.actions.send} /><MoreTools board={board} /></div></header>
        <Roster board={board} tint={dye} /></main></>
  );
}
export default { SignIn, Rides, Board } satisfies DesignScreens;
