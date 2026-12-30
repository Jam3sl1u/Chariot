import { OrthographicCamera } from '@react-three/drei';
import { useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import gsap from 'gsap';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { slice, turn, type Point } from '../../core/geometry';
import { Pane, leadGeometry, shade } from '../../core/glass';
import { FarHills } from '../../core/hills';
import { Label, NOISE, Stage, useStill, useWide } from '../../core/scene';

const RIM = 4.18; const LEAD = 0.045;
/** A petal is a car: one light per seat, and the driver at the root of it. */
export interface Petal { id: string; color: string; driver: string; lights: { id: string; name: string; lit: number; color?: string }[] }
interface Piece { poly: Point[]; hole: Point[]; petal: string; light: string; color: string; lit: number; delay: number }

function useTracery(petals: Petal[]) {
  const key = JSON.stringify(petals);
  return useMemo(() => {
    const total = petals.reduce((sum, petal) => sum + petal.lights.length, 0) || 1; const step = Math.PI * 2 / total; let at = Math.PI / 2; const pieces: Piece[] = []; const middle = new Map<string, number>(); const names: { id: string; name: string; at: Point }[] = [];
    const add = (from: number, to: number, inner: (t: number) => number, outer: (t: number) => number, more: Omit<Piece, 'poly' | 'hole'>, gap = LEAD) => pieces.push({ poly: slice(from, to, inner, outer, gap), hole: slice(from, to, inner, outer, 0), ...more });
    const flat = (radius: number) => () => radius; let n = 0;
    for (const petal of petals) {
      const width = step * petal.lights.length; middle.set(petal.id, at - width / 2);
      const parts = Math.max(1, Math.round(width / 0.8)); for (let i = 0; i < parts; i++) add(at - width * (i + 1) / parts, at - width * i / parts, flat(0.62), flat(1.42), { petal: petal.id, light: '', color: shade(new THREE.Color(petal.color).multiplyScalar(0.62).getStyle(), n++, 0.06), lit: 1, delay: 0.1 });
      petal.lights.forEach((light, i) => {
        const from = at - step * (i + 1); const to = at - step * i; const cut = Math.max(1, Math.min(4, Math.round(step / 0.3))); const lobe = (x: number) => 3.05 + (RIM - 0.12 - 3.05) * Math.sqrt(Math.max(0, 1 - (x * 2 - 1) ** 2)); const color = light.color ?? petal.color; const delay = 0.35 + n * 0.012;
        add(from, to, flat(1.42), x => 2.02 + 0.14 * Math.sin(x * Math.PI), { petal: petal.id, light: light.id, color: shade(color, n++), lit: light.lit, delay });
        for (let k = 0; k < cut; k++) { const lens = (x: number) => (k + x) / cut; add(from + step * k / cut, from + step * (k + 1) / cut, x => 2.02 + 0.14 * Math.sin(lens(x) * Math.PI), x => lobe(lens(x)), { petal: petal.id, light: light.id, color: shade(color, n++), lit: light.lit, delay: delay + 0.12 }); }
        // The little spandrels between lobes are always lit, so the wheel keeps its shape on an empty week.
        add(from, from + step / 2, x => lobe(x / 2), flat(RIM), { petal: petal.id, light: '', color: shade('#f0b429', n++, 0.1), lit: 1, delay: 0.7 }); add(from + step / 2, to, x => lobe(0.5 + x / 2), flat(RIM), { petal: petal.id, light: '', color: shade('#f0b429', n++, 0.1), lit: 1, delay: 0.7 });
        const a = (from + to) / 2; if (light.name) names.push({ id: light.id, name: light.name, at: [Math.cos(a) * 2.95, Math.sin(a) * 2.95] });
      });
      at -= width;
    }
    const hub = Array.from({ length: 12 }, (_, i): Point => [Math.cos(i * Math.PI / 6) * 0.62, Math.sin(i * Math.PI / 6) * 0.62]); pieces.push({ hole: hub, poly: hub.map(([x, y]) => [x * 0.9, y * 0.9]), petal: '', light: '', color: '#ffca4a', lit: 1, delay: 0 });
    return { pieces, middle, names, lead: leadGeometry(pieces.map(piece => [piece.hole, piece.poly])) };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
}

const WALL = /* glsl */`uniform vec2 uAt; uniform float uGlow; varying vec2 vAt; ${NOISE}
void main(){
  float d = length(vAt - uAt) - ${RIM.toFixed(2)}; if(d < 0.) discard;
  float plaster = fbm(vAt * 1.3) * .6 + fbm(vAt * 9.) * .4; vec3 wall = mix(vec3(.0085,.017,.135), vec3(.016,.033,.225), plaster);
  // Two round mouldings cut into the stone, lit from the glass.
  float roll = smoothstep(.0, .05, d) * smoothstep(.34, .29, d); float curve = (d - .17) / .17; wall = mix(wall, vec3(.035,.062,.34) * (.8 - .55 * curve), roll);
  float bead = smoothstep(.42, .45, d) * smoothstep(.56, .53, d); wall = mix(wall, vec3(.032,.056,.31) * (.85 - .5 * (d - .49) / .07), bead); wall *= 1. - .35 * smoothstep(.0, .05, d) * smoothstep(.12, .05, d);
  wall += vec3(.95,.62,.30) * exp(-max(d, 0.) * .8) * .11 * uGlow; gl_FragColor = vec4(wall, 1.);
  #include <colorspace_fragment>
}`;

function Wheel({ petals, chosen, hot, spin, glow, names, mark, x, y, scale, waiting = [], onChoose, onPick }: RoseProps & { x: number; y: number; scale: number }) {
  const { size, viewport } = useThree(); const still = useStill(); const wheel = useRef<THREE.Group>(null); const { pieces, middle, names: written, lead } = useTracery(petals);
  const wall = useMemo(() => new THREE.ShaderMaterial({ vertexShader: 'varying vec2 vAt; void main(){ vAt = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }', fragmentShader: WALL, uniforms: { uAt: { value: new THREE.Vector2(0, 0) }, uGlow: { value: 0 } } }), []);
  const drag = useRef<{ from: number; start: number; moved: boolean }>(undefined); const live = useRef({ middle, onChoose, mark }); live.current = { middle, onChoose, mark };
  const goal = (id: string) => { const a = middle.get(id); return a === undefined ? undefined : mark - a; };
  const settle = (id: string, slow = 1.5) => { const g = wheel.current; const to = goal(id); if (!g || to === undefined) return; gsap.to(g.rotation, { z: g.rotation.z + turn(g.rotation.z, to), duration: still ? 0 : slow, ease: 'power3.inOut', overwrite: true }); };
  useEffect(() => { if (!spin) settle(chosen); return () => { if (wheel.current) gsap.killTweensOf(wheel.current.rotation); }; // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chosen, middle, spin]);
  useFrame((_, dt) => { wall.uniforms.uGlow.value = still ? glow : THREE.MathUtils.damp(wall.uniforms.uGlow.value, glow, 1.5, dt); if (spin && wheel.current && !still) wheel.current.rotation.z -= dt * 0.045; });
  // Turn the wheel by hand; it comes to rest on whichever car is nearest the text.
  const angle = (event: PointerEvent, box: DOMRect) => Math.atan2(-(event.clientY - box.top - (0.5 - y / 10) * box.height), event.clientX - box.left - (box.width / 2 + x / 10 * box.height));
  const grab = (event: ThreeEvent<PointerEvent>) => {
    if (spin || !onChoose) return; const canvas = event.nativeEvent.target as HTMLElement; const box = canvas.getBoundingClientRect(); const g = wheel.current!; gsap.killTweensOf(g.rotation); drag.current = { from: angle(event.nativeEvent, box), start: g.rotation.z, moved: false }; let last = drag.current.from;
    const move = (now: PointerEvent) => { const state = drag.current; if (!state) return; const a = angle(now, box); g.rotation.z += turn(last, a); last = a; if (Math.abs(g.rotation.z - state.start) > 0.06) state.moved = true; };
    const up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', up); const moved = drag.current?.moved; if (moved) { let best = ''; let near = 9; live.current.middle.forEach((a, id) => { const far = Math.abs(turn(a + g.rotation.z, live.current.mark)); if (far < near) { near = far; best = id; } }); live.current.onChoose?.(best); settle(best, 0.7); } else settle(chosen); setTimeout(() => { drag.current = undefined; }); };
    addEventListener('pointermove', move); addEventListener('pointerup', up); addEventListener('pointercancel', up);
  };
  const arc = Math.min(0.158, 2.05 / Math.max(1, waiting.length - 1));
  return (
    <>
      <OrthographicCamera makeDefault position={[0, 0, 10]} zoom={size.height / 10} />
      <group position={[x, y, 0]} scale={scale}>
        <mesh material={wall} position-z={-1}><planeGeometry args={[(viewport.width + Math.abs(x) * 2) * 1.3 / scale, 26]} /></mesh>
        <group ref={wheel} rotation-z={spin ? 0 : (goal(chosen) ?? 0) + 1.1} onPointerDown={grab}>
          {pieces.map((piece, i) => <Pane key={i} poly={piece.poly} seed={i * 0.37 % 5} clear strip={piece.petal !== ''} color={piece.color} lit={piece.lit} delay={still ? 0 : piece.delay} sun={[0, 0]} hot={(hot && piece.light === hot) ? 0.75 : piece.petal === chosen && !spin ? 0.09 : 0}
            onPick={() => { if (drag.current?.moved) return; if (piece.light && piece.lit && piece.petal === chosen) onPick?.(piece.light); else onChoose?.(piece.petal); }} />)}
          <mesh geometry={lead} position-z={0.02}><meshBasicMaterial color="#070b2c" side={THREE.DoubleSide} /></mesh>
          {names && written.map(({ id, name, at }) => <Label key={id} text={name} className="in-glass" position={[at[0], at[1], 0.1]} />)}
        </group>
        {waiting.map((id, i) => { const a = ((waiting.length - 1) / 2 - i) * arc; return <group key={id} position={[Math.cos(a) * 4.94, Math.sin(a) * 4.94, 0]}><mesh position-z={-0.05}><circleGeometry args={[0.31, 28]} /><meshBasicMaterial color="#070b2c" /></mesh><Pane poly={ROUND} seed={i} color="#8f9ec9" lit={0} hot={hot === id ? 1 : 0} onPick={() => onPick?.(id)} /></group>; })}
      </group>
    </>
  );
}
const ROUND = Array.from({ length: 18 }, (_, i): Point => [Math.cos(i * Math.PI / 9) * 0.26, Math.sin(i * Math.PI / 9) * 0.26]);

export interface RoseProps { petals: Petal[]; chosen: string; hot?: string; spin?: boolean; glow: number; names?: boolean; mark: number; waiting?: string[]; onChoose?: (id: string) => void; onPick?: (id: string) => void }
export function RoseScene({ fog, label, ...props }: Omit<RoseProps, 'mark'> & { fog: number; label: string }) {
  const wide = useWide();
  return <Stage label={label} className="stage rose"><Placed wide={wide}>{(x, y, scale) => <Wheel {...props} mark={wide ? 0 : -Math.PI / 2} x={x} y={y} scale={scale} waiting={wide ? props.waiting : []} />}</Placed><FarHills fog={fog} shift={wide ? 0.34 : 0.4} /></Stage>;
}
/** On a wide screen the wheel hangs off the left edge; on a phone it hangs off the top. */
function Placed({ wide, children }: { wide: boolean; children: (x: number, y: number, scale: number) => React.ReactNode }) {
  const { size } = useThree(); const width = size.width / size.height * 10; if (wide) return children(-width / 2 + Math.max(1.2, width * 0.132), 0, Math.min(1, width / 15));
  const scale = width * 0.62 / RIM; return children(0, 5 - RIM * scale * 0.62, scale);
}
