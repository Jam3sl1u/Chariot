import { useFrame, useThree } from '@react-three/fiber';
import { Bloom, EffectComposer } from '@react-three/postprocessing';
import { useMemo } from 'react';
import * as THREE from 'three';
import { NOISE, Stage, damp, useStill } from '../../core/scene';

// The 405 at dusk, in one fragment shader: sky, the Santa Ana hills, concrete, Botts' dots and traffic.
const ROAD = /* glsl */`
uniform float uTime, uAspect, uBeam; varying vec2 vUv;
${NOISE}
float lamp(vec2 p, vec2 at, float size){ float d = length((p - at) / size); return exp(-d * d * 2.6) + .06 / (1. + d * d); }
void main(){
  vec2 p = vec2((vUv.x - .5) * uAspect, vUv.y); float h = .235; vec3 c;
  vec3 low = vec3(.98,.50,.27), mid = vec3(.44,.31,.47), high = vec3(.030,.095,.175);
  if(p.y > h){
    float y = (p.y - h) / (1. - h); c = mix(low, mid, smoothstep(0., .24, y)); c = mix(c, high, smoothstep(.12, .72, y));
    float wisps = fbm(vec2(p.x * 1.5 + uTime * .004, y * 9.)); c += vec3(.75,.28,.16) * smoothstep(.52, .8, wisps) * smoothstep(.5, .05, y) * .5;
    for(int i = 0; i < 3; i++){ float f = float(i); float ridge = h + .070 - f * .022 + (fbm(vec2(p.x * (1.4 + f) + f * 9., f)) - .5) * (.10 - f * .024); float in_ = smoothstep(ridge + .0015, ridge - .0015, p.y); vec3 hill = mix(vec3(.36,.22,.33), vec3(.045,.075,.115), f / 2.); c = mix(c, hill, in_);
      if(i == 2){ vec2 g = vec2(p.x * 95., p.y * 170.); float on = step(.90, hash21(floor(g))); c += vec3(1.7,.95,.42) * on * smoothstep(.34, .0, length(fract(g) - .5)) * in_ * smoothstep(h, h + .008, p.y); } }
  } else {
    float z = .11 / (h - p.y + .0008); float x = p.x * z * 5.2; float travel = z * 1.5 + uTime * 1.35; float far = smoothstep(9., 1.2, z);
    float grit = fbm(vec2(x * 3., travel * 6.)); c = mix(vec3(.075,.095,.125), vec3(.15,.165,.19), grit) * mix(.5, 1., far);
    c = mix(c, vec3(.40,.24,.24), smoothstep(2., 14., z));
    float beam = exp(-pow((x - uBeam * 3.4) / 1.5, 2.)) * exp(-pow((z - .95) / .85, 2.)); c += vec3(.92,.88,.74) * beam * (.22 + .22 * grit);
    float lane = x / 1.55 + .5; float edge = abs(fract(lane) - .5); float near = .5 - edge; float w = .024 + z * .0022; float dash = step(fract(travel * .55), .42);
    float inside = step(abs(x), 4.6); float line = smoothstep(w, w * .45, near) * inside; c += vec3(.86,.88,.82) * line * dash * (.22 + beam * 1.3) * far;
    vec2 dot_ = vec2(near / .05, (fract(travel * 1.65) - .5) / .13); c += vec3(2.3,1.35,.35) * exp(-dot(dot_, dot_) * 1.7) * inside * (.25 + beam * 2.6) * smoothstep(7., .7, z);
    float shoulder = smoothstep(.06 + z * .004, .02, abs(abs(x) - 5.45)); c += mix(vec3(1.4,.95,.25), vec3(.9), step(0., x)) * shoulder * .4 * far;
  }
  for(int i = 0; i < 12; i++){
    float f = float(i); float side = i < 6 ? -1. : 1.; float speed = side < 0. ? -.95 - .4 * hash21(vec2(f, 1.)) : .10 + .13 * hash21(vec2(f, 2.));
    float q = fract(hash21(vec2(f, 7.)) + uTime * speed * .09); float z = mix(1.1, 15., q * q); float fade = smoothstep(0., .08, q) * smoothstep(1., .82, q);
    float x = side * (1.55 * floor(1. + hash21(vec2(f, 4.)) * 3.) - (side < 0. ? -4.6 : .4)); vec2 at = vec2(x / (z * 5.2), h - .11 / z + .075 / z); float gap = .085 / z; float s = .012 / z + .0012;
    vec3 tint = side < 0. ? vec3(2.6,2.35,1.8) : vec3(3.,.17,.10); c += tint * (lamp(p, at - vec2(gap, 0.), s) + lamp(p, at + vec2(gap, 0.), s)) * fade;
  }
  gl_FragColor = vec4(pow(c, vec3(1.75)) * 1.12, 1.);
}`;
function Dusk() {
  const { size } = useThree(); const still = useStill();
  const material = useMemo(() => new THREE.ShaderMaterial({ depthTest: false, toneMapped: false, vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }', fragmentShader: ROAD, uniforms: { uTime: { value: 4 }, uAspect: { value: 1 }, uBeam: { value: 0 } } }), []);
  useFrame(({ pointer }, dt) => { const u = material.uniforms; u.uAspect.value = size.width / size.height; if (!still) u.uTime.value += Math.min(dt, 0.05); u.uBeam.value = damp(u.uBeam.value, pointer.x, 4, dt); });
  return <mesh material={material} frustumCulled={false}><planeGeometry args={[2, 2]} /></mesh>;
}
export function Freeway() {
  return <Stage eventSource={document.getElementById('root')!} gl={{ toneMapping: THREE.NoToneMapping, antialias: false }} dpr={[1, 1.5]}><Dusk /><EffectComposer multisampling={0}><Bloom mipmapBlur luminanceThreshold={1} luminanceSmoothing={0.3} intensity={1.1} radius={0.72} /></EffectComposer></Stage>;
}
