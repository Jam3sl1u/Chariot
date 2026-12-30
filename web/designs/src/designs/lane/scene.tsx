import { OrthographicCamera, RoundedBox } from '@react-three/drei';
import { useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import gsap from 'gsap';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import * as THREE from 'three';
import { Label, Stage, seeded, useStill, useWide } from '../../core/scene';
import { Peg, Studio, ToyCar, paint, seatAt, type Spot } from '../../core/toys';

const IVORY = '#fff6e6'; const YOU = '#ffd21f'; const CAR = 0.56; const PEG = 0.6; const HOME = -10.2; const FIRST = -6.6; const SPAN = 13; const DOOR = 9; const TILT = 0.72;
export interface Halt { id: string; name: string; x: number; sign: string; mine?: boolean }
export interface Road { id: string; index: number; driver: string; seats: number; plate: string; you?: boolean; halts: Halt[]; car: boolean }
/** Where along the road the first and last stops may stand. */
export const REACH = { span: SPAN, least: 2.25 };

/** How much ground the lanes need. Roads with stops need room for the signs of one and the names of the next. */
export function plot(roads: Road[], waiting: number) {
  const gap = roads.some(road => road.halts.length) ? 5.1 : 3.2; const half = (roads.length - 1) / 2 * gap; const front = half + 1.5; const queue = Math.ceil(waiting / LINE);
  const near = front + (waiting ? 1.1 + queue * 1.75 : 1.5); const far = -half - (gap > 4 ? 2.5 : 2); return { gap, front, near, far, height: ((near - far) * Math.sin(TILT) + 2) / WIDTH };
}
const WIDTH = 28.6; const LINE = 17;
/** Looks at a rectangle of ground from a fixed slant and zooms until it fits. */
function Rig({ width, near, far, x = 0, lift = 0 }: { width: number; near: number; far: number; x?: number; lift?: number }) {
  const { size } = useThree(); const tall = (near - far) * Math.sin(TILT) + 2; const zoom = Math.min(size.width / width, size.height / tall); const middle = (near + far) / 2 - lift;
  const camera = useRef<THREE.OrthographicCamera>(null);
  useLayoutEffect(() => { const c = camera.current; if (!c) return; c.position.set(x, Math.sin(TILT) * 40, middle + Math.cos(TILT) * 40); c.lookAt(x, 0.5, middle); c.zoom = zoom; c.updateProjectionMatrix(); }, [x, middle, zoom]);
  return <OrthographicCamera ref={camera} makeDefault near={1} far={120} />;
}
const Ground = () => <mesh rotation-x={-Math.PI / 2} position-y={-0.16} receiveShadow><planeGeometry args={[160, 160]} /><shadowMaterial color="#0f4a86" opacity={0.28} /></mesh>;
const DIAMOND = new THREE.RingGeometry(0.36, 0.52, 4, 1); 
function Asphalt({ z, from, to, wide = 1.7, hot }: { z: number; from: number; to: number; wide?: number; hot?: boolean }) {
  const marks = useMemo(() => Array.from({ length: Math.floor((to - from) / 4.6) }, (_, i) => from + 2.7 + i * 4.6), [from, to]);
  return (
    <group position={[0, 0, z]}>
      <RoundedBox args={[to - from, 0.16, wide]} radius={0.08} position={[(from + to) / 2, -0.08, 0]} receiveShadow><meshStandardMaterial color={hot ? '#4d6391' : '#33456b'} roughness={0.92} /></RoundedBox>
      {[-1, 1].map(side => <mesh key={side} rotation-x={-Math.PI / 2} position={[(from + to) / 2, 0.006, side * (wide / 2 - 0.13)]}><planeGeometry args={[to - from - 0.4, 0.06]} /><meshBasicMaterial color="#f5f8ff" /></mesh>)}
      {/* The diamond is how a carpool lane is marked. */}
      {marks.map(x => <mesh key={x} geometry={DIAMOND} rotation-x={-Math.PI / 2} position={[x, 0.007, 0]} scale={[1.75, 0.72, 1]}><meshBasicMaterial color="#dfe8fb" /></mesh>)}
    </group>
  );
}
function Church({ x, z, name }: { x: number; z: number; name?: string }) {
  const white = <meshPhysicalMaterial color="#fffdf6" roughness={0.4} clearcoat={0.4} />; const roof = <meshPhysicalMaterial color="#e3122d" roughness={0.35} clearcoat={0.6} />;
  const gable = useMemo(() => { const shape = new THREE.Shape(); shape.moveTo(-1.05, 0); shape.lineTo(1.05, 0); shape.lineTo(0, 1.15); shape.closePath(); const g = new THREE.ExtrudeGeometry(shape, { depth: 2.3, bevelEnabled: true, bevelSize: 0.06, bevelThickness: 0.06, bevelSegments: 3 }); g.translate(0, 0, -1.15); return g; }, []);
  return (
    <><group position={[x, 0, z]} rotation-y={-0.5}>
      <RoundedBox args={[1.8, 1.5, 2.3]} radius={0.06} position={[0, 0.7, 0]} castShadow receiveShadow>{white}</RoundedBox><mesh geometry={gable} position-y={1.42} castShadow>{roof}</mesh>
      <RoundedBox args={[0.82, 2.9, 0.82]} radius={0.05} position={[0, 1.4, 1.35]} castShadow receiveShadow>{white}</RoundedBox><mesh position={[0, 3.55, 1.35]} rotation-y={Math.PI / 4} castShadow><coneGeometry args={[0.66, 1.5, 4]} />{roof}</mesh>
      <mesh position={[0, 4.6, 1.35]} castShadow><boxGeometry args={[0.07, 0.62, 0.07]} />{white}</mesh><mesh position={[0, 4.68, 1.35]}><boxGeometry args={[0.34, 0.07, 0.07]} />{white}</mesh>
      <mesh position={[0, 0.5, 1.78]}><planeGeometry args={[0.42, 0.95]} /><meshBasicMaterial color="#7b1626" /></mesh><mesh position={[0, 0.98, 1.779]}><circleGeometry args={[0.21, 24]} /><meshBasicMaterial color="#7b1626" /></mesh><mesh position={[0, 2.1, 1.78]}><circleGeometry args={[0.2, 28]} /><meshBasicMaterial color="#ffb000" /></mesh>
    </group>
    {name && <Label text={name} className="place-name" position={[x + 0.2, -0.1, z + 2.3]} />}
    {[[-1.7, -2.6, 0.8], [1.9, -2.5, 1.1], [2.3, 1.5, 0.7]].map(([dx, dz, s]) => <group key={dx} position={[x + dx, -0.14, z + dz]} scale={s}><mesh position-y={0.4} castShadow><cylinderGeometry args={[0.1, 0.13, 0.8, 10]} /><meshStandardMaterial color="#7a4a2c" /></mesh><mesh position-y={1.35} castShadow><sphereGeometry args={[0.72, 28, 20]} /><meshPhysicalMaterial color="#1fa05a" roughness={0.4} clearcoat={0.5} /></mesh></group>)}
    </>
  );
}

/** The whole morning as one GSAP timeline, so it can be played, paused and scrubbed. */
export interface Morning { timeline: gsap.core.Timeline; cars: Map<string, { x: number; v: number; picks: number[] }> }
export function useMorning(roads: Road[]): Morning {
  const key = JSON.stringify(roads.map(road => [road.id, road.halts.map(halt => halt.x)]));
  const morning = useMemo(() => {
    const timeline = gsap.timeline({ paused: true }); const cars: Morning['cars'] = new Map();
    roads.forEach(road => {
      const car = { x: HOME, v: 0, picks: [] as number[] }; cars.set(road.id, car); let time = 0.25; let x = HOME;
      const drive = (to: number) => { const duration = 0.55 + (to - x) * 0.17; timeline.to(car, { x: to, duration, ease: 'power2.inOut' }, time); time += duration; x = to; };
      road.halts.forEach(halt => { drive(halt.x - 0.1); car.picks.push(time + 0.08); time += 0.6; }); drive(DOOR - 0.9);
    });
    return { timeline, cars };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  useEffect(() => () => { morning.timeline.kill(); }, [morning]);
  return morning;
}

export interface LanesProps { roads: Road[]; morning: Morning; waiting?: { id: string; name: string }[]; church: string; picked?: string; locked?: boolean; label: string; frame?: { width: number; near: number; far: number; x?: number; lift?: number }; onPick?: (id: string) => void; onMove?: (id: string, car: string) => void; clock?: RefObject<HTMLInputElement | null> }
export function LanesScene({ roads, morning, waiting = [], church, picked, locked, label, frame, onPick, onMove, clock }: LanesProps) {
  const { gap, front, near, far } = plot(roads, waiting.length); const zOf = (i: number) => (i - (roads.length - 1) / 2) * gap; const line = LINE;
  const [drag, setDrag] = useState<{ id: string; at: Spot; moved: boolean }>(); const [over, setOver] = useState('');
  const lane = (z: number) => roads.find((_, i) => Math.abs(zOf(i) - z) < gap / 2); const target = drag?.moved ? lane(drag.at[2]) : undefined;
  const release = () => { if (!drag) return; setDrag(undefined); if (!drag.moved) { onPick?.(drag.id); return; } const to = lane(drag.at[2]); if (to) onMove?.(drag.id, to.id); else if (drag.at[2] > front) onMove?.(drag.id, ''); };
  return (
    <Stage className={`stage lanes${drag ? ' holding' : ''}`} label={label} shadows="percentage" onPointerUp={release} onPointerLeave={release}>
      <Rig {...(frame ?? { width: WIDTH, near, far, x: 0.9 })} /><Studio shadow={18} tint="#eef7ff" sun={[-5, 13, 8]} /><Ground />
      {drag && <mesh rotation-x={-Math.PI / 2} position-y={1} onPointerMove={(event: ThreeEvent<PointerEvent>) => { const { x, z } = event.point; setDrag(now => now && ({ ...now, at: [x, 0.7, z + 0.3], moved: now.moved || Math.hypot(x - now.at[0], z + 0.3 - now.at[2]) > 0.25 })); }}><planeGeometry args={[200, 200]} /><meshBasicMaterial transparent opacity={0} depthWrite={false} /></mesh>}
      {roads.map((road, i) => <group key={road.id} onClick={() => { if (picked) onMove?.(picked, road.id); }}><Asphalt z={zOf(i)} from={HOME - 2.1} to={DOOR + 1.1} hot={target === road || (!!picked && over === road.id)} />
        <mesh rotation-x={-Math.PI / 2} position={[0, 0.02, zOf(i)]} visible={false} onPointerOver={() => setOver(road.id)} onPointerOut={() => setOver('')}><planeGeometry args={[24, 1.8]} /></mesh></group>)}
      <Church x={12} z={0} name={church} />
      <Traffic roads={roads} morning={morning} zOf={zOf} drag={drag} picked={picked} onDown={onPick && !locked ? (id, at) => setDrag({ id, at, moved: false }) : undefined} clock={clock} />
      {waiting.map((person, i) => { const row = Math.floor(i / line); const inRow = Math.min(line, waiting.length - row * line); return <Peg key={person.id} to={[(i % line - (inRow - 1) / 2) * 1.42, -0.14, front + 0.9 + row * 1.75]} size={PEG} color={picked === person.id ? YOU : IVORY} label={person.name} hot={picked === person.id} delay={0.2 + i * 0.03} held={drag?.id === person.id && drag.moved ? drag.at : null}
        onDown={locked ? undefined : event => { event.stopPropagation(); setDrag({ id: person.id, at: [event.point.x, 0.7, event.point.z], moved: false }); }} />; })}
    </Stage>
  );
}

function Traffic({ roads, morning, zOf, drag, picked, onDown, clock }: { roads: Road[]; morning: Morning; zOf: (i: number) => number; drag?: { id: string; at: Spot; moved: boolean }; picked?: string; onDown?: (id: string, at: Spot) => void; clock?: RefObject<HTMLInputElement | null> }) {
  const groups = useRef(new Map<string, THREE.Group>()); const spots = useRef(new Map<string, Spot>()); const still = useStill();
  const spot = (id: string, at: Spot) => { let here = spots.current.get(id); if (!here) spots.current.set(id, here = [...at]); return here; };
  const seat = (road: Road, i: number, x: number, z: number): Spot => { const [a, b, c] = seatAt(i, road.seats); return [x + a * CAR, b * CAR, z + c * CAR]; };
  // Runs before the pegs and the render: work out where everyone should be at this moment of the morning.
  useFrame((_, dt) => {
    const now = morning.timeline.time(); if (clock?.current && document.activeElement !== clock.current) clock.current.value = String(Math.round(morning.timeline.progress() * 1000));
    roads.forEach((road, i) => {
      const car = morning.cars.get(road.id); const group = groups.current.get(road.id); if (!car) return; const before = group?.position.x ?? car.x; const x = car.x; car.v = Math.abs(x - before) < 3 ? (x - before) / Math.max(dt, 1 / 240) : 0;
      if (group) group.position.set(x, 0, zOf(i)); Object.assign(spot(`driver-${road.id}`, [x, 0, 0]), seat(road, 0, x, zOf(i)));
      road.halts.forEach((halt, k) => { const inCar = road.car && now >= (car.picks[k] ?? Infinity); Object.assign(spot(halt.id, [halt.x, 0, zOf(i)]), inCar ? seat(road, k + 1, x, zOf(i)) : [halt.x, -0.14, zOf(i) + 1.28]); riding.current.set(halt.id, inCar ? car : IDLE); });
    });
  }, -1);
  const riding = useRef(new Map<string, { v: number }>());
  return (
    <>{roads.map((road, i) => { const z = zOf(i); const car = morning.cars.get(road.id); return <group key={road.id}>
      {road.car && <><group ref={node => { if (node) groups.current.set(road.id, node); else groups.current.delete(road.id); }} position={[car?.x ?? HOME, 0, z]}><group scale={CAR}><ToyCar color={paint(road.index)} seats={road.seats} filled={road.halts.length} rolling={car && !still ? new Rolling(car) : 0} /></group></group>
        <Peg to={spot(`driver-${road.id}`, seat(road, 0, HOME, z))} carrier={car} size={PEG * 0.9} color={road.you ? YOU : new THREE.Color(paint(road.index)).lerp(new THREE.Color('#0a1730'), 0.4).getStyle()} label={road.plate} plate delay={0.1} /></>}
      {road.halts.map((halt, k) => <group key={halt.id}>
        <mesh position={[halt.x, 0.45, z - 1.02]} castShadow><cylinderGeometry args={[0.035, 0.035, 1.2, 8]} /><meshStandardMaterial color="#8b97a8" /></mesh><Label text={halt.sign} className="stop-sign" position={[halt.x, 1.4, z - 1.02]} />
        <Peg to={spot(halt.id, [halt.x, -0.14, z + 1.28])} carrier={{ get v() { return riding.current.get(halt.id)?.v ?? 0; } }} size={PEG} color={halt.mine || picked === halt.id ? YOU : IVORY} hot={picked === halt.id || halt.mine} label={halt.name || undefined} delay={0.25 + (i * 3 + k) * 0.04} held={drag?.id === halt.id && drag.moved ? drag.at : null}
          onDown={onDown && (event => { event.stopPropagation(); onDown(halt.id, [event.point.x, 0.7, event.point.z]); })} />
      </group>)}
    </group>; })}</>
  );
}
const IDLE = { v: 0 };
/** Wheels are drawn at the car's scale, so their speed is too. */
class Rolling { constructor(private car: { v: number }) {} get v() { return this.car.v / CAR; } }

/** Words painted on the road, worn by traffic. */
function useRoadText(text: string) {
  const [texture, setTexture] = useState<THREE.CanvasTexture>();
  useEffect(() => {
    let live = true; let made: THREE.CanvasTexture | undefined;
    void document.fonts.load("800 300px 'Overpass Variable'").then(() => {
      if (!live) return; const canvas = document.createElement('canvas'); canvas.width = 2048; canvas.height = 384; const pen = canvas.getContext('2d')!;
      pen.font = "800 370px 'Overpass Variable'"; pen.fillStyle = '#f7faff'; pen.textBaseline = 'alphabetic'; pen.fillText(text, 10, 292, 2030);
      pen.globalCompositeOperation = 'destination-out'; const random = seeded(text.length); for (let i = 0; i < 2600; i++) { pen.globalAlpha = random() * 0.55; pen.beginPath(); pen.ellipse(random() * 2048, random() * 384, 1 + random() * 9, 1 + random() * 2.4, 0, 0, 7); pen.fill(); }
      made = new THREE.CanvasTexture(canvas); made.anisotropy = 8; made.colorSpace = THREE.SRGBColorSpace; setTexture(made);
    });
    return () => { live = false; made?.dispose(); };
  }, [text]);
  return texture;
}
function Painted({ text, z, x }: { text: string; z: number; x: number }) { const map = useRoadText(text); return map ? <mesh rotation-x={-Math.PI / 2} position={[x + 8.6, 0.008, z]}><planeGeometry args={[17.2, 6.9]} /><meshBasicMaterial map={map} transparent /></mesh> : null; }
/** A car that keeps crossing from left to right with its riders bouncing along. */
function Passing({ z, color, seats, speed, start }: { z: number; color: string; seats: number; speed: number; start: number }) {
  const group = useRef<THREE.Group>(null); const still = useStill(); const roll = useRef({ v: still ? 0 : speed });
  useFrame((_, dt) => { const g = group.current; if (!g || still) return; g.position.x += speed * Math.min(dt, 0.05); if (g.position.x > 21) g.position.x = -23; g.position.y = 0; });
  return <group ref={group} position={[start, 0, z]} scale={1.5}><ToyCar color={color} seats={seats} filled={seats} rolling={roll.current} />{Array.from({ length: seats + 1 }, (_, i) => <Peg key={i} to={seatAt(i, seats)} delay={0.3 + i * 0.14} color={[new THREE.Color(color).lerp(new THREE.Color('#0a1730'), 0.4).getStyle(), IVORY, YOU, IVORY, '#00a5c4', IVORY][i]} />)}</group>;
}
export function RoadHero() {
  const wide = useWide(); const x = wide ? -13.2 : -7.2;
  return (
    <Stage className="stage" shadows="percentage"><Rig width={wide ? 27 : 15.5} near={5} far={-5} /><Studio shadow={20} tint="#eef7ff" sun={[-5, 13, 8]} /><Ground />
      {['Everyone', 'gets to', 'church'].map((word, i) => { const z = (i - 1) * 8.2; return <group key={word}><mesh rotation-x={-Math.PI / 2} position={[0, 0, z]} receiveShadow><planeGeometry args={[80, 7.8]} /><meshStandardMaterial color="#33456b" roughness={0.92} /></mesh><Painted text={word} z={z} x={x} />{[-1, 1].map(side => <mesh key={side} rotation-x={-Math.PI / 2} position={[0, 0.006, z + side * 3.62]}><planeGeometry args={[80, 0.16]} /><meshBasicMaterial color="#f5f8ff" /></mesh>)}</group>; })}
      <Passing z={-8.2} color="#e3122d" seats={4} speed={4.2} start={wide ? 7 : 1.5} /><Passing z={0} color="#ffb000" seats={3} speed={5.4} start={wide ? -1 : -13} /><Passing z={8.2} color="#00874e" seats={5} speed={3.4} start={-19} />
    </Stage>
  );
}
