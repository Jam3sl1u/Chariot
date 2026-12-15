// The route map on real streets, drawn with Leaflet (via react-leaflet) over OpenStreetMap tiles.
// Production would want a tile provider with a key (MapTiler, Stadia, Mapbox): OSM's own servers are for light use only.
import 'leaflet/dist/leaflet.css';
import L, { type LatLngTuple } from 'leaflet';
import { Fragment, useEffect, useMemo, useRef } from 'react';
import { CircleMarker, MapContainer, Marker, Polyline, TileLayer, Tooltip, useMap } from 'react-leaflet';
import type { ZonePoint } from './api';
import { colorAt } from './ui';
import type { MapCar } from './art';

const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

export function RouteMap({ zones, cars, waiting = {}, height = 380, focus }: { zones: ZonePoint[]; cars: MapCar[]; waiting?: Record<string, number>; height?: number; focus?: string }) {
  const points = useMemo(() => new Map(zones.filter(zone => zone.latitude !== null && zone.longitude !== null).map(zone => [zone.zoneName, [zone.latitude!, zone.longitude!] as LatLngTuple])), [zones]);
  const routes = cars.map((car, i) => ({ ...car, color: car.color ?? colorAt(i), path: car.route.map(name => points.get(name)).filter((point): point is LatLngTuple => !!point) }));
  const busy = new Set([...cars.flatMap(car => car.route), ...Object.keys(waiting)]);
  if (!points.size) return <div className="map empty">No pickup locations have map coordinates yet.</div>;
  return (
    <div className="map leaflet-frame" style={{ height }}>
      <MapContainer center={[...points.values()][0]} zoom={15} scrollWheelZoom={false} style={{ height: '100%', width: '100%' }} attributionControl>
        <TileLayer
          url="https://tile.openstreetmap.org/{z}/{x}/{y}.png" maxZoom={19}
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' />
        <Frame points={[...(busy.size ? [...busy].map(name => points.get(name)).filter((p): p is LatLngTuple => !!p) : [...points.values()])]} focus={routes.find(route => route.id === focus)?.path} />
        {routes.map(route => route.path.length > 1 && (
          <Fragment key={route.id}>
            <Polyline positions={route.path} pathOptions={{ color: route.color, weight: 10, opacity: focus && focus !== route.id ? 0.08 : 0.3, lineCap: 'round' }} />
            {/* className as its own prop: react-leaflet applies pathOptions with setStyle, which ignores className. */}
            <Polyline positions={route.path} className="route-dash" pathOptions={{ color: route.color, weight: 4, opacity: focus && focus !== route.id ? 0.15 : 1, lineCap: 'round' }} />
            {(!focus || focus === route.id) && <Traveler path={route.path} color={route.color} />}
          </Fragment>
        ))}
        {[...points].map(([name, at]) => {
          const count = waiting[name] ?? 0;
          if (count) return <Marker key={name} position={at} icon={L.divIcon({ className: 'pin-wait', html: `<b>${count}</b>`, iconSize: [26, 26] })}><Tooltip direction="top" offset={[0, -12]}>{name} — {count} waiting</Tooltip></Marker>;
          return <CircleMarker key={name} center={at} radius={busy.has(name) ? 6 : 4} pathOptions={{ color: '#0b1f4b', weight: 2, fillColor: '#ffffff', fillOpacity: busy.has(name) ? 1 : 0.6, opacity: busy.has(name) ? 1 : 0.4 }}><Tooltip direction="top">{name}</Tooltip></CircleMarker>;
        })}
      </MapContainer>
    </div>
  );
}

/** Keeps the interesting part in view, and flies to a car's route when you hover its card. */
function Frame({ points, focus }: { points: LatLngTuple[]; focus?: LatLngTuple[] }) {
  const map = useMap();
  const key = JSON.stringify(focus ?? points);
  useEffect(() => {
    const target = focus && focus.length > 1 ? focus : points;
    if (!target.length) return;
    const bounds = L.latLngBounds(target);
    if (still()) map.fitBounds(bounds, { padding: [36, 36], maxZoom: 17 });
    else map.flyToBounds(bounds, { padding: [36, 36], maxZoom: 17, duration: 0.8 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, map]);
  return null;
}

/** A little car that drives each route on a loop: it moves the marker directly, so React never re-renders. */
function Traveler({ path, color }: { path: LatLngTuple[]; color: string }) {
  const ref = useRef<L.Marker>(null);
  useEffect(() => {
    if (still() || path.length < 2) return;
    const legs = path.slice(1).map((point, i) => L.latLng(path[i]).distanceTo(point));
    const total = legs.reduce((a, b) => a + b, 0) || 1;
    const cycle = 2200 + total * 6; let frame = 0; const start = performance.now();
    const tick = (now: number) => {
      const t = Math.min(1, ((now - start) % (cycle + 900)) / cycle);
      let along = t * total; let i = 0;
      while (i < legs.length - 1 && along > legs[i]) { along -= legs[i]; i++; }
      const f = legs[i] ? along / legs[i] : 0;
      ref.current?.setLatLng([path[i][0] + (path[i + 1][0] - path[i][0]) * f, path[i][1] + (path[i + 1][1] - path[i][1]) * f]);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [path]);
  return <Marker ref={ref} position={path[0]} interactive={false} icon={L.divIcon({ className: 'car-dot', html: `<i style="background:${color}"></i>`, iconSize: [22, 22] })} />;
}
