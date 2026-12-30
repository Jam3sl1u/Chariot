// Glass, drawn in a shader: dye that thickens and thins, darker where it meets the lead, brightest near the sun.
import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import type { Point } from './geometry';
import { NOISE, damp, seeded, useStill } from './scene';

/** Ruby, cobalt, amber, emerald, violet, turquoise: the pot-metal colours glaziers actually had. */
export const DYES = ['#c4122f', '#1c46c9', '#f29a12', '#0b8259', '#7a2fa8', '#0f9db0', '#e2577d', '#8aa316'];
export const dye = (index: number) => DYES[index % DYES.length];

/** The strip of lead between a pane and the edge of its opening. Both outlines need the same number of points. */
export function leadGeometry(pairs: [Point[], Point[]][]) {
  const position: number[] = [];
  pairs.forEach(([outer, inner]) => outer.forEach((a, i) => { const j = (i + 1) % outer.length; const b = outer[j]; const c = inner[i]; const d = inner[j]; position.push(...a, 0, ...b, 0, ...c, 0, ...b, 0, ...d, 0, ...c, 0); }));
  const geometry = new THREE.BufferGeometry(); geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3)); return geometry;
}
/** No two sheets of glass match: shift each piece a little around its colour. */
export function shade(color: string, i: number, spread = 0.13) { const c = new THREE.Color(color); const random = seeded(i + 1); c.offsetHSL((random() - .5) * 0.05, 0, (random() - .5) * spread); return `#${c.getHexString()}`; }
/** A polygon as a fan around its middle. `edge` runs 0 to 1 from the middle to the rim. */
export function paneGeometry(poly: Point[]) {
  const [cx, cy] = poly.reduce(([x, y], p) => [x + p[0] / poly.length, y + p[1] / poly.length], [0, 0]);
  const position: number[] = []; const edge: number[] = [];
  poly.forEach((a, i) => { const b = poly[(i + 1) % poly.length]; position.push(cx, cy, 0, a[0], a[1], 0, b[0], b[1], 0); edge.push(0, 1, 1); });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3)); geometry.setAttribute('edge', new THREE.Float32BufferAttribute(edge, 1));
  return geometry;
}
/** A pane cut by `slice`: its two bent sides are matched point for point, so a hollow side stays hollow. */
export function stripGeometry(poly: Point[]) {
  const n = poly.length / 2; const position: number[] = []; const edge: number[] = [];
  const at = (i: number, row: number): Point => { const a = poly[i]; const b = poly[poly.length - 1 - i]; return row === 0 ? a : row === 2 ? b : [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]; };
  const put = (i: number, row: number) => { position.push(...at(i, row), 0); edge.push(row !== 1 || i === 0 || i === n - 1 ? 1 : 0); };
  for (let i = 0; i < n - 1; i++) for (let row = 0; row < 2; row++) { put(i, row); put(i + 1, row); put(i, row + 1); put(i + 1, row); put(i + 1, row + 1); put(i, row + 1); }
  const geometry = new THREE.BufferGeometry(); geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3)); geometry.setAttribute('edge', new THREE.Float32BufferAttribute(edge, 1)); return geometry;
}
const VERTEX = /* glsl */`attribute float edge; varying float vEdge; varying vec2 vAt; void main(){ vEdge = edge; vec4 w = modelMatrix * vec4(position,1.); vAt = position.xy; gl_Position = projectionMatrix * viewMatrix * w; }`;
const FRAGMENT = /* glsl */`
uniform vec3 uColor; uniform float uLit, uSeed, uHot, uTime, uClear; uniform vec2 uSun; varying float vEdge; varying vec2 vAt;
${NOISE}
void main(){
  vec2 q = vAt * 1.5 + uSeed * 11.; float warp = fbm(q);
  float streak = fbm(vec2(q.x * 1.3 + warp * 1.8, q.y * 4.2 + warp));
  float seedy = smoothstep(.93, .99, noise(vAt * 24. + uSeed * 40.));
  float sun = exp(-dot(vAt - uSun, vAt - uSun) * .12) * (.92 + .08 * sin(uTime * .4 + uSeed * 6.));
  float rim = mix(1., .5, smoothstep(.62, 1., vEdge));
  vec3 dyed = pow(uColor, vec3(mix(1.5, .62, streak)));
  vec3 lit = dyed * (.62 + .95 * sun) * rim + dyed * seedy * .5;
  vec3 plain = vec3(.55, .62, .64) * (.62 + .38 * streak) * mix(1., .7, smoothstep(.62, 1., vEdge)) * (.8 + .3 * sun);
  vec3 c = mix(plain, lit, uLit); c += (uColor * .5 + .12) * uHot * (1. - vEdge * .4);
  // Clear glass shows whatever is behind it, with a little wobble and a brighter edge.
  float pale = .03 + .12 * streak + .22 * smoothstep(.75, 1., vEdge) + uHot * .35;
  gl_FragColor = vec4(mix(c, mix(vec3(.93,.97,1.), c, uLit), uClear), mix(1., mix(pale, 1., uLit), uClear));
  #include <colorspace_fragment>
}`;
export function glassMaterial(seed: number, clear = false) {
  return new THREE.ShaderMaterial({ vertexShader: VERTEX, fragmentShader: FRAGMENT, side: THREE.DoubleSide, transparent: clear, uniforms: { uClear: { value: clear ? 1 : 0 }, uColor: { value: new THREE.Color('#888') }, uLit: { value: 0 }, uSeed: { value: seed }, uHot: { value: 0 }, uTime: { value: 0 }, uSun: { value: new THREE.Vector2(0, 0) } } });
}
export interface PaneProps { poly: Point[]; color: string; lit: number; hot?: number; seed: number; sun?: Point; layer?: number; clear?: boolean; strip?: boolean; delay?: number; onOver?: () => void; onOut?: () => void; onPick?: () => void }
export function Pane({ poly, color, lit, hot = 0, seed, sun = [0, 0], layer, clear = false, strip = false, delay = 0, onOver, onOut, onPick }: PaneProps) {
  const geometry = useMemo(() => (strip ? stripGeometry : paneGeometry)(poly), [poly, strip]); const material = useMemo(() => glassMaterial(seed, clear), [seed, clear]);
  const target = useMemo(() => new THREE.Color(color), [color]); const mesh = useRef<THREE.Mesh>(null); const born = useRef<number>(undefined); const still = useStill();
  useEffect(() => () => { geometry.dispose(); }, [geometry]); useEffect(() => () => { material.dispose(); }, [material]);
  useEffect(() => { if (layer !== undefined) mesh.current?.layers.enable(layer); }, [layer]);
  useFrame(({ clock }, dt) => {
    born.current ??= clock.elapsedTime; const u = material.uniforms; const on = still || clock.elapsedTime - born.current > delay;
    // An unlit pane takes its colour at once; a lit one is re-dyed as you watch.
    if (still || u.uLit.value < 0.05) u.uColor.value.copy(target); else u.uColor.value.lerp(target, 1 - Math.exp(-5 * dt));
    u.uLit.value = still ? lit : damp(u.uLit.value, on ? lit : 0, 3.2, dt); u.uHot.value = still ? hot : damp(u.uHot.value, hot, 9, dt); u.uTime.value = still ? 0 : clock.elapsedTime; u.uSun.value.set(sun[0], sun[1]);
  });
  return <mesh ref={mesh} geometry={geometry} material={material} onPointerOver={onOver && (event => { event.stopPropagation(); onOver(); })} onPointerOut={onOut} onClick={onPick && (event => { event.stopPropagation(); onPick(); })} />;
}
