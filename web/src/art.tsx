import { useMemo } from 'react';
import type { ZonePoint } from './api';
import { colorAt } from './ui';

export function Logo({ size = 34 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <rect x="1" y="1" width="30" height="30" rx="9" fill="var(--coral)" stroke="var(--line)" strokeWidth="2" />
      <path d="M6 18.5h20l-2.6-7.2a2 2 0 0 0-1.9-1.3h-8.1a2 2 0 0 0-1.7.9z" fill="#fff7ea" stroke="#1c1833" strokeWidth="1.8" strokeLinejoin="round" />
      <circle cx="11" cy="21.5" r="3.4" fill="#1c1833" /><circle cx="22" cy="21.5" r="3.4" fill="#1c1833" />
      <circle cx="11" cy="21.5" r="1.2" fill="#ffc53d" /><circle cx="22" cy="21.5" r="1.2" fill="#ffc53d" />
    </svg>
  );
}

/** The sign-in illustration: a Sunday sunrise, a winding road of pickup stops, and a full car. */
export function Scene() {
  return (
    <svg className="scene" viewBox="0 0 800 520" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
      <circle cx="610" cy="250" r="150" fill="#ffc53d" stroke="#1c1833" strokeWidth="4" />
      {[0, 1, 2, 3, 4, 5, 6].map(i => <line key={i} x1="610" y1="250" x2={610 + Math.cos(Math.PI + (i * Math.PI) / 6) * 235} y2={250 + Math.sin(Math.PI + (i * Math.PI) / 6) * 235} stroke="#1c1833" strokeWidth="4" strokeLinecap="round" strokeDasharray="2 16" />)}
      <path d="M-20 360 Q 160 250 330 330 T 820 300 V540 H-20Z" fill="#1fbf9c" stroke="#1c1833" strokeWidth="4" />
      <path d="M-20 430 Q 220 340 420 410 T 820 380 V540 H-20Z" fill="#fff7ea" stroke="#1c1833" strokeWidth="4" />
      <path id="road" d="M-30 500 C 140 470 190 410 330 420 S 520 480 640 430 S 760 400 840 410" fill="none" stroke="#1c1833" strokeWidth="30" strokeLinecap="round" />
      <path d="M-30 500 C 140 470 190 410 330 420 S 520 480 640 430 S 760 400 840 410" fill="none" stroke="#ffc53d" strokeWidth="4" strokeDasharray="16 16"><animate attributeName="stroke-dashoffset" from="0" to="-64" dur="1.6s" repeatCount="indefinite" /></path>
      {[[150, 462, '#b49bff'], [330, 420, '#ff8fb1'], [520, 455, '#4f7cff']].map(([x, y, fill], i) => (
        <g key={i} transform={`translate(${x} ${Number(y) - 52})`}>
          <path d="M0 40 C -22 14 -18 -12 0 -12 C 18 -12 22 14 0 40Z" fill={String(fill)} stroke="#1c1833" strokeWidth="4" strokeLinejoin="round" />
          <circle cx="0" cy="6" r="6" fill="#fff7ea" stroke="#1c1833" strokeWidth="3" />
        </g>
      ))}
      <g>
        <animateMotion dur="9s" repeatCount="indefinite" rotate="auto" path="M-30 500 C 140 470 190 410 330 420 S 520 480 640 430 S 760 400 840 410" />
        <g transform="translate(-46 -48)">
          <path d="M6 36 L18 12 Q22 4 32 4 H62 Q70 4 76 12 L88 30 Q96 32 96 40 V46 H2 V42 Q2 38 6 36Z" fill="#ff5b3a" stroke="#1c1833" strokeWidth="4" strokeLinejoin="round" />
          <path d="M24 30 L31 14 H46 V30Z M52 30 V14 H62 L73 30Z" fill="#fff7ea" stroke="#1c1833" strokeWidth="3" strokeLinejoin="round" />
          <circle cx="26" cy="47" r="10" fill="#1c1833" /><circle cx="74" cy="47" r="10" fill="#1c1833" /><circle cx="26" cy="47" r="3.5" fill="#ffc53d" /><circle cx="74" cy="47" r="3.5" fill="#ffc53d" />
        </g>
      </g>
    </svg>
  );
}

export interface MapCar { id: string; name: string; route: string[]; color?: string }
/**
 * Pickup locations drawn from their real coordinates, with each car's stops joined in order.
 * Locations without coordinates sit in a row along the bottom so nothing is ever missing.
 */
export function RouteMap({ zones, cars, waiting = {}, height = 380, focus }: { zones: ZonePoint[]; cars: MapCar[]; waiting?: Record<string, number>; height?: number; focus?: string }) {
  const W = 640; const H = height; const pad = 46;
  const points = useMemo(() => {
    const placed = zones.filter(zone => zone.latitude !== null && zone.longitude !== null);
    const loose = zones.filter(zone => zone.latitude === null || zone.longitude === null);
    const lats = placed.map(zone => zone.latitude!); const lngs = placed.map(zone => zone.longitude!);
    const minLat = Math.min(...lats); const maxLat = Math.max(...lats); const minLng = Math.min(...lngs); const maxLng = Math.max(...lngs);
    const squash = Math.cos(((minLat + maxLat) / 2) * Math.PI / 180) || 1;
    const spanX = (maxLng - minLng) * squash || 1; const spanY = maxLat - minLat || 1;
    const floor = loose.length ? 56 : 0;
    const scale = Math.min((W - pad * 2) / spanX, (H - pad * 2 - floor) / spanY);
    const offsetX = (W - spanX * scale) / 2; const offsetY = (H - floor - spanY * scale) / 2;
    const map = new Map<string, { x: number; y: number }>();
    for (const zone of placed) map.set(zone.zoneName, { x: offsetX + (zone.longitude! - minLng) * squash * scale, y: offsetY + (maxLat - zone.latitude!) * scale });
    loose.forEach((zone, i) => map.set(zone.zoneName, { x: pad + ((W - pad * 2) * (i + 0.5)) / loose.length, y: H - 30 }));
    return map;
  }, [zones, H]);
  const busy = new Set([...cars.flatMap(car => car.route), ...Object.keys(waiting)]);
  const line = (route: string[]) => {
    const stops = route.map(name => points.get(name)).filter((point): point is { x: number; y: number } => !!point);
    if (stops.length < 2) return '';
    // Soft corners: bend each leg through its midpoint.
    return stops.map((point, i) => i === 0 ? `M${point.x} ${point.y}` : `Q${(stops[i - 1].x + point.x) / 2 + (point.y - stops[i - 1].y) * 0.12} ${(stops[i - 1].y + point.y) / 2 - (point.x - stops[i - 1].x) * 0.12} ${point.x} ${point.y}`).join(' ');
  };
  return (
    <svg className="map" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Map of pickup locations${cars.length ? ` with ${cars.length} car route${cars.length === 1 ? '' : 's'}` : ''}`}>
      <defs><pattern id="grid" width="32" height="32" patternUnits="userSpaceOnUse"><path d="M32 0H0V32" fill="none" stroke="var(--line)" strokeOpacity="0.07" strokeWidth="1.5" /></pattern></defs>
      <rect width={W} height={H} fill="url(#grid)" />
      {cars.map((car, i) => { const d = line(car.route); const color = car.color ?? colorAt(i); const dim = focus && focus !== car.id; return d ? <g key={car.id} opacity={dim ? 0.25 : 1}><path className="route solid" d={d} stroke={color} /><path className="route" d={d} stroke={color} /></g> : null; })}
      {[...points].map(([name, point]) => {
        const count = waiting[name] ?? 0; const active = busy.has(name);
        return (
          <g key={name} opacity={active || !busy.size ? 1 : 0.45}>
            <title>{name}{count ? ` — ${count} waiting` : ''}</title>
            <circle cx={point.x} cy={point.y} r={count ? 11 : 6} fill={count ? 'var(--sun)' : 'var(--paper)'} stroke="var(--line)" strokeWidth="2.5" />
            {count > 0 && <text x={point.x} y={point.y + 3.5} textAnchor="middle" style={{ fill: '#1c1833' }}>{count}</text>}
            {(active || points.size <= 12) && <text x={point.x} y={point.y - (count ? 16 : 11)} textAnchor="middle" paintOrder="stroke" stroke="var(--paper)" strokeWidth="3.5" strokeLinejoin="round">{name}</text>}
          </g>
        );
      })}
      {cars.map((car, i) => { const start = points.get(car.route[0]); const color = car.color ?? colorAt(i); return start && (!focus || focus === car.id) ? <g key={car.id} transform={`translate(${start.x - 11} ${start.y - 9})`}><title>{car.name} starts here</title><rect width="22" height="14" rx="5" y="2" fill={color} stroke="var(--line)" strokeWidth="2.5" /><circle cx="6" cy="17" r="3" fill="var(--line)" /><circle cx="16" cy="17" r="3" fill="var(--line)" /></g> : null; })}
    </svg>
  );
}
