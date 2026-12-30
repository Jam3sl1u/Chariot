import { useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import type { BoardView } from '../../core/app';
import type { Trip } from '../../core/model';
import { Stage, damp, useStill, useWide } from '../../core/scene';
import { Peg, Studio, ToyCar, carLength, paint, seatAt, type Spot } from '../../core/toys';

const IVORY = '#fff3e2'; const YOU = '#ffd21f'; const GAP = 4.1; const PARK = 0.6;

/** Points the camera at a rectangle on the floor and backs off until it fits. */
function Rig({ width, depth, centre, tilt = 0.86 }: { width: number; depth: number; centre: Spot; tilt?: number }) {
  const { camera, size } = useThree(); const at = useRef(new THREE.Vector3()); const ready = useRef(false);
  useFrame((_, dt) => {
    const cam = camera as THREE.PerspectiveCamera; const half = Math.tan(cam.fov * Math.PI / 360);
    const distance = Math.max(width / 2 / half / (size.width / size.height), (depth * Math.sin(tilt) + 1.6) / 2 / half) + depth * 0.35;
    const speed = ready.current ? 3 : 1000; ready.current = true;
    at.current.set(damp(at.current.x, centre[0], speed, dt), centre[1], damp(at.current.z, centre[2], speed, dt));
    const now = cam.position.distanceTo(at.current) || distance; const d = speed > 100 ? distance : damp(now, distance, speed, dt);
    cam.position.set(at.current.x, at.current.y + Math.sin(tilt) * d, at.current.z + Math.cos(tilt) * d); cam.lookAt(at.current);
  });
  return null;
}
const Floor = () => <mesh rotation-x={-Math.PI / 2} receiveShadow><planeGeometry args={[120, 120]} /><shadowMaterial color="#6b0f2c" opacity={0.3} /></mesh>;

/** The car park: cars along the back, everyone still waiting along the front. */
export function PegBoard({ board }: { board: BoardView }) {
  const wide = useWide(); const perRow = wide ? 5 : 2; const line = wide ? 10 : 4; const deep = wide ? 1.7 : 2.3;
  const [drag, setDrag] = useState<{ id: string; at: Spot; moved: boolean }>(); const [dropped, setDropped] = useState<{ id: string; car: string }>(); const [over, setOver] = useState('');
  useEffect(() => { setDropped(undefined); }, [board.cars, board.waiting]);
  const longest = Math.max(4.5, ...board.cars.map(car => carLength(Math.max(car.seats, car.riders.length))));
  const cars = useMemo(() => board.cars.map((car, i) => { const row = Math.floor(i / perRow); const inRow = Math.min(perRow, board.cars.length - row * perRow); return { car, seats: Math.max(car.seats, car.riders.length), x: (i % perRow - (inRow - 1) / 2) * GAP, z: -longest / 2 - row * (longest + 1.7) }; }), [board.cars, perRow, longest]);
  const rows = Math.ceil(board.cars.length / perRow) || 1; const queue = Math.ceil(board.waiting.length / line);
  const top = -rows * (longest + 1.7) + 1; const bottom = 2.2 + queue * deep; const width = Math.max(wide ? 9 : 7, Math.min(perRow, board.cars.length) * GAP + 2.2, Math.min(line, board.waiting.length) * 1.3 + 1);
  // Angled stalls, noses toward you, so nobody hides behind the person in front.
  const inCar = (entry: (typeof cars)[number], spot: number): Spot => { const [x, y, z] = seatAt(spot, entry.seats); const a = -Math.PI / 2 + PARK; return [entry.x + x * Math.cos(a) + z * Math.sin(a), y, entry.z - x * Math.sin(a) + z * Math.cos(a)]; };
  const spots = new Map<string, { to: Spot; name: string }>();
  board.waiting.forEach((person, i) => { const row = Math.floor(i / line); const inRow = Math.min(line, board.waiting.length - row * line); spots.set(person.id, { to: [(i % line - (inRow - 1) / 2) * (wide ? 1.3 : 1.75), 0, 2.6 + row * deep], name: person.first }); });
  cars.forEach(entry => entry.car.riders.forEach((person, i) => spots.set(person.id, { to: inCar(entry, i + 1), name: person.first })));
  if (dropped && spots.has(dropped.id)) { const entry = cars.find(item => item.car.id === dropped.car); const free = entry?.car.riders.length ?? 0; if (entry) spots.get(dropped.id)!.to = inCar(entry, free + 1); }
  // On a phone the names in a car would cover each other, and the list below has them, so only the peg you touch is named.
  const queued = new Set(board.waiting.map(person => person.id)); const named = (id: string) => wide || queued.has(id) || id === board.picked || id === over || id === drag?.id;
  const nearest = (at: Spot) => cars.find(entry => Math.abs(entry.x - at[0]) < GAP / 2 && Math.abs(entry.z - at[2]) < longest / 2 + 0.6);
  const target = drag?.moved ? nearest(drag.at) : undefined;
  const release = () => {
    if (!drag) return; setDrag(undefined);
    if (!drag.moved) { board.pick(drag.id); return; }
    const entry = nearest(drag.at); const from = board.cars.find(car => car.riders.some(person => person.id === drag.id))?.id ?? '';
    if (entry && entry.car.id !== from) { setDropped({ id: drag.id, car: entry.car.id }); board.move(drag.id, entry.car.id); } else if (!entry && from && drag.at[2] > 0.4) board.move(drag.id, '');
  };
  return (
    <Stage className={`stage play${drag ? ' holding' : ''}`} label={`${board.cars.length} toy cars with ${board.seated} pegs seated and ${board.waiting.length} waiting`} shadows="percentage" camera={{ fov: 26, position: [0, 20, 20] }} onPointerUp={release} onPointerLeave={release}>
      <Rig width={width} depth={bottom - top} centre={[0, 0.4, (top + bottom) / 2]} />
      <Studio shadow={Math.max(14, width / 1.5)} tint="#ffe9ee" /><Floor />
      {/* An invisible sheet at hand height that follows the pointer while a peg is held. */}
      {drag && <mesh rotation-x={-Math.PI / 2} position-y={2} onPointerMove={(event: ThreeEvent<PointerEvent>) => { const { x, z } = event.point; setDrag(now => now && ({ ...now, at: [x, 1.5, z + 0.5], moved: now.moved || Math.hypot(x - now.at[0], z + 0.5 - now.at[2]) > 0.25 })); }}><planeGeometry args={[200, 200]} /><meshBasicMaterial transparent opacity={0} depthWrite={false} /></mesh>}
      {cars.map((entry, i) => <Parked key={entry.car.id} x={entry.x} z={entry.z} delay={i * 0.09} lift={target === entry || (!!board.picked && over === entry.car.id)} onOver={() => setOver(entry.car.id)} onOut={() => setOver('')} onClick={() => { if (board.picked) board.move(board.picked, entry.car.id); }}>
        <ToyCar color={paint(entry.car.index)} seats={entry.seats} filled={entry.car.riders.length} />
      </Parked>)}
      {cars.map(entry => <Peg key={`driver-${entry.car.id}`} to={inCar(entry, 0)} color={new THREE.Color(paint(entry.car.index)).lerp(new THREE.Color('#2b0512'), 0.35).getStyle()} delay={0.2} plate label={`${entry.car.first}, ${entry.car.free ? `${entry.car.free} free` : 'full'}`} />)}
      {[...spots].map(([id, spot], i) => <Peg key={id} to={spot.to} held={drag?.id === id && drag.moved ? drag.at : null} hot={board.picked === id || over === id} delay={0.25 + i * 0.035} color={board.picked === id ? YOU : IVORY} label={named(id) ? spot.name : undefined}
        onDown={event => { event.stopPropagation(); if (!board.published && !board.busy) setDrag({ id, at: [event.point.x, 1.5, event.point.z], moved: false }); }} onOver={() => setOver(id)} onOut={() => setOver('')} />)}
    </Stage>
  );
}
function Parked({ x, z, delay, lift, children, ...on }: { x: number; z: number; delay: number; lift: boolean; children: React.ReactNode; onOver: () => void; onOut: () => void; onClick: () => void }) {
  const group = useRef<THREE.Group>(null); const still = useStill(); const age = useRef(0);
  useFrame((_, dt) => { const g = group.current; if (!g) return; age.current += dt; const go = age.current > delay || still; g.position.x = damp(g.position.x, x, 6, dt); g.position.z = still ? z : damp(g.position.z, go ? z : z - 14, 5, dt); g.position.y = damp(g.position.y, lift ? 0.22 : 0, 14, dt); });
  return <group ref={group} position={[x, 0, still ? z : z - 14]} rotation-y={-Math.PI / 2 + PARK} onPointerOver={on.onOver} onPointerOut={on.onOut} onClick={on.onClick}>{children}</group>;
}

/** One car on a turntable that leans toward the pointer. */
function Turntable({ children, turn = 0.6 }: { children: React.ReactNode; turn?: number }) {
  const group = useRef<THREE.Group>(null); const still = useStill();
  useFrame(({ pointer, clock }, dt) => { if (group.current) group.current.rotation.y = damp(group.current.rotation.y, turn + (still ? 0 : pointer.x * 0.35 + Math.sin(clock.elapsedTime * 0.25) * 0.12), 3, dt); });
  return <group ref={group} rotation-y={turn + 1.2}>{children}</group>;
}
export function PegHero() {
  const wide = useWide(); const seats = 5;
  return (
    <Stage shadows="percentage" camera={{ fov: 24, position: [0, 9, 17] }}><Rig width={wide ? 12 : 7.4} depth={5} centre={wide ? [2.1, 0.9, 0.4] : [0, 0.4, 0]} tilt={0.5} /><Studio tint="#ffe9ee" /><Floor />
      <Turntable turn={-0.55}><ToyCar color={PAINTED} seats={seats} filled={seats} />{Array.from({ length: seats + 1 }, (_, i) => <Peg key={i} to={seatAt(i, seats)} color={['#8f0a1f', IVORY, YOU, '#1c43dd', IVORY, '#00874e'][i]} delay={0.35 + i * 0.16} />)}</Turntable>
    </Stage>
  );
}
const PAINTED = '#e3122d';
export function PegTrip({ trip }: { trip: Trip }) {
  const wide = useWide(); const seats = Math.max(trip.seats, 1); const inCar = trip.state === 'seated' || trip.state === 'driving'; const driving = trip.state === 'driving';
  return (
    <Stage label={trip.headline} shadows="percentage" camera={{ fov: 24, position: [0, 9, 17] }}><Rig width={wide ? 15 : 7.4} depth={5} centre={wide ? [-3.1, 0.6, 0.4] : [0, 0.4, 0]} tilt={0.62} /><Studio tint="#ffe9ee" /><Floor />
      <Turntable key={String(inCar)} turn={-0.75}>{inCar ? <><ToyCar color={paint(1)} seats={seats} filled={trip.stops.length} />
        <Peg to={seatAt(0, seats)} color={driving ? YOU : '#0c2583'} delay={0.2} plate label={driving ? 'You' : trip.driver.split(' ')[0]} />
        {trip.stops.map((stop, i) => <Peg key={i} to={seatAt(i + 1, seats)} color={stop.mine ? YOU : IVORY} delay={0.35 + i * 0.16} hot={stop.mine} label={stop.name ? stop.name.split(' ')[0] : undefined} />)}</>
        : <Peg to={[0, trip.canCancel ? 0 : 0.4, 0]} size={2.6} lying={!trip.canCancel} color={YOU} delay={0.1} />}</Turntable>
    </Stage>
  );
}
