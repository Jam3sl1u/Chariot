import '@fontsource-variable/overpass'; import './style.css';
import { useMemo, useRef, useState } from 'react';
import { sunday, type BoardView, type DesignScreens, type TripView } from '../../core/app';
import { along, space } from '../../core/model';
import { Act, MoreTools, Nav, Roster, SignInForm, TripActions } from '../../core/parts';
import { paint } from '../../core/toys';
import { LanesScene, REACH, RoadHero, plot, useMorning, type Morning, type Road } from './scene';

/** Play, pause and scrub the morning. */
function Player({ morning, clock, label }: { morning: Morning; clock: React.RefObject<HTMLInputElement | null>; label: string }) {
  const [playing, setPlaying] = useState(false); const { timeline } = morning;
  const toggle = () => { if (playing) { timeline.pause(); setPlaying(false); return; } if (matchMedia('(prefers-reduced-motion: reduce)').matches) { timeline.progress(timeline.progress() < 1 ? 1 : 0); return; } timeline.eventCallback('onComplete', () => setPlaying(false)); if (timeline.progress() >= 1) timeline.restart(); else timeline.play(); setPlaying(true); };
  return (
    <div className="player"><button type="button" className="play" onClick={toggle}><svg viewBox="0 0 24 24" aria-hidden="true">{playing ? <path d="M6 4h4v16H6zM14 4h4v16h-4z" /> : <path d="M7 3.5v17L21 12z" />}</svg>{playing ? 'Pause' : label}</button>
      <span>Home</span><input ref={clock} type="range" min={0} max={1000} defaultValue={0} aria-label="Time through the drive" onChange={event => { timeline.pause(); setPlaying(false); timeline.progress(Number(event.target.value) / 1000); }} onPointerUp={event => event.currentTarget.blur()} /><span>Church</span></div>
  );
}
/** Long place names take two lines on a sign. */
const wrap = (name: string) => { if (name.length < 15) return name; const cuts = [...name.matchAll(/ /g)].map(match => match.index).sort((a, b) => Math.abs(a - name.length / 2) - Math.abs(b - name.length / 2)); return cuts.length ? `${name.slice(0, cuts[0])}\n${name.slice(cuts[0] + 1)}` : name; };
function SignIn() { return <><RoadHero /><main className="ramp"><h1 className="sr">Everyone gets to church</h1><SignInForm /></main></>; }

function Rides({ trips }: { trips: TripView[] }) {
  const [at, setAt] = useState(0); const trip = trips[Math.min(at, trips.length - 1)]; const clock = useRef<HTMLInputElement>(null);
  const roads = useMemo((): Road[] => { const rides = trip.state === 'seated' || trip.state === 'driving'; const n = trip.stops.length;
    const halts = rides ? trip.stops.map((stop, i) => ({ id: `s${i}`, x: -6 + (i + 0.5) * 13 / n, name: stop.mine ? 'You' : stop.name.split(' ')[0], sign: wrap(stop.zone), mine: stop.mine })) : trip.canCancel ? [{ id: 'me', x: 0, name: 'You', sign: trip.pickup || 'Your stop', mine: true }] : [];
    return [{ id: 'trip', index: 1, driver: trip.driver, seats: Math.max(trip.seats, n, 1), plate: trip.state === 'driving' ? 'You' : trip.driver.split(' ')[0] || 'Driver', you: trip.state === 'driving', halts, car: rides }]; }, [trip]);
  const morning = useMorning(roads);
  return (
    <><Nav /><main className="own"><div className="say"><h1>{trip.headline}</h1><p>{trip.detail}</p><TripActions trip={trip} />{trips.length > 1 && <div className="churches">{trips.map((entry, i) => <button key={entry.churchId} type="button" aria-pressed={i === at} onClick={() => setAt(i)}>{entry.church}</button>)}</div>}</div>
      <div className="scroller"><div className="strip"><LanesScene key={trip.churchId + trip.state} roads={roads} morning={morning} church={trip.church} clock={clock} label={trip.headline} frame={{ width: 28.6, near: 2.6, far: -3.4, x: 0.9 }} /></div></div>
      {trip.stops.length > 0 && <Player morning={morning} clock={clock} label="Watch the drive" />}
    </main></>
  );
}

function Board({ board }: { board: BoardView }) {
  const clock = useRef<HTMLInputElement>(null);
  const roads = useMemo((): Road[] => {
    const far = board.cars.map(car => along(car.home, car.riders.map(person => person.zone), board.zones)); const longest = Math.max(0.1, ...far.flat());
    return board.cars.map((car, i) => { const x = space(far[i], longest, REACH.span, REACH.least); return { id: car.id, index: car.index, driver: car.name, car: true, seats: Math.max(car.seats, car.riders.length), plate: `${car.first}, ${car.free ? `${car.free} free` : car.riders.length > car.seats ? 'too many' : 'full'}`, halts: car.riders.map((person, k) => ({ id: person.id, name: person.first, x: -6.6 + x[k], sign: `${wrap(person.zone)}\n${far[i][k].toFixed(1)} miles` })) }; });
  }, [board.cars, board.zones]);
  const morning = useMorning(roads); const seatOf = (id: string) => board.cars.find(car => car.riders.some(person => person.id === id))?.id ?? '';
  return (
    <><Nav /><main>
      <header className="head"><h1>{sunday(board.week)}</h1><p role="status">{board.picked ? 'Now choose a lane.' : board.status}</p><div className="acts"><Act action={board.actions.match} /><Act action={board.actions.publish} /><Act action={board.actions.send} /><MoreTools board={board} /></div></header>
      {roads.length ? <div className="scroller"><div className="strip" style={{ '--tall': plot(roads, board.waiting.length).height } as React.CSSProperties}>
        <LanesScene roads={roads} morning={morning} church={board.church} clock={clock} picked={board.picked} locked={board.published || !!board.busy} waiting={board.waiting.map(person => ({ id: person.id, name: person.first }))} onPick={board.pick} onMove={(id, car) => { if (seatOf(id) !== car) board.move(id, car); }} label={`${roads.length} lanes with ${board.seated} riders seated and ${board.waiting.length} waiting`} />
      </div></div> : <p className="none">No drivers yet. Open “Drivers and more” to add one.</p>}
      {board.seated > 0 && <div className="under"><Player morning={morning} clock={clock} label="Play Sunday morning" /><p>Stops are in pickup order. Miles are in a straight line from the driver’s start.</p></div>}
      <Roster board={board} tint={paint} />
    </main></>
  );
}
export default { SignIn, Rides, Board } satisfies DesignScreens;
