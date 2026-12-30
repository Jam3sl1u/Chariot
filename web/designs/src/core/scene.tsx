// The three.js canvas every 3D design mounts, plus the small maths they share.
import { Component, useEffect, useRef, useState, type ReactNode } from 'react';
import { Canvas, useFrame, useThree, type CanvasProps } from '@react-three/fiber';
import * as THREE from 'three';

export function useStill() {
  const query = '(prefers-reduced-motion: reduce)'; const [still, setStill] = useState(() => matchMedia(query).matches);
  useEffect(() => { const media = matchMedia(query); const update = () => setStill(media.matches); media.addEventListener('change', update); return () => media.removeEventListener('change', update); }, []);
  return still;
}
export function useWide(min = 900) {
  const query = `(min-width: ${min}px)`; const [wide, setWide] = useState(() => matchMedia(query).matches);
  useEffect(() => { const media = matchMedia(query); const update = () => setWide(media.matches); media.addEventListener('change', update); return () => media.removeEventListener('change', update); }, [query]);
  return wide;
}
/** No WebGL, or a lost context, leaves the page's text and controls working without the picture. */
class Quiet extends Component<{ children: ReactNode }, { failed: boolean }> { state = { failed: false }; static getDerivedStateFromError() { return { failed: true }; } render() { return this.state.failed ? null : this.props.children; } }
export function Stage({ children, className = 'stage', label, ...props }: CanvasProps & { className?: string; label?: string }) {
  return <div className={className} role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true}><Quiet><Canvas dpr={[1, 1.75]} gl={NEUTRAL} {...props}>{children}</Canvas></Quiet></div>;
}
/** Keeps colours as they were chosen. The default film curve greys them. */
const NEUTRAL = { toneMapping: THREE.NeutralToneMapping };
export const damp = THREE.MathUtils.damp;
/** The same "random" numbers every time, so a scene does not reshuffle on each render. */
export function seeded(seed: number) { let a = seed * 2654435761 >>> 0; return () => { a = a + 0x6d2b79f5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
export const hash = (value: string) => [...value].reduce((sum, char) => Math.imul(sum ^ char.charCodeAt(0), 16777619) >>> 0, 2166136261);

/** Value noise for shaders. */
export const NOISE = /* glsl */`
float hash21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.-2.*f); return mix(mix(hash21(i), hash21(i+vec2(1,0)), f.x), mix(hash21(i+vec2(0,1)), hash21(i+vec2(1,1)), f.x), f.y); }
float fbm(vec2 p){ float v = 0., a = .5; for(int i=0;i<5;i++){ v += a*noise(p); p = p*2.03 + 17.1; a *= .5; } return v; }
`;

/** Plain text pinned to a point in the scene. One DOM node each, moved directly, so React never re-renders for it. */
export function Label({ text, className = 'tag', position = [0, 0, 0] }: { text: string; className?: string; position?: [number, number, number] }) {
  const group = useRef<THREE.Group>(null); const node = useRef<HTMLDivElement>(null); const { gl, size } = useThree(); const at = useRef(new THREE.Vector3());
  useEffect(() => { const element = document.createElement('div'); element.style.cssText = 'position:absolute;left:0;top:0;pointer-events:none;will-change:transform;visibility:hidden'; gl.domElement.parentElement?.append(element); node.current = element; return () => element.remove(); }, [gl]);
  useEffect(() => { if (node.current) { node.current.className = className; node.current.textContent = text; } }, [text, className]);
  useFrame(({ camera }) => {
    if (!group.current || !node.current) return; const p = group.current.getWorldPosition(at.current).project(camera); const { style } = node.current;
    style.visibility = p.z < 1 && Math.abs(p.x) < 1.2 && Math.abs(p.y) < 1.2 ? 'visible' : 'hidden';
    style.transform = `translate(${((p.x + 1) / 2 * size.width).toFixed(1)}px, ${((1 - p.y) / 2 * size.height).toFixed(1)}px) translate(-50%, 0)`;
  });
  return <group ref={group} position={position} />;
}
