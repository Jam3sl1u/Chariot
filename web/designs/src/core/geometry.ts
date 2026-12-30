// Cutting glass: flat convex polygons, worked out with half-plane clipping. No three.js, so tests can import it.
export type Point = [number, number];

/** Keeps the part of a convex polygon where nx*x + ny*y <= c. */
export function clip(poly: Point[], nx: number, ny: number, c: number): Point[] {
  const out: Point[] = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]; const b = poly[(i + 1) % poly.length];
    const da = nx * a[0] + ny * a[1] - c; const db = nx * b[0] + ny * b[1] - c;
    if (da <= 0) out.push(a);
    if ((da < 0 && db > 0) || (da > 0 && db < 0)) { const t = da / (da - db); out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]); }
  }
  return out;
}
export function area(poly: Point[]) { let sum = 0; poly.forEach(([x, y], i) => { const [u, v] = poly[(i + 1) % poly.length]; sum += x * v - u * y; }); return Math.abs(sum) / 2; }
export function centre(poly: Point[]): Point {
  let sum = 0; let cx = 0; let cy = 0;
  poly.forEach(([x, y], i) => { const [u, v] = poly[(i + 1) % poly.length]; const cross = x * v - u * y; sum += cross; cx += (x + u) * cross; cy += (y + v) * cross; });
  return sum ? [cx / (3 * sum), cy / (3 * sum)] : poly[0] ?? [0, 0];
}
/** A pointed arch, centred on the origin. Each side of the point is an arc struck from the opposite springing. */
export function arch(width: number, height: number, steps = 18): Point[] {
  const half = width / 2; const rise = width * Math.sqrt(3) / 2; const spring = height / 2 - rise;
  const points: Point[] = [[-half, -height / 2], [half, -height / 2]];
  for (let i = 0; i <= steps; i++) { const t = i / steps * Math.PI / 3; points.push([-half + width * Math.cos(t), spring + width * Math.sin(t)]); }
  for (let i = steps - 1; i >= 0; i--) { const t = i / steps * Math.PI / 3; points.push([half - width * Math.cos(t), spring + width * Math.sin(t)]); }
  return points;
}
export interface Shard<T> { poly: Point[]; owner: T }
/**
 * Breaks an outline into Voronoi cells, one per site, leaving a gap for the lead between them.
 * The gap is wider where two owners meet, which is what makes one rider's panes read as a group.
 */
export function shatter<T>(sites: { at: Point; owner: T }[], outline: Point[], lead = 0.03, thick = 0.09): Shard<T>[] {
  return sites.map(({ at, owner }, i) => {
    let poly = outline;
    for (let j = 0; j < sites.length && poly.length; j++) {
      if (i === j) continue;
      const [bx, by] = sites[j].at; const dx = bx - at[0]; const dy = by - at[1]; const length = Math.hypot(dx, dy);
      if (length < 1e-6) { if (j < i) poly = []; continue; }
      const gap = (sites[j].owner === owner ? lead : thick) / 2;
      poly = clip(poly, dx / length, dy / length, (at[0] * dx + at[1] * dy) / length + length / 2 - gap);
    }
    return { poly, owner };
  }).filter(shard => shard.poly.length > 2 && area(shard.poly) > 1e-4);
}
/** Nudges sites toward the middle of their cells, so no pane ends up a sliver. */
export function relax(points: Point[], outline: Point[], rounds = 2): Point[] {
  let now = points;
  for (let round = 0; round < rounds; round++) {
    now = now.map((at, i) => { const cell = shatter(now.map((p, j) => ({ at: p, owner: j })), outline, 0, 0).find(shard => shard.owner === i); return cell ? centre(cell.poly) : at; });
  }
  return now;
}

/**
 * One piece of a wheel: the space between two radii over a slice of the circle. `outer` and `inner` can bend with the angle.
 * `gap` pulls every side in by the same amount, so a pane and its opening always have matching points.
 */
export function slice(from: number, to: number, inner: (t: number) => number, outer: (t: number) => number, gap = 0, steps = 22): Point[] {
  const out: Point[] = []; const mid = (from + to) / 2;
  const put = (t: number, radius: number) => { const pull = Math.min(gap / Math.max(radius, 0.05), (to - from) / 2.2); const a = mid + (from + (to - from) * t - mid) * (1 - 2 * pull / (to - from)); out.push([Math.cos(a) * radius, Math.sin(a) * radius]); };
  for (let i = 0; i <= steps; i++) put(i / steps, outer(i / steps) - gap);
  for (let i = steps; i >= 0; i--) put(i / steps, inner(i / steps) + gap);
  return out;
}
/** The shortest way round from one angle to another. */
export const turn = (from: number, to: number) => { const full = Math.PI * 2; return ((to - from + Math.PI) % full + full) % full - Math.PI; };
