// Moulded-plastic cars and pegs. Used by Pegs and Carpool lane.
import { Environment, Lightformer, RoundedBox } from '@react-three/drei';
import { useFrame, type ThreeEvent } from '@react-three/fiber';
import { useMemo, useRef, type ReactNode } from 'react';
import * as THREE from 'three';
import { Label, useStill } from './scene';

export const PAINT = ['#e3122d', '#1c43dd', '#ffb000', '#00874e', '#fff4e6', '#ff6a1a', '#6c1bb8', '#00a5c4'];
export const paint = (index: number) => PAINT[index % PAINT.length];
export type Spot = [number, number, number];

const SEAT = 1.02; const DECK = 0.78;
export const rowsFor = (seats: number) => Math.ceil((seats + 1) / 2);
export const carLength = (seats: number) => 2.7 + rowsFor(seats) * SEAT;
/** Where a peg stands, in the car's own space. Spot 0 is the driver, then riders fill front to back. +x is the nose. */
export function seatAt(index: number, seats: number): Spot { const rows = rowsFor(seats); const row = Math.floor(index / 2); return [(rows / 2 - row - 0.5) * SEAT - 0.18, DECK, index % 2 ? 0.42 : -0.42]; }

function Plastic({ color, rough = 0.3 }: { color: string; rough?: number }) { return <meshPhysicalMaterial color={color} roughness={rough} clearcoat={0.7} clearcoatRoughness={0.25} envMapIntensity={0.9} />; }

export function ToyCar({ color, seats, filled = 0, children, rolling = 0 }: { color: string; seats: number; filled?: number; children?: ReactNode; rolling?: number | { v: number } }) {
  const length = carLength(seats); const wheels = useRef<THREE.Group>(null); const cabin = rowsFor(seats) * SEAT;
  const body = useMemo(() => {
    const half = length / 2; const shape = new THREE.Shape(); const front = cabin / 2 + 0.1;
    shape.moveTo(-half + 0.1, 0.2); shape.lineTo(half - 0.05, 0.2); shape.quadraticCurveTo(half + 0.05, 0.62, half - 0.42, 0.8); shape.quadraticCurveTo(front + 0.45, 1.02, front, 0.98);
    shape.lineTo(front - 0.05, DECK - 0.18); shape.lineTo(-front - 0.12, DECK - 0.18); shape.lineTo(-front - 0.18, 0.98); shape.quadraticCurveTo(-half + 0.05, 0.95, -half, 0.55); shape.closePath();
    const geometry = new THREE.ExtrudeGeometry(shape, { depth: 1.5, bevelEnabled: true, bevelSize: 0.16, bevelThickness: 0.2, bevelSegments: 6, curveSegments: 14 }); geometry.translate(0, 0, -0.75); return geometry;
  }, [length, cabin]);
  useFrame((_, dt) => { const speed = typeof rolling === 'number' ? rolling : rolling.v / 0.38; if (speed) wheels.current?.children.forEach(wheel => { wheel.rotation.z -= speed * dt; }); });
  return (
    <group>
      <mesh geometry={body} castShadow receiveShadow><Plastic color={color} /></mesh>
      {Array.from({ length: seats + 1 }, (_, i) => { const [x, , z] = seatAt(i, seats); return <mesh key={i} position={[x, DECK - 0.155, z]} rotation-x={-Math.PI / 2}><circleGeometry args={[0.27, 28]} /><meshStandardMaterial color={i <= filled ? '#1c0a10' : '#2a1118'} roughness={0.9} /></mesh>; })}
      <group position={[cabin / 2 + 0.12, 1.2, 0]} rotation-z={0.38}><RoundedBox args={[0.07, 0.72, 1.5]} radius={0.03}><meshPhysicalMaterial color="#dff3ff" transparent opacity={0.42} roughness={0.05} clearcoat={1} /></RoundedBox></group>
      <group ref={wheels}>{[[-1, -1], [-1, 1], [1, -1], [1, 1]].map(([x, z]) => <group key={`${x}${z}`} position={[x * (length / 2 - 0.85), 0.36, z * 0.93]}><mesh rotation-x={Math.PI / 2} castShadow><cylinderGeometry args={[0.38, 0.38, 0.26, 32]} /><meshStandardMaterial color="#1f1518" roughness={0.7} /></mesh><mesh rotation-x={Math.PI / 2} position={[0, 0, z * 0.02]}><cylinderGeometry args={[0.2, 0.2, 0.27, 6]} /><Plastic color="#fff4e6" /></mesh></group>)}</group>
      {[-0.55, 0.55].map(z => <mesh key={z} position={[length / 2 + 0.05, 0.58, z]}><sphereGeometry args={[0.15, 20, 16]} /><meshStandardMaterial color="#fffbe6" emissive="#ffedb0" emissiveIntensity={0.5} /></mesh>)}
      {children}
    </group>
  );
}

const PROFILE = [[0, 0], [0.24, 0], [0.25, 0.05], [0.2, 0.32], [0.13, 0.6], [0.11, 0.72]].map(([x, y]) => new THREE.Vector2(x, y));
/** A peg that hops to wherever `to` says, on a spring with a little arc. */
export function Peg({ to, color, label, plate, held, hot, lying, delay = 0, onDown, onOver, onOut, size = 1, carrier }: { carrier?: { v: number }; to: Spot; color: string; label?: string; plate?: boolean; held?: Spot | null; hot?: boolean; lying?: boolean; delay?: number; size?: number; onDown?: (event: ThreeEvent<PointerEvent>) => void; onOver?: () => void; onOut?: () => void }) {
  const group = useRef<THREE.Group>(null); const speed = useRef(new THREE.Vector3()); const start = useRef<number>(undefined); const still = useStill();
  const goal = useMemo(() => new THREE.Vector3(), []); const pull = useMemo(() => new THREE.Vector3(), []);
  useFrame(({ clock }, raw) => {
    const g = group.current; if (!g) return; start.current ??= clock.elapsedTime; if (clock.elapsedTime - start.current < delay) return;
    goal.set(...(held ?? to)); if (still) { g.position.copy(goal); g.rotation.z = lying ? Math.PI / 2 : 0; g.scale.setScalar(size * (hot || held ? 1.18 : 1)); return; }
    const flat = Math.hypot(goal.x - g.position.x, goal.z - g.position.z); if (!held) goal.y += Math.min(1.9, flat * 0.7);
    // On a moving car, the spring works relative to the car, so nobody gets left behind.
    const dt = Math.min(raw, 1 / 30); const drift = carrier?.v ?? 0; speed.current.x -= drift; pull.copy(goal).sub(g.position).multiplyScalar(held ? 420 : 120).addScaledVector(speed.current, held ? -38 : -15); speed.current.addScaledVector(pull, dt); const lean = speed.current.x; speed.current.x += drift; g.position.addScaledVector(speed.current, dt);
    if (g.position.y < to[1] && !held) { g.position.y = to[1]; speed.current.y *= -0.35; }
    g.rotation.z = THREE.MathUtils.damp(g.rotation.z, lying ? Math.PI / 2 : THREE.MathUtils.clamp(-lean * 0.05, -0.5, 0.5), 9, dt); g.rotation.x = THREE.MathUtils.damp(g.rotation.x, THREE.MathUtils.clamp(speed.current.z * 0.05, -0.5, 0.5), 9, dt);
    const s = THREE.MathUtils.damp(g.scale.x, size * (hot || held ? 1.18 : 1), 12, dt); g.scale.setScalar(s);
  });
  return (
    <group ref={group} position={[to[0], to[1] + (delay && !still ? 9 : 0), to[2]]} scale={size}>
      <group onPointerDown={onDown} onPointerOver={onOver && (event => { event.stopPropagation(); onOver(); })} onPointerOut={onOut}>
        <mesh castShadow><latheGeometry args={[PROFILE, 28]} /><Plastic color={color} rough={0.35} /></mesh>
        <mesh position-y={0.92} castShadow><sphereGeometry args={[0.27, 28, 20]} /><Plastic color={color} rough={0.35} /></mesh>
        {onDown && <mesh position-y={0.6} visible={false}><cylinderGeometry args={[0.42, 0.42, 1.5, 8]} /></mesh>}
      </group>
      {label && <Label text={label} className={plate ? 'tag plate' : 'tag'} position={[0, -0.02, 0.36]} />}
    </group>
  );
}
/** A softbox studio, built in code so nothing is fetched. */
export function Studio({ shadow = 14, tint = '#ffffff', sun = [6, 12, 7] as Spot }: { shadow?: number; tint?: string; sun?: Spot }) {
  return (
    <>
      <ambientLight intensity={0.75} color={tint} />
      <directionalLight position={sun} intensity={2.4} castShadow shadow-mapSize={[2048, 2048]} shadow-bias={-0.0004} shadow-normalBias={0.03} shadow-radius={7}><orthographicCamera attach="shadow-camera" args={[-shadow, shadow, shadow, -shadow, 0.5, 50]} /></directionalLight>
      <Environment resolution={128} frames={1}><Lightformer intensity={2.2} position={[0, 6, 0]} rotation-x={Math.PI / 2} scale={[10, 4, 1]} /><Lightformer intensity={1.1} position={[-6, 2, 3]} rotation-y={Math.PI / 2} scale={[6, 2, 1]} color={tint} /><Lightformer intensity={0.8} position={[6, 1, -2]} rotation-y={-Math.PI / 2} scale={[8, 1, 1]} /></Environment>
    </>
  );
}
