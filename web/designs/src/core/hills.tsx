// Coastal hills under a marine layer, raymarched. `fog` goes from 1 (you cannot see the ridge) to 0 (a clear morning).
import { useFBO } from '@react-three/drei';
import { useFrame, useThree } from '@react-three/fiber';
import { useMemo } from 'react';
import * as THREE from 'three';
import { damp, useStill } from './scene';

export const HILLS = /* glsl */`
float h21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float n2(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*f*(f*(f*6.-15.)+10.); return mix(mix(h21(i), h21(i+vec2(1,0)), f.x), mix(h21(i+vec2(0,1)), h21(i+vec2(1,1)), f.x), f.y); }
float soft2(vec2 p){ mat2 turn = mat2(.8, .6, -.6, .8); return n2(p) * .5 + n2(turn * p * 2.07 + 5.3) * .3 + n2(turn * turn * p * 4.3 + 1.7) * .2; }
float land(vec2 p){ float b = n2(p * .16 + 3.7); float v = 3.4 * b * b + 1.25 * n2(p * .42 + 9.) * b + .34 * n2(p * 1.05); return v + max(0., p.y - 9.) * .075; }
float detail(vec2 p){ return land(p) + .10 * n2(p * 2.6) + .035 * n2(p * 7.); }
vec3 sky(vec3 rd, vec3 sun, float fog){
  float y = clamp(rd.y, 0., 1.); vec3 c = mix(vec3(.80,.80,.74), vec3(.36,.56,.68), smoothstep(0., .5, y)); c = mix(c, vec3(.70,.76,.78), fog * .72);
  float s = max(dot(rd, sun), 0.); c += vec3(1.,.72,.38) * (pow(s, 7.) * .30 + pow(s, 70.) * .30) * (1. - fog * .55); c += vec3(1.,.93,.78) * smoothstep(.99935, .9996, s) * (1. - fog * .35) * .7; return c;
}
vec3 morning(vec2 p, float t, float fog, float lift){
  vec3 ro = vec3(t * .02, 3.75 + lift * 1.5, -4.); vec3 rd = normalize(vec3(p.x, p.y, 1.75)); vec3 sun = normalize(vec3(.55, .30, 1.)); vec3 air = sky(rd, sun, fog); vec3 c = air;
  float d = .6; float was = d; float hit = -1.; for(int i = 0; i < 80; i++){ vec3 q = ro + rd * d; if(q.y < land(q.xz)){ for(int k = 0; k < 6; k++){ float mid = (was + d) * .5; vec3 m = ro + rd * mid; if(m.y < land(m.xz)) d = mid; else was = mid; } hit = d; break; } was = d; d += max((q.y - land(q.xz)) * .5, .012 * d); if(d > 46.) break; }
  if(hit > 0.){
    vec3 q = ro + rd * hit; vec2 e = vec2(.012 * hit + .01, 0.); vec3 n = normalize(vec3(detail(q.xz - e.xy) - detail(q.xz + e.xy), 2. * e.x, detail(q.xz - e.yx) - detail(q.xz + e.yx)));
    // Side light, so the folds of the hills read; the glow in the sky stays straight ahead.
    float light = clamp(dot(n, normalize(vec3(.72, .52, .12))) * .8 + .2, 0., 1.); float near = exp(-hit * .09); float grass = (soft2(q.xz * vec2(5., 14.)) - .5) * near;
    vec3 ground = mix(vec3(.50,.56,.30), vec3(.86,.74,.43), smoothstep(.3, .7, soft2(q.xz * .8) + grass * .5)); float oak = smoothstep(.56, .66, soft2(q.xz * 1.5 + 4.) + grass * .12) * smoothstep(3.6, 1.6, q.y); ground = mix(ground, vec3(.22,.33,.22), oak * .85);
    c = ground * (.42 * vec3(.74,.86,.98) + .86 * light * vec3(1.,.88,.66)); c += vec3(1.,.8,.5) * pow(1. - max(dot(n, -rd), 0.), 4.) * .14;
    c = mix(c, air, 1. - exp(-hit * .034));
  }
  // Fog lies in the valleys and has a lumpy top that drifts.
  float far = hit > 0. ? hit : 46.; float top = mix(1.0, 4.9, fog); float thick = mix(.22, .62, fog); float through = 1.; vec3 glow = vec3(0.); float stepLength = far / 22.; float jitter = h21(p * 731.7 + fract(t));
  for(int i = 0; i < 22; i++){ float s = (float(i) + jitter) * stepLength; vec3 q = ro + rd * s; float lump = n2(q.xz * .45 + vec2(t * .06, t * .02)) * 1.5 + n2(q.xz * 1.3 + vec2(t * .1, 0.)) * .55; float dens = smoothstep(.0, 1.6, top + lump - 1. - q.y) * thick; float a = 1. - exp(-dens * stepLength * .55); vec3 lit = mix(vec3(.72,.785,.81), vec3(1.,.90,.74), pow(max(dot(rd, sun), 0.), 5.) * .75) * (.90 + .13 * smoothstep(-1., 1.4, q.y - top)); glow += through * a * lit; through *= 1. - a; }
  return c * through + glow;
}`;
const SCREEN = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 1., 1.); }';
const FRAGMENT = /* glsl */`uniform float uTime, uAspect, uFog, uLift, uShift; varying vec2 vUv; ${HILLS}
void main(){ vec2 p = vec2((vUv.x - .5) * uAspect, vUv.y - uShift); gl_FragColor = vec4(morning(p, uTime, uFog, uLift), 1.); }`;
/** The same view drawn small and stretched, for when it is only glimpsed through glass. Costs about a sixth as much. */
export function FarHills({ fog, shift = 0.27, scale = 0.42 }: { fog: number; shift?: number; scale?: number }) {
  const { size, gl } = useThree(); const still = useStill(); const target = useFBO(Math.max(2, Math.round(size.width * scale)), Math.max(2, Math.round(size.height * scale)), { depthBuffer: false });
  const { room, eye, material, show } = useMemo(() => {
    const room = new THREE.Scene(); const material = new THREE.ShaderMaterial({ depthTest: false, depthWrite: false, toneMapped: false, vertexShader: SCREEN, fragmentShader: FRAGMENT, uniforms: { uTime: { value: 20 }, uAspect: { value: 1 }, uFog: { value: 1.12 }, uLift: { value: 0 }, uShift: { value: shift } } });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material); mesh.frustumCulled = false; room.add(mesh);
    return { room, eye: new THREE.Camera(), material, show: new THREE.ShaderMaterial({ depthWrite: false, toneMapped: false, vertexShader: SCREEN, fragmentShader: 'uniform sampler2D uMap; varying vec2 vUv; void main(){ gl_FragColor = vec4(texture2D(uMap, vUv).rgb, 1.); }', uniforms: { uMap: { value: null } } }) };
  }, [shift]);
  useFrame((_, dt) => { const u = material.uniforms; u.uAspect.value = size.width / size.height; u.uFog.value = still ? fog : damp(u.uFog.value, fog, 0.75, dt); if (!still) u.uTime.value += Math.min(dt, 0.05); show.uniforms.uMap.value = target.texture; const before = gl.getRenderTarget(); gl.setRenderTarget(target); gl.render(room, eye); gl.setRenderTarget(before); });
  return <mesh material={show} frustumCulled={false} renderOrder={5}><planeGeometry args={[2, 2]} /></mesh>;
}
export function Hills({ fog, shift = 0.27, lift = 0 }: { fog: number; shift?: number; lift?: number }) {
  const { size } = useThree(); const still = useStill();
  const material = useMemo(() => new THREE.ShaderMaterial({ depthTest: false, depthWrite: false, toneMapped: false, vertexShader: SCREEN, fragmentShader: FRAGMENT, uniforms: { uTime: { value: 20 }, uAspect: { value: 1 }, uFog: { value: 1.12 }, uLift: { value: 0 }, uShift: { value: shift } } }), [shift]);
  useFrame((_, dt) => { const u = material.uniforms; u.uAspect.value = size.width / size.height; u.uFog.value = still ? fog : damp(u.uFog.value, fog, 0.75, dt); u.uLift.value = still ? lift : damp(u.uLift.value, lift, 2, dt); if (!still) u.uTime.value += Math.min(dt, 0.05); });
  return <mesh material={material} frustumCulled={false} renderOrder={-10}><planeGeometry args={[2, 2]} /></mesh>;
}
