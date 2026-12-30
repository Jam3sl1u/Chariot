// Things that hang: chains of flat tags pinned at the top, simulated with matter-js and drawn by moving DOM nodes.
import Matter from 'matter-js';

export interface Hung { id: string; w: number; h: number }
export interface Chain { id: string; x: number; y: number; items: Hung[] }
const { Bodies, Body, Composite, Constraint, Engine } = Matter;

export class Rack {
  private engine = Engine.create({ gravity: { x: 0, y: 1.15 } });
  private bodies = new Map<string, { body: Matter.Body; w: number; h: number }>();
  private links: Matter.Constraint[] = []; private grip?: Matter.Constraint; private held = '';
  constructor(private seedX = 0) {}
  /** Re-hangs everything. A tag that changed chains keeps its place in the air and swings over to the new one. */
  hang(chains: Chain[], settle: boolean) {
    this.links.forEach(link => Composite.remove(this.engine.world, link)); this.links = [];
    const keep = new Set(chains.flatMap(chain => chain.items.map(item => item.id)));
    for (const [id, entry] of this.bodies) if (!keep.has(id)) { Composite.remove(this.engine.world, entry.body); this.bodies.delete(id); }
    chains.forEach((chain, n) => {
      let y = chain.y; let above: { body: Matter.Body; h: number } | undefined;
      chain.items.forEach((item, i) => {
        let entry = this.bodies.get(item.id);
        if (!entry) {
          const lean = settle ? 0 : 0.55 * (n % 2 ? 1 : -1);
          const body = Bodies.rectangle(chain.x + Math.sin(lean) * (y - chain.y + item.h / 2), y + item.h / 2, item.w * 0.5, item.h, { frictionAir: 0.022, density: 0.0012, collisionFilter: { mask: 0 }, angle: -lean });
          entry = { body, w: item.w, h: item.h }; this.bodies.set(item.id, entry); Composite.add(this.engine.world, body);
        }
        if (settle) { Body.setPosition(entry.body, { x: chain.x, y: y + item.h / 2 }); Body.setAngle(entry.body, 0); Body.setVelocity(entry.body, { x: 0, y: 0 }); Body.setAngularVelocity(entry.body, 0); }
        const top = { x: 0, y: -item.h / 2 };
        const link = above ? Constraint.create({ bodyA: above.body, pointA: { x: 0, y: above.h / 2 }, bodyB: entry.body, pointB: top, length: 0.01, stiffness: 0.75, damping: 0.08 }) : Constraint.create({ pointA: { x: chain.x, y: chain.y }, bodyB: entry.body, pointB: top, length: 0.01, stiffness: 0.75, damping: 0.08 });
        // matter-js keeps link points in world space, turned by the body's angle when it was linked.
        if (above) link.pointA = Matter.Vector.rotate({ x: 0, y: above.h / 2 }, above.body.angle); link.pointB = Matter.Vector.rotate(top, entry.body.angle);
        this.links.push(link); Composite.add(this.engine.world, link); above = { body: entry.body, h: item.h }; y += item.h; void i;
      });
    });
  }
  grab(id: string, x: number, y: number) {
    const entry = this.bodies.get(id); if (!entry) return; this.held = id;
    // Lift this tag off its chain. The ones below stay joined to it until it is put down.
    this.links = this.links.filter(link => { const loose = link.bodyB === entry.body || link.bodyA === entry.body; if (loose) Composite.remove(this.engine.world, link); return !loose; });
    this.grip = Constraint.create({ pointA: { x, y }, bodyB: entry.body, pointB: { x: 0, y: -entry.h * 0.3 }, length: 0.01, stiffness: 0.2, damping: 0.1 }); Composite.add(this.engine.world, this.grip);
  }
  drag(x: number, y: number) { if (this.grip) this.grip.pointA = { x, y }; }
  drop() { if (this.grip) Composite.remove(this.engine.world, this.grip); this.grip = undefined; this.held = ''; }
  /** A pointer passing by pushes the air, and the air pushes the tags. */
  breeze(x: number, y: number, dx: number) {
    for (const [id, { body, w }] of this.bodies) { if (id === this.held) continue; const far = Math.hypot(body.position.x - x, body.position.y - y); if (far < w * 0.6) Body.setVelocity(body, { x: body.velocity.x + Math.max(-1.6, Math.min(1.6, dx * 0.05)), y: body.velocity.y }); }
  }
  step() { Engine.update(this.engine, 1000 / 60); }
  each(paint: (id: string, x: number, y: number, angle: number) => void) { this.bodies.forEach(({ body, w, h }, id) => paint(id, body.position.x - w / 2, body.position.y - h / 2, body.angle)); }
}
