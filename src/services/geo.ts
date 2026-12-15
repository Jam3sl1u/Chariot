/** Address lookup (Nominatim) and driving distances (Google Distance Matrix), per PRD §2.9.2 and §2.9.3. */
export class GeoError extends Error {}
export interface Place { latitude: number; longitude: number; displayName: string }
export interface Point { name: string; latitude: number; longitude: number }
export interface DistancePair { locationA: string; locationB: string; distanceFeet: number; distanceMiles: number; driveSeconds: number }
type Sleep = (ms: number) => Promise<void>;
const wait: Sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

/**
 * OpenStreetMap's free geocoder. Its usage policy requires an identifying User-Agent and at most one
 * request a second, so lookups run one at a time with a one-second gap.
 */
export class Geocoder {
  private tail: Promise<unknown> = Promise.resolve();
  private last = 0;
  constructor(private userAgent: string, private request: typeof fetch = fetch, private clock: () => number = Date.now, private sleep: Sleep = wait) {}
  static fromEnv(env = process.env) { const agent = env.NOMINATIM_USER_AGENT?.trim(); return agent ? new Geocoder(agent) : undefined; }

  /** The best match for an address, or undefined when nothing matches. */
  lookup(query: string): Promise<Place | undefined> {
    const run = this.tail.then(async () => {
      const gap = this.last + 1000 - this.clock();
      if (gap > 0) await this.sleep(gap);
      this.last = this.clock();
      let response: Response;
      try { response = await this.request(`https://nominatim.openstreetmap.org/search?${new URLSearchParams({ q: query, format: 'json', limit: '1', addressdetails: '0' })}`, { headers: { 'User-Agent': this.userAgent, Accept: 'application/json' }, signal: AbortSignal.timeout(10_000) }); }
      catch { throw new GeoError('The address lookup did not answer. Try again, or enter the coordinates by hand.'); }
      if (!response.ok) throw new GeoError(`The address lookup failed (HTTP ${response.status}). Try again, or enter the coordinates by hand.`);
      const [match] = await response.json() as { lat?: string; lon?: string; display_name?: string }[];
      const latitude = Number(match?.lat); const longitude = Number(match?.lon);
      return match && Number.isFinite(latitude) && Number.isFinite(longitude) ? { latitude, longitude, displayName: match.display_name ?? '' } : undefined;
    });
    this.tail = run.catch(() => undefined);
    return run;
  }
}

const CHUNK = 25; // Google allows 25 origins by 25 destinations per request.
/** Real driving distance between every pair of pickup points. Called when the list changes, never during matching. */
export class DistanceMatrix {
  constructor(private apiKey: string, private request: typeof fetch = fetch) {}
  static fromEnv(env = process.env) { const key = env.GOOGLE_MAPS_API_KEY?.trim(); return key ? new DistanceMatrix(key) : undefined; }

  /** One entry per unordered pair. A pair with no drivable path is left out, which the planner treats as "never route this way". */
  async pairs(points: Point[]): Promise<DistancePair[]> {
    const result: DistancePair[] = [];
    const at = (point: Point) => `${point.latitude},${point.longitude}`;
    for (let o = 0; o < points.length; o += CHUNK) {
      for (let d = 0; d < points.length; d += CHUNK) {
        if (d + CHUNK <= o) continue; // every pair in this block was already covered from the other side
        const origins = points.slice(o, o + CHUNK); const destinations = points.slice(d, d + CHUNK);
        let response: Response;
        try { response = await this.request(`https://maps.googleapis.com/maps/api/distancematrix/json?${new URLSearchParams({ origins: origins.map(at).join('|'), destinations: destinations.map(at).join('|'), units: 'imperial', key: this.apiKey })}`, { signal: AbortSignal.timeout(10_000) }); }
        catch { throw new GeoError('Google did not answer the distance request. Nothing was changed; try again.'); }
        const body = await response.json().catch(() => ({})) as { status?: string; rows?: { elements?: { status?: string; distance?: { value?: number }; duration?: { value?: number } }[] }[] };
        if (!response.ok || body.status !== 'OK') throw new GeoError(`Google could not compute distances (${body.status ?? `HTTP ${response.status}`}). Nothing was changed; check the API key and try again.`);
        origins.forEach((from, i) => destinations.forEach((to, j) => {
          if (o + i >= d + j) return; // keep each unordered pair once
          const element = body.rows?.[i]?.elements?.[j];
          if (element?.status !== 'OK' || typeof element.distance?.value !== 'number') return;
          const feet = Math.round(element.distance.value * 3.28084);
          result.push({ locationA: from.name, locationB: to.name, distanceFeet: feet, distanceMiles: Math.round((feet / 5280) * 1000) / 1000, driveSeconds: element.duration?.value ?? 0 });
        }));
      }
    }
    return result;
  }
}
