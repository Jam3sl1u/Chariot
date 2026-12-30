import { OrthographicCamera, useFBO } from '@react-three/drei';
import { useFrame, useThree } from '@react-three/fiber';
import { useMemo } from 'react';
import * as THREE from 'three';
import { arch, relax, shatter, type Point } from '../../core/geometry';
import { Pane, paneGeometry, shade } from '../../core/glass';
import { NOISE, Stage, seeded, useStill, useWide } from '../../core/scene';

const W = 3.9; const H = 8.6; const GLASS = 1;
export interface Bay { id: string; at: Point; color: string; lit: number }

/** Riders as groups of panes: each bay owns the shards nearest to it. */
function useBays(bays: Bay[], shards: number) {
  const key = bays.map(bay => `${bay.id}:${bay.at}`).join('|');
  return useMemo(() => {
    const outline = arch(W - 0.16, H - 0.16); const random = seeded(7 + bays.length);
    const centres = bays.length > 1 ? relax(bays.map(bay => bay.at), outline, 6) : bays.map(bay => bay.at);
    const inside = (p: Point) => outline.every((a, i) => { const b = outline[(i + 1) % outline.length]; return (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) >= 0; });
    const sites: Point[] = [];
    while (sites.length < shards) { const p: Point = [(random() - .5) * W, (random() - .5) * H]; if (inside(p)) sites.push(p); }
    const even = relax(sites, outline, 2);
    const owner = (p: Point) => { let best = 0; let near = Infinity; centres.forEach((c, i) => { const d = Math.hypot(c[0] - p[0], c[1] - p[1]); if (d < near) { near = d; best = i; } }); return bays[best]?.id ?? ''; };
    return shatter(even.map(at => ({ at, owner: owner(at) })), outline, 0.035, 0.1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, shards]);
}
/** The sign-in window: a sun with rays, over fields and a road. */
function useSunrise() {
  return useMemo(() => {
    const outline = arch(W - 0.16, H - 0.16); const sun: Point = [0, -1.15]; const random = seeded(3); const sites: { at: Point; owner: string }[] = [{ at: sun, owner: 'sun' }];
    [[0.72, 9, 'ray0'], [1.35, 13, 'ray1'], [2.1, 17, 'ray2'], [3, 21, 'ray3'], [4, 25, 'ray4'], [5.1, 27, 'ray5'], [6, 29, 'ray6']].forEach(([radius, n, owner], ring) => { for (let i = 0; i < Number(n); i++) { const t = (i + (ring % 2) / 2) / Number(n) * Math.PI * 2; const p: Point = [sun[0] + Math.cos(t) * Number(radius), sun[1] + Math.sin(t) * Number(radius)]; if (p[1] > -1.55) sites.push({ at: p, owner: String(owner) }); } });
    const road = (y: number) => Math.sin((y + 4.3) * 1.5) * 0.55; 
    for (let y = -4.2; y < -1.5; y += 0.5) { const c = road(y); sites.push({ at: [c, y], owner: 'road' }); for (const side of [-1, 1]) for (let k = 0; k < 3; k++) sites.push({ at: [c + side * (0.62 + k * 0.7 + random() * .15), y + (random() - .5) * .3], owner: `field${k + (side > 0 ? 3 : 0)}` }); }
    return shatter(sites, outline, 0.045, 0.075);
  }, []);
}
const SUNRISE: Record<string, string[]> = {
  sun: ['#ffc93a'], ray0: ['#ffab1a', '#ff8f12'], ray1: ['#f4641a', '#e23c1f'], ray2: ['#c4122f', '#d9345a'], ray3: ['#8f2f9e', '#b32a63'], ray4: ['#4b36b5', '#2f48cf'], ray5: ['#1c46c9', '#1467c4'], ray6: ['#12309c', '#0f7fb5'],
  road: ['#f3e6c4'], field0: ['#0b8259'], field1: ['#0a6a58'], field2: ['#0f9db0'], field3: ['#5e9a1e'], field4: ['#0b8259'], field5: ['#0a6a58'],
};

const WALL = /* glsl */`
uniform sampler2D uTex; uniform vec2 uWin; uniform vec2 uSize; uniform vec2 uCast; uniform float uTime; varying vec2 vAt;
${NOISE}
vec3 lightAt(vec2 p, float soft){
  // The sun is behind and to the left, so the window lands stretched, sheared, and softer the further it travels.
  p -= uWin + uCast; p.x -= p.y * -.34; vec2 uv = p / (uSize * vec2(1.42, 1.06)) + .5;
  vec2 far = smoothstep(vec2(-.02), vec2(.05), uv) * smoothstep(vec2(-.02), vec2(.05), 1. - uv); vec3 c = vec3(0.);
  for(int i = 0; i < 9; i++){ float a = float(i) * 2.399; vec2 o = vec2(cos(a), sin(a)) * sqrt(float(i) / 9.) * soft; c += textureLod(uTex, uv + o * vec2(1., .5), 2.4).rgb; }
  return c / 9. * far.x * far.y;
}
float opening(vec2 p, vec2 size){ // Signed distance to a pointed arch.
  float half_ = size.x * .5; float spring = size.y * .5 - size.x * .8660254; p.x = abs(p.x);
  if(p.y > spring) return length(p - vec2(-half_, spring)) - size.x;
  return max(p.x - half_, -p.y - size.y * .5);
}
void main(){
  float mottled = fbm(vAt * .9) * .6 + fbm(vAt * 7.) * .4;
  vec3 stone = mix(vec3(.545,.575,.56), vec3(.70,.72,.695), mottled);
  // Ashlar courses, just visible.
  float row = floor(vAt.y / 1.45); vec2 block = vec2(fract((vAt.x + mod(row, 2.) * 1.6) / 3.2) * 3.2, fract(vAt.y / 1.45) * 1.45);
  float joint = smoothstep(.028, .0, min(min(block.x, 3.2 - block.x), min(block.y, 1.45 - block.y))); stone *= 1. - joint * .13; stone *= .97 + .06 * hash21(vec2(row, floor((vAt.x + mod(row, 2.) * 1.6) / 3.2)));
  vec3 light = lightAt(vAt, .035 + .02 * sin(uTime * .15));
  float amount = clamp(max(light.r, max(light.g, light.b)) * 1.25, 0., 1.);
  vec3 c = mix(stone, stone * .42 + light * 1.02, amount * .92);
  float d = opening(vAt - uWin, uSize);
  c *= mix(.52, 1., smoothstep(0., .5, d)); c = mix(c, vec3(.36,.38,.375) * (.8 + .4 * mottled), smoothstep(.26, .24, d)); c *= mix(.45, 1., smoothstep(0., .2, abs(d)));
  gl_FragColor = vec4(c, 1.);
  #include <colorspace_fragment>
}`;

function Room({ x, children, cast }: { x: number; children: React.ReactNode; cast: Point }) {
  const { gl, scene, viewport, size } = useThree(); const still = useStill();
  const target = useFBO(512, 1024, { generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, type: THREE.HalfFloatType });
  const eye = useMemo(() => { const camera = new THREE.OrthographicCamera(-W / 2, W / 2, H / 2, -H / 2, 0.1, 20); camera.layers.set(GLASS); return camera; }, []);
  const wall = useMemo(() => new THREE.ShaderMaterial({ vertexShader: 'varying vec2 vAt; void main(){ vec4 w = modelMatrix * vec4(position,1.); vAt = w.xy; gl_Position = projectionMatrix * viewMatrix * w; }', fragmentShader: WALL, uniforms: { uTex: { value: target.texture }, uWin: { value: new THREE.Vector2() }, uSize: { value: new THREE.Vector2(W, H) }, uCast: { value: new THREE.Vector2() }, uTime: { value: 0 } } }), [target]);
  const backing = useMemo(() => paneGeometry(arch(W, H)), []);
  useFrame(({ clock }) => {
    wall.uniforms.uWin.value.set(x, 0); wall.uniforms.uTime.value = still ? 0 : clock.elapsedTime;
    const drift = still ? 0 : Math.sin(clock.elapsedTime * 0.06) * 0.35; wall.uniforms.uCast.value.set(cast[0] + drift, cast[1]);
    eye.position.set(x, 0, 10); eye.updateMatrixWorld(); gl.setRenderTarget(target); gl.setClearColor(0, 0); gl.clear(); gl.render(scene, eye); gl.setRenderTarget(null);
  });
  return (
    <>
      <OrthographicCamera makeDefault position={[0, 0, 10]} zoom={size.height / 10} />
      <mesh material={wall} position={[0, 0, -1]}><planeGeometry args={[viewport.width * 1.1, 11]} /></mesh>
      <mesh geometry={backing} position={[x, 0, -0.2]}><meshBasicMaterial color="#1a1d21" /></mesh>
      <group position={[x, 0, 0]}>{children}</group>
    </>
  );
}
function Placed({ children, side }: { children: (x: number) => React.ReactNode; side: 'left' | 'centre' }) {
  const { size } = useThree(); const width = size.width / size.height * 10;
  return children(side === 'centre' ? 0 : -width / 2 + W / 2 + Math.min(1.1, width * 0.06));
}

export function WindowScene({ bays, hot, onOver, onPick, label }: { bays: Bay[]; hot: string; onOver?: (id: string) => void; onPick?: (id: string) => void; label: string }) {
  const wide = useWide(); const pieces = useBays(bays, Math.max(64, Math.min(150, bays.length * 9))); const byId = new Map(bays.map(bay => [bay.id, bay]));
  return (
    <Stage label={label}><Placed side={wide ? 'left' : 'centre'}>{x => <Room x={x} cast={wide ? [5.9, -1.1] : [2.6, -1.4]}>
      {pieces.map((piece, i) => { const bay = byId.get(piece.owner); return <Pane key={i} poly={piece.poly} seed={i * 0.37 % 5} layer={GLASS} sun={[-0.6, 1.6]} delay={0.15 + i * 0.006} color={shade(bay?.color ?? '#8899a0', i)} lit={bay?.lit ?? 0} hot={hot && piece.owner === hot ? 0.75 : 0} onOver={() => onOver?.(piece.owner)} onOut={() => onOver?.('')} onPick={() => onPick?.(piece.owner)} />; })}
    </Room>}</Placed></Stage>
  );
}
export function SunriseScene() {
  const wide = useWide(); const pieces = useSunrise();
  return <Stage><Placed side={wide ? 'left' : 'centre'}>{x => <Room x={x} cast={wide ? [5.6, -1] : [2.6, -1.4]}>{pieces.map((piece, i) => { const colors = SUNRISE[piece.owner] ?? ['#1c46c9']; const [cx, cy] = piece.poly[0]; return <Pane key={i} poly={piece.poly} seed={i * 0.37 % 5} layer={GLASS} sun={[0, -1.15]} delay={0.2 + Math.hypot(cx, cy + 1.15) * 0.22} color={colors[i % colors.length]} lit={1} />; })}</Room>}</Placed></Stage>;
}
