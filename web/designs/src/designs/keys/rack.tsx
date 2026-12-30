import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Rack, type Chain } from '../../core/physics';
import { useStill } from '../../core/scene';

export interface Tag { id: string; w: number; h: number; face: ReactNode; label?: string; movable?: boolean; picked?: boolean }
export interface TagChain { id: string; tags: Tag[] }
/** Lays chains out in rows across whatever width there is, hangs them, and reports where a dragged tag was let go. */
export function KeyRack({ chains, gap = 26, onTap, onDrop, min = 0 }: { chains: TagChain[]; gap?: number; min?: number; onTap?: (id: string) => void; onDrop?: (id: string, chain: string) => void }) {
  const box = useRef<HTMLDivElement>(null); const nodes = useRef(new Map<string, HTMLElement>()); const [width, setWidth] = useState(0); const still = useStill(); const rack = useRef<Rack>(null); rack.current ??= new Rack();
  const press = useRef<{ id: string; x: number; y: number; moved: boolean }>(undefined); const [target, setTarget] = useState('');
  useLayoutEffect(() => { const observer = new ResizeObserver(([entry]) => setWidth(Math.round(entry.contentRect.width))); observer.observe(box.current!); return () => observer.disconnect(); }, []);
  const cell = Math.max(1, ...chains.flatMap(chain => chain.tags.map(tag => tag.w))) + gap; const columns = Math.max(1, Math.min(chains.length, Math.floor((width + gap) / cell)));
  const placed: (Chain & { long: number })[] = []; let y = 34;
  for (let i = 0; i < chains.length; i += columns) { const row = chains.slice(i, i + columns); const longest = Math.max(...row.map(chain => chain.tags.reduce((sum, tag) => sum + tag.h, 0))); row.forEach((chain, k) => placed.push({ id: chain.id, x: width / 2 + (k - (row.length - 1) / 2) * cell, y, items: chain.tags.map(({ id, w, h }) => ({ id, w, h })), long: longest })); y += longest + 62; }
  const height = Math.max(min, y); const key = JSON.stringify([placed]);
  useLayoutEffect(() => {
    if (!width) return; rack.current!.hang(placed, still);
    if (still) rack.current!.each(paint);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, still]);
  const paint = (id: string, x: number, top: number, angle: number) => { const node = nodes.current.get(id); if (node) node.style.transform = `translate(${x.toFixed(2)}px, ${top.toFixed(2)}px) rotate(${angle.toFixed(4)}rad)`; };
  useEffect(() => { if (still) return; let frame = 0; let last = performance.now(); let owed = 0; const tick = (now: number) => { owed = Math.min(50, owed + now - last); last = now; while (owed >= 16) { rack.current!.step(); owed -= 16.667; } rack.current!.each(paint); frame = requestAnimationFrame(tick); }; frame = requestAnimationFrame(tick); return () => cancelAnimationFrame(frame); }, [still]);
  const at = (event: { clientX: number; clientY: number }) => { const rect = box.current!.getBoundingClientRect(); return [event.clientX - rect.left, event.clientY - rect.top] as const; };
  const over = (x: number, top: number) => placed.filter(chain => Math.abs(chain.x - x) < cell / 2 && top > chain.y - 40 && top < chain.y + chain.long + 70)[0]?.id ?? '';
  return (
    <div ref={box} className="rack" style={{ height }}
      onPointerMove={event => { const [x, top] = at(event); const now = press.current; if (!now) { if (!still) rack.current!.breeze(x, top, event.movementX); return; }
        if (!now.moved && Math.hypot(x - now.x, top - now.y) > 8) { now.moved = true; rack.current!.grab(now.id, x, top); box.current!.setPointerCapture(event.pointerId); } if (now.moved) { rack.current!.drag(x, top); setTarget(over(x, top)); } }}
      onPointerUp={event => { const now = press.current; press.current = undefined; setTarget(''); if (!now) return; if (!now.moved) return; const [x, top] = at(event); rack.current!.drop(); rack.current!.hang(placed, still); onDrop?.(now.id, over(x, top)); }}
      onPointerCancel={() => { press.current = undefined; setTarget(''); rack.current!.drop(); rack.current!.hang(placed, still); }}>
      {placed.map(chain => <i key={chain.id} className={`hook${target === chain.id ? ' near' : ''}`} style={{ left: chain.x, top: chain.y }} />)}
      {chains.flatMap(chain => chain.tags).map(tag => { const props = { ref: (node: HTMLElement | null) => { if (node) nodes.current.set(tag.id, node); else nodes.current.delete(tag.id); }, className: `hung${tag.movable ? ' movable' : ''}${tag.picked ? ' picked' : ''}`, style: { width: tag.w, height: tag.h } };
        return tag.movable ? <button key={tag.id} type="button" {...props} aria-pressed={!!tag.picked} aria-label={tag.label} onPointerDown={event => { const [x, top] = at(event); press.current = { id: tag.id, x, y: top, moved: false }; }} onClick={() => onTap?.(tag.id)}>{tag.face}</button> : <div key={tag.id} {...props}>{tag.face}</div>; })}
    </div>
  );
}
