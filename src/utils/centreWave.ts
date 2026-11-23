import type mapboxgl from 'mapbox-gl';

const TOTAL_MS = 2000;
const STAGGER_MS = 1100;
const DRAW_MS = TOTAL_MS - STAGGER_MS; // 900ms

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

function easeOutCubic(p: number): number {
  return 1 - Math.pow(1 - p, 3);
}

function distSq(
  lng: number,
  lat: number,
  cLng: number,
  cLat: number,
  cosLat: number
): number {
  const dx = (lng - cLng) * cosLat;
  const dy = lat - cLat;
  return dx * dx + dy * dy;
}

interface PreparedArm {
  coords: number[][];
  cumLen: number[];
  totalLen: number;
}

function buildArm(coords: number[][], cosLat: number): PreparedArm {
  const cumLen = new Array<number>(coords.length);
  cumLen[0] = 0;
  let total = 0;
  for (let i = 1; i < coords.length; i++) {
    const dx = (coords[i][0] - coords[i - 1][0]) * cosLat;
    const dy = coords[i][1] - coords[i - 1][1];
    total += Math.hypot(dx, dy);
    cumLen[i] = total;
  }
  return { coords, cumLen, totalLen: total };
}

function sliceArm(arm: PreparedArm, progress: number): number[][] {
  if (progress >= 1 || arm.totalLen === 0) return arm.coords;
  const target = arm.totalLen * progress;
  const { coords, cumLen } = arm;
  const out: number[][] = [coords[0]];

  for (let i = 1; i < coords.length; i++) {
    if (cumLen[i] <= target) {
      out.push(coords[i]);
    } else {
      const segLen = cumLen[i] - cumLen[i - 1];
      if (segLen > 0) {
        const t = (target - cumLen[i - 1]) / segLen;
        out.push([
          coords[i - 1][0] + (coords[i][0] - coords[i - 1][0]) * t,
          coords[i - 1][1] + (coords[i][1] - coords[i - 1][1]) * t,
        ]);
      }
      break;
    }
  }
  return out;
}

/**
 * Animates LineString transit routes radially outward from `centre` over 2000ms,
 * then swaps back to the full static GeoJSON for zero ongoing cost.
 */
export function startRouteCentreWave(
  source: mapboxgl.GeoJSONSource,
  fullCollection: GeoJSON.FeatureCollection,
  centre: [number, number]
): () => void {
  if (prefersReducedMotion() || fullCollection.features.length === 0) {
    source.setData(fullCollection);
    return () => {};
  }

  const [cLng, cLat] = centre;
  const cosLat = Math.cos((cLat * Math.PI) / 180);

  let maxDist = 0;
  const prepared = fullCollection.features
    .filter((f): f is GeoJSON.Feature<GeoJSON.LineString> => f.geometry?.type === 'LineString')
    .map((feature) => {
      const coords = feature.geometry.coordinates;
      let closestIdx = 0;
      let minD2 = Infinity;
      for (let i = 0; i < coords.length; i++) {
        const d2 = distSq(coords[i][0], coords[i][1], cLng, cLat, cosLat);
        if (d2 < minD2) {
          minD2 = d2;
          closestIdx = i;
        }
      }
      const dist = Math.sqrt(minD2);
      if (dist > maxDist) maxDist = dist;

      const arms: PreparedArm[] = [];
      if (closestIdx < coords.length - 1) {
        arms.push(buildArm(coords.slice(closestIdx), cosLat));
      }
      if (closestIdx > 0) {
        arms.push(buildArm(coords.slice(0, closestIdx + 1).reverse(), cosLat));
      }

      return { feature, dist, arms };
    });

  const safeMax = maxDist || 1;
  let rafId = 0;
  let cancelled = false;
  const startTime = performance.now();

  const frame = (now: number) => {
    if (cancelled) return;
    const elapsed = now - startTime;

    if (elapsed >= TOTAL_MS) {
      source.setData(fullCollection);
      return;
    }

    const activeFeatures: GeoJSON.Feature[] = [];
    for (let i = 0; i < prepared.length; i++) {
      const item = prepared[i];
      const delay = (item.dist / safeMax) * STAGGER_MS;
      if (elapsed < delay) continue;

      const p = Math.min(1, (elapsed - delay) / DRAW_MS);
      const eased = easeOutCubic(p);

      if (eased >= 1) {
        activeFeatures.push(item.feature);
      } else if (item.arms.length === 1) {
        const sliced = sliceArm(item.arms[0], eased);
        if (sliced.length >= 2) {
          activeFeatures.push({
            type: 'Feature',
            properties: item.feature.properties,
            geometry: { type: 'LineString', coordinates: sliced },
          });
        }
      } else {
        const lines: number[][][] = [];
        for (let a = 0; a < item.arms.length; a++) {
          const sliced = sliceArm(item.arms[a], eased);
          if (sliced.length >= 2) lines.push(sliced);
        }
        if (lines.length > 0) {
          activeFeatures.push({
            type: 'Feature',
            properties: item.feature.properties,
            geometry: { type: 'MultiLineString', coordinates: lines },
          });
        }
      }
    }

    source.setData({ type: 'FeatureCollection', features: activeFeatures });
    rafId = requestAnimationFrame(frame);
  };

  rafId = requestAnimationFrame(frame);
  return () => {
    cancelled = true;
    cancelAnimationFrame(rafId);
  };
}

/**
 * Animates Point bus stops radially outward from `centre` over 2000ms,
 * then swaps back to the full static GeoJSON for zero ongoing cost.
 */
export function startStopCentreWave(
  source: mapboxgl.GeoJSONSource,
  fullCollection: GeoJSON.FeatureCollection,
  centre: [number, number]
): () => void {
  if (prefersReducedMotion() || fullCollection.features.length === 0) {
    source.setData(fullCollection);
    return () => {};
  }

  const [cLng, cLat] = centre;
  const cosLat = Math.cos((cLat * Math.PI) / 180);

  const sorted = fullCollection.features
    .filter((f): f is GeoJSON.Feature<GeoJSON.Point> => f.geometry?.type === 'Point')
    .map((feature) => {
      const [lng, lat] = feature.geometry.coordinates;
      return { feature, dist: Math.sqrt(distSq(lng, lat, cLng, cLat, cosLat)) };
    })
    .sort((a, b) => a.dist - b.dist);

  const maxDist = sorted[sorted.length - 1]?.dist || 1;
  const sortedFeatures = sorted.map((s) => s.feature);
  let cursor = 0;
  let rafId = 0;
  let cancelled = false;
  const startTime = performance.now();

  const frame = (now: number) => {
    if (cancelled) return;
    const elapsed = now - startTime;

    if (elapsed >= TOTAL_MS) {
      source.setData(fullCollection);
      return;
    }

    const waveRadius = maxDist * easeOutCubic(elapsed / TOTAL_MS);
    while (cursor < sorted.length && sorted[cursor].dist <= waveRadius) {
      cursor++;
    }

    source.setData({
      type: 'FeatureCollection',
      features: sortedFeatures.slice(0, cursor),
    });
    rafId = requestAnimationFrame(frame);
  };

  rafId = requestAnimationFrame(frame);
  return () => {
    cancelled = true;
    cancelAnimationFrame(rafId);
  };
}
