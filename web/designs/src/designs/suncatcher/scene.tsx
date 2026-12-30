import { OrthographicCamera } from '@react-three/drei';
import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useMemo, useRef, type RefObject } from 'react';
import * as THREE from 'three';
import type { Point } from '../../core/geometry';
import { paneGeometry } from '../../core/glass';
import { Label, NOISE, Stage, hash, useStill } from '../../core/scene';

export interface Leaf { id: string; name: string; color?: string; big?: boolean }
export interface Branch { id: string; name: string; color: string; seats: number; leaves: Leaf[] }

/** Cut glass: a leaf, a pebble, a half moon, a kite with soft corners. A person keeps the same shape wherever they hang. */
const SHAPES: Point[][] = [
  (t: number) => { const c = Math.cos(t); const s = Math.sin(t); return [c * 0.68, s * 0.40 * (1 - 0.34 * c)]; },
  (t: number) => [Math.cos(t) * 0.60 + Math.cos(2 * t) * 0.05, Math.sin(t) * 0.43 + Math.cos(t * 2) * 0.03],
  (t: number) => { const s = Math.sin(t); return [Math.cos(t) * 0.70, s > 0 ? s * 0.22 : s * 0.52]; },
  (t: number) => { const c = Math.cos(t); const s = Math.sin(t); const n = (v: number) => Math.sign(v) * Math.abs(v) ** 1.45; return [n(c) * 0.76, n(s) * 0.50]; },
].map(shape => Array.from({ length: 44 }, (_, i) => shape(i / 44 * Math.PI * 2) as Point));
const DISC = Array.from({ length: 36 }, (_, i): Point => [Math.cos(i * Math.PI / 18) * 0.46, Math.sin(i * Math.PI / 18) * 0.46]);
const CUT = SHAPES.map(paneGeometry); const ROUND = paneGeometry(DISC);

const VERTEX = 'attribute float edge; varying float vEdge; varying vec2 vAt; void main(){ vEdge = edge; vAt = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }';
const GLASS = /* glsl */`uniform vec3 uColor; uniform float uSeed, uYaw, uHot, uClear; varying float vEdge; varying vec2 vAt; ${NOISE}
void main(){
  vec2 q = vAt * 1.6 + uSeed; float streak = fbm(vec2(q.x * 1.2 + fbm(q) * 1.6, q.y * 3.6)); float rim = smoothstep(.80, 1., vEdge);
  vec3 c = pow(uColor, vec3(mix(1.35, .72, streak))) * (1.05 + uHot * .5); c = mix(c, c * .52, rim * (1. - smoothstep(.95, 1., vEdge))); c += smoothstep(.955, .99, vEdge) * .30;
  // A window reflected in the glass, sliding across as the piece turns.
  float glare = smoothstep(.10, .0, abs(vAt.x + vAt.y * .55 - uYaw * 1.5 + .22)) * .30 + smoothstep(.03, .0, abs(vAt.x + vAt.y * .55 - uYaw * 1.5 + .02)) * .22; c += glare * (1. - rim);
  gl_FragColor = vec4(c, mix(.90, .34 + rim * .4 + glare + uHot * .4, uClear));
  #include <colorspace_fragment>
}`;
const TINT = /* glsl */`uniform vec3 uColor; uniform float uClear; varying float vEdge; void main(){ float a = smoothstep(1., .62, vEdge); vec3 stain = mix(pow(uColor, vec3(.62)) * 1.12, vec3(.86, .82, .80), uClear); gl_FragColor = vec4(mix(vec3(1.), stain, a * .82), 1.); }`;
/** Shadows multiply the wall, so ruby on apricot goes deep red and two that cross go darker. */
const MULTIPLY = { blending: THREE.CustomBlending, blendSrc: THREE.DstColorFactor, blendDst: THREE.ZeroFactor, transparent: true, depthWrite: false } as const;
const glass = (color: string, seed: number, clear: number) => new THREE.ShaderMaterial({ vertexShader: VERTEX, fragmentShader: GLASS, side: THREE.DoubleSide, transparent: true, depthWrite: false, uniforms: { uColor: { value: new THREE.Color(color) }, uSeed: { value: seed }, uYaw: { value: 0 }, uHot: { value: 0 }, uClear: { value: clear } } });
const stain = (color: string, clear: number) => new THREE.ShaderMaterial({ vertexShader: VERTEX, fragmentShader: TINT, side: THREE.DoubleSide, ...MULTIPLY, uniforms: { uColor: { value: new THREE.Color(color) }, uClear: { value: clear } } });
const WIRE = new THREE.MeshBasicMaterial({ color: '#2a1040' }); const WIRE_SHADE = new THREE.MeshBasicMaterial({ color: '#d9a184', ...MULTIPLY });
const ROD = new THREE.CylinderGeometry(0.018, 0.018, 1, 6); const RING = new THREE.TorusGeometry(0.17, 0.02, 8, 28);
const DROP: Point = [1.15, -0.85];

const WALL = /* glsl */`uniform float uTime, uAspect; varying vec2 vAt; ${NOISE}
void main(){
  float plaster = fbm(vAt * .8) * .5 + fbm(vAt * 6.) * .5; vec3 shade = mix(vec3(.80,.40,.215), vec3(.90,.475,.265), plaster); vec3 sun = mix(vec3(1.,.70,.42), vec3(1.,.78,.52), plaster);
  // Late sun through a window with four panes, leaning across the wall.
  vec2 p = vAt; p.x -= p.y * .42 + uAspect * 1.2 + sin(uTime * .05) * .3; vec2 size = vec2(uAspect * 3.3 + 1.2, 3.55); vec2 e = smoothstep(vec2(.55), vec2(-.1), abs(p - vec2(0., .35)) - size); float beam = e.x * e.y;
  beam *= smoothstep(.02, .16, abs(p.x)) * smoothstep(.02, .14, abs(p.y - .9)); beam *= .86 + .14 * fbm(vAt * .7 + uTime * .03);
  vec3 c = mix(shade, sun, beam); c *= 1. - .16 * smoothstep(2.5, 6., length(vAt * vec2(.55 / uAspect, .8)));
  gl_FragColor = vec4(c, 1.);
  #include <colorspace_fragment>
}`;

type Node = { kind: 'arm'; id: string; left: Node; right: Node; weight: number; cars: number } | { kind: 'car'; branch: Branch; weight: number; cars: number };
/** Pairs the cars up until everything hangs from one hook. The side with more riders per car hangs lower. */
function build(branches: Branch[]): Node | undefined {
  if (!branches.length) return undefined; if (branches.length === 1) return { kind: 'car', branch: branches[0], weight: branches[0].leaves.length, cars: 1 };
  const cut = Math.ceil(branches.length / 2); const left = build(branches.slice(0, cut))!; const right = build(branches.slice(cut))!; const cars = left.cars + right.cars;
  return { kind: 'arm', id: `arm-${branches.map(branch => branch.id).join('-')}`, left, right, cars, weight: (left.weight * left.cars + right.weight * right.cars) / cars };
}
interface State { tilt: number; tiltV: number; yaw: number; yawV: number; x: number; y: number; z: number; set: boolean }
interface Place { x: number; y: number; z?: number; turn?: number; yaw?: number; long?: number }

export interface MobileProps { branches: Branch[]; ledge?: Leaf[]; hot?: string; scale?: number; at?: Point; onPick?: (id: string) => void; onHang?: (id: string, car: string) => void; locked?: boolean }
function Mobile({ branches, ledge = [], hot, scale = 1, at = [0, 0], onPick, onHang, locked }: MobileProps) {
  const { size, gl } = useThree(); const still = useStill(); const width = size.width / size.height * 10 / scale; const tree = useMemo(() => build(branches), [branches]);
  const states = useRef(new Map<string, State>()); const front = useRef(new Map<string, THREE.Object3D>()); const back = useRef(new Map<string, THREE.Object3D>()); const drag = useRef<{ id: string; x: number; y: number; moved: boolean }>(undefined); const discs = useRef(new Map<string, Point>());
  const state = (id: string) => { let now = states.current.get(id); if (!now) { const lean = (hash(id) % 100) / 50 - 1; now = { tilt: still ? 0 : lean * 0.22, tiltV: 0, yaw: still ? 0 : lean * 1.3, yawV: 0, x: 0, y: 0, z: 0, set: false }; states.current.set(id, now); } return now; };
  const layout = useRef<(put: (id: string, place: Place) => void, time: number) => void>(undefined);
  layout.current = (put, time) => {
    const top = 5.4 / scale - at[1] / scale; discs.current.clear();
    const wire = (id: string, a: Point, b: Point) => put(id, { x: (a[0] + b[0]) / 2, y: (a[1] + b[1]) / 2, turn: Math.atan2(b[0] - a[0], a[1] - b[1]), long: Math.hypot(a[0] - b[0], a[1] - b[1]) });
    const hang = (node: Node, x: number, y: number, first: boolean) => {
      if (node.kind === 'arm') {
        const s = state(node.id); const reach = node.cars * 0.7 + 0.24; const lift = first ? y - (3.85 - at[1]) / scale : 0.7; const py = y - lift; wire(`${node.id}-w`, [x, y], [x, py]); put(node.id, { x, y: py, turn: s.tilt, yaw: s.yaw * 0.24, long: reach });
        const c = Math.cos(s.tilt) * Math.cos(s.yaw * 0.24) * reach; const d = Math.sin(s.tilt) * reach; hang(node.left, x - c, py - d - 0.12, false); hang(node.right, x + c, py + d - 0.12, false); return;
      }
      const { branch } = node; const s = state(branch.id); const disc: Point = [x, y - (first ? y - (3.55 - at[1]) / scale : 0.9)]; wire(`${branch.id}-w`, [x, y], [x, disc[1] + 0.44]); put(branch.id, { x: disc[0], y: disc[1], yaw: s.yaw * 0.5 }); discs.current.set(branch.id, disc);
      const spots = Math.max(branch.seats, branch.leaves.length); const swing = Math.cos(s.yaw * 0.45 + Math.sin(time * 0.3 + hash(branch.id) % 7) * 0.25); let foot = disc[1] - 0.46;
      for (let i = 0; i < spots; i++) {
        const leaf = branch.leaves[i]; const step = leaf ? (i ? 0.92 : 0.8) : 0.42; const cy = foot - step + 0.12; const side = (i % 2 ? 1 : -1) * swing; wire(`${branch.id}-s${i}`, [x, foot], [x, cy + 0.3]);
        const ex = x + side * (leaf ? 0.6 : 0.3); wire(`${branch.id}-t${i}`, [x, cy + 0.3], [ex, cy + 0.22]); if (leaf) put(leaf.id, { x: ex, y: cy - 0.2, z: 0.1 + i * 0.02 }); else put(`${branch.id}-f${i}`, { x: ex, y: cy + 0.04 }); foot = cy + 0.3 - (leaf ? 0.02 : 0.08);
      }
    };
    if (tree) hang(tree, 0, top, true);
    const row = Math.max(3, Math.floor((width - 0.8) / 1.32)); ledge.forEach((leaf, i) => { const line = Math.floor(i / row); const inRow = Math.min(row, ledge.length - line * row); put(leaf.id, { x: (i % row - (inRow - 1) / 2) * 1.32 - at[0] / scale, y: (-4.22 - at[1]) / scale + 0.2 + line * 0.95, z: 0.4 - line * 0.05, turn: ((hash(leaf.id) % 40) - 20) / 200 }); });
  };
  // Air: the pointer pushes whatever it passes, and everything swings back to where its weight wants it.
  useEffect(() => {
    if (still) return; const canvas = gl.domElement; const blow = (event: PointerEvent) => { const box = canvas.getBoundingClientRect(); const x = ((event.clientX - box.left) / box.height * 10 - box.width / box.height * 5 - at[0]) / scale; const y = ((0.5 - (event.clientY - box.top) / box.height) * 10 - at[1]) / scale; const push = Math.max(-30, Math.min(30, event.movementX)); states.current.forEach((s, id) => { const near = id.startsWith('arm-') ? 0.25 : Math.exp(-((s.x - x) ** 2 + (s.y - y) ** 2) * 0.6); s.yawV += push * 0.05 * near; s.tiltV += push * 0.0022 * near; }); };
    addEventListener('pointermove', blow, { passive: true }); return () => removeEventListener('pointermove', blow);
  }, [gl, still, scale, at]);
  useFrame(({ clock }, raw) => {
    const dt = Math.min(raw, 1 / 30); const time = clock.elapsedTime; const goals = (node: Node | undefined) => { if (!node || node.kind === 'car') return; const s = state(node.id); const want = Math.max(-0.3, Math.min(0.3, (node.left.weight - node.right.weight) * 0.085)); if (still) s.tilt = want; else { s.tiltV += ((want - s.tilt) * 5 - s.tiltV * 0.7) * dt; s.tilt += s.tiltV * dt; } goals(node.left); goals(node.right); }; goals(tree);
    if (!still) states.current.forEach((s, id) => { const calm = Math.sin(time * 0.35 + (hash(id) % 63) / 10) * 0.42; s.yawV += ((calm - s.yaw) * 3.2 - s.yawV * 0.9) * dt; s.yaw += s.yawV * dt; });
    const live = new Set<string>();
    layout.current?.((id, place) => {
      live.add(id); const people = place.z !== undefined; const s = people ? state(id) : undefined; let { x, y } = place;
      if (s) { const held = drag.current?.id === id && drag.current.moved ? drag.current : undefined; const speed = !s.set || still ? 1e4 : held ? 22 : 7; s.x = THREE.MathUtils.damp(s.x, held?.x ?? x, speed, raw); s.y = THREE.MathUtils.damp(s.y, held?.y ?? y, speed, raw); s.set = true; x = s.x; y = s.y; }
      for (const [copies, dx, dy, z] of [[front.current, 0, 0, place.z ?? 0], [back.current, ...DROP, -1]] as const) { const node = copies.get(id); if (!node) continue; node.visible = true; node.position.set(x + dx, y + dy, z); node.rotation.set(0, (place.yaw ?? 0) + (s ? s.yaw * 0.55 : 0), place.turn ?? 0); if (place.long) { if (id.startsWith('arm-') && !id.endsWith('-w')) node.scale.set(place.long, 1, 1); else node.scale.set(1, place.long, 1); } }
      const mesh = front.current.get(id)?.children[0] as THREE.Mesh | undefined; const u = (mesh?.material as THREE.ShaderMaterial | undefined)?.uniforms; if (u?.uYaw) { u.uYaw.value = s ? s.yaw * 0.55 : (place.yaw ?? 0); u.uHot.value = THREE.MathUtils.damp(u.uHot.value, hot === id ? 1 : 0, 10, raw); }
    }, still ? 0 : time);
    for (const copies of [front.current, back.current]) copies.forEach((node, id) => { if (!live.has(id)) node.visible = false; });
  });
  const grab = (id: string) => (event: { stopPropagation: () => void; nativeEvent: PointerEvent }) => {
    event.stopPropagation(); if (!onPick) return; const box = gl.domElement.getBoundingClientRect(); const here = (now: PointerEvent): Point => [((now.clientX - box.left) / box.height * 10 - box.width / box.height * 5 - at[0]) / scale, ((0.5 - (now.clientY - box.top) / box.height) * 10 - at[1]) / scale]; const [x, y] = here(event.nativeEvent); drag.current = { id, x, y, moved: false };
    const move = (now: PointerEvent) => { const d = drag.current; if (!d || locked) return; const [u, v] = here(now); if (Math.hypot(u - x, v - y) > 0.18) d.moved = true; d.x = u; d.y = v; };
    const stop = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', stop); drag.current = undefined; };
    const up = () => { const d = drag.current; stop(); if (!d) return; if (!d.moved) { onPick(id); return; } let best = ''; let near = 1.7; discs.current.forEach(([cx, cy], car) => { const far = Math.abs(cx - d.x) + (d.y > cy + 1 ? 5 : 0); if (far < near) { near = far; best = car; } }); if (d.y * scale + at[1] < -3.4) onHang?.(id, ''); else if (best) onHang?.(id, best); };
    addEventListener('pointermove', move); addEventListener('pointerup', up); addEventListener('pointercancel', stop);
  };
  const armGeometry = useMemo(() => { const curve = new THREE.QuadraticBezierCurve3(new THREE.Vector3(-1, -0.12, 0), new THREE.Vector3(0, 0.12, 0), new THREE.Vector3(1, -0.12, 0)); return new THREE.TubeGeometry(curve, 40, 0.024, 6); }, []);
  const arms: string[] = []; const collect = (node?: Node) => { if (node?.kind === 'arm') { arms.push(node.id); collect(node.left); collect(node.right); } }; collect(tree);
  const people = [...branches.flatMap(branch => branch.leaves.map(leaf => ({ leaf, color: leaf.color ?? branch.color, clear: 0 }))), ...ledge.map(leaf => ({ leaf, color: leaf.color ?? '#fff1e2', clear: leaf.color ? 0 : 1 }))].sort((a, b) => a.leaf.id.localeCompare(b.leaf.id));
  const copy = (refs: RefObject<Map<string, THREE.Object3D>>, id: string) => (node: THREE.Object3D | null) => { if (node) refs.current.set(id, node); else refs.current.delete(id); };
  return (
    <group position={[at[0], at[1], 0]} scale={scale}>
      {[back, front].map((refs, layer) => { const wire = layer ? WIRE : WIRE_SHADE; return <group key={layer}>
        {arms.map(id => <group key={id}><mesh ref={copy(refs, id)} geometry={armGeometry} material={wire} /><mesh ref={copy(refs, `${id}-w`)} geometry={ROD} material={wire} /></group>)}
        {branches.map(branch => { const spots = Math.max(branch.seats, branch.leaves.length); return <group key={branch.id}>
          <mesh ref={copy(refs, `${branch.id}-w`)} geometry={ROD} material={wire} />
          {Array.from({ length: spots }, (_, i) => <group key={i}><mesh ref={copy(refs, `${branch.id}-s${i}`)} geometry={ROD} material={wire} /><mesh ref={copy(refs, `${branch.id}-t${i}`)} geometry={ROD} material={wire} />{i >= branch.leaves.length && <mesh ref={copy(refs, `${branch.id}-f${i}`)} geometry={RING} material={wire} />}</group>)}
          <group ref={copy(refs, branch.id)} onClick={layer && onHang ? event => { event.stopPropagation(); if (hot) onHang(hot, branch.id); } : undefined}><Piece geometry={ROUND} color={new THREE.Color(branch.color).multiplyScalar(0.55).getStyle()} seed={hash(branch.id) % 17} clear={0} shadow={!layer} />{layer === 1 && branch.name && <Label text={branch.name} className="on-glass driver" position={[0, 0, 0.2]} />}</group>
        </group>; })}
        {people.map(({ leaf, color, clear }) => <group key={leaf.id} ref={copy(refs, leaf.id)} onPointerDown={layer && onPick ? grab(leaf.id) : undefined}><group scale={leaf.big ? 1.3 : 1}><Piece geometry={CUT[hash(leaf.id) % CUT.length]} color={color} seed={hash(leaf.id) % 23} clear={clear} shadow={!layer} />{layer === 1 && leaf.name && <Label text={leaf.name} className={`on-glass${clear ? ' clear' : ''}${hot === leaf.id ? ' hot' : ''}`} position={[0, 0, 0.2]} />}</group></group>)}
      </group>; })}
    </group>
  );
}
function Piece({ geometry, color, seed, clear, shadow }: { geometry: THREE.BufferGeometry; color: string; seed: number; clear: number; shadow: boolean }) {
  const material = useMemo(() => shadow ? stain(color, clear) : glass(color, seed, clear), [color, clear, shadow, seed]); useEffect(() => () => material.dispose(), [material]);
  return <mesh geometry={geometry} material={material} />;
}
function Wall({ ledge }: { ledge: boolean }) {
  const { size } = useThree(); const still = useStill(); const wide = size.width / size.height * 10; const material = useMemo(() => new THREE.ShaderMaterial({ vertexShader: 'varying vec2 vAt; void main(){ vAt = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }', fragmentShader: WALL, uniforms: { uTime: { value: 0 }, uAspect: { value: 1.6 } } }), []);
  useFrame(({ clock }) => { material.uniforms.uAspect.value = size.width / size.height; material.uniforms.uTime.value = still ? 0 : clock.elapsedTime; });
  return <><OrthographicCamera makeDefault position={[0, 0, 20]} zoom={size.height / 10} /><mesh material={material} position-z={-3}><planeGeometry args={[wide * 1.05, 10.4]} /></mesh>
    {ledge && <group position={[0, -4.62, 0]}><mesh position={[0, 0, -0.5]}><planeGeometry args={[wide * 1.05, 0.34]} /><meshBasicMaterial color="#fff0dc" /></mesh><mesh position={[0, -0.43, -0.5]}><planeGeometry args={[wide * 1.05, 0.55]} /><meshBasicMaterial color="#e9b690" /></mesh></group>}</>;
}
export function MobileScene({ label, ledgeAlways, fit, ...props }: MobileProps & { label: string; ledgeAlways?: boolean; fit: (width: number) => { scale: number; at: Point } }) {
  return <Stage label={label} className="stage mobile"><Wall ledge={!!ledgeAlways || !!props.ledge?.length} /><Fitted fit={fit} {...props} /></Stage>;
}
function Fitted({ fit, ...props }: MobileProps & { fit: (width: number) => { scale: number; at: Point } }) { const { size } = useThree(); const width = size.width / size.height * 10; const { scale, at } = useMemo(() => fit(width), [fit, width]); return <Mobile {...props} scale={scale} at={at} />; }
/** How wide a mobile of this many cars hangs, in its own units. */
export const spread = (cars: number) => Math.max(1, cars) * 3.05;
