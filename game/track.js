// track.js — the Copper Ridge circuit: centreline, sampling, lookups.
// Own code, written for this entry. No external data.

export const WORLD_W = 2400;
export const WORLD_H = 1600;
export const TRACK_HALF_WIDTH = 88;

// Control points of the loop, clockwise. A long top straight, a fast
// right-hand sweeper, a tight hairpin at the bottom, then an S through
// the infield and a kinked left side back to the start.
export const CONTROL_POINTS = [
  [420, 320], [880, 230], [1380, 250], [1780, 360],
  [2050, 620], [1980, 980], [1760, 1240], [1320, 1360],
  [1020, 1260], [900, 1020], [640, 960], [380, 820], [270, 560],
];

function catmullRom(p0, p1, p2, p3, t) {
  const t2 = t * t;
  const t3 = t2 * t;
  return [
    0.5 * (2 * p1[0] + (-p0[0] + p2[0]) * t + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3),
    0.5 * (2 * p1[1] + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3),
  ];
}

// Sample the closed Catmull-Rom spline into a dense polyline.
function sampleCentreline(stepsPerSegment = 26) {
  const pts = [];
  const n = CONTROL_POINTS.length;
  for (let i = 0; i < n; i++) {
    const p0 = CONTROL_POINTS[(i - 1 + n) % n];
    const p1 = CONTROL_POINTS[i];
    const p2 = CONTROL_POINTS[(i + 1) % n];
    const p3 = CONTROL_POINTS[(i + 2) % n];
    for (let s = 0; s < stepsPerSegment; s++) {
      pts.push(catmullRom(p0, p1, p2, p3, s / stepsPerSegment));
    }
  }
  return pts;
}

export function buildTrack() {
  const points = sampleCentreline();
  const count = points.length;
  const cum = new Float64Array(count + 1);
  for (let i = 0; i < count; i++) {
    const a = points[i];
    const b = points[(i + 1) % count];
    cum[i + 1] = cum[i] + Math.hypot(b[0] - a[0], b[1] - a[1]);
  }
  const length = cum[count];
  // Heading (tangent) at every sample, from neighbours.
  const heading = new Float64Array(count);
  for (let i = 0; i < count; i++) {
    const a = points[(i - 1 + count) % count];
    const b = points[(i + 1) % count];
    heading[i] = Math.atan2(b[1] - a[1], b[0] - a[0]);
  }
  // Signed curvature estimate: heading change per metre, smoothed.
  const curvature = new Float64Array(count);
  for (let i = 0; i < count; i++) {
    let d = heading[(i + 2) % count] - heading[(i - 2 + count) % count];
    while (d > Math.PI) d -= 2 * Math.PI;
    while (d < -Math.PI) d += 2 * Math.PI;
    curvature[i] = d / Math.max(1, cum[Math.min(i + 2, count)] - cum[Math.max(i - 2, 0)]);
  }
  return { points, count, cum, length, heading, curvature, halfWidth: TRACK_HALF_WIDTH };
}

// Nearest centreline sample to (x, y). Returns { index, dist, along }.
export function nearestOnTrack(track, x, y) {
  let best = 0;
  let bestD = Infinity;
  for (let i = 0; i < track.count; i++) {
    const p = track.points[i];
    const dx = p[0] - x;
    const dy = p[1] - y;
    const d = dx * dx + dy * dy;
    if (d < bestD) { bestD = d; best = i; }
  }
  return { index: best, dist: Math.sqrt(bestD), along: track.cum[best] };
}

// Centreline point + heading at a distance along the loop (wraps).
export function pointAtDistance(track, d) {
  const len = track.length;
  let dd = ((d % len) + len) % len;
  // Binary search the cumulative table.
  let lo = 0;
  let hi = track.count;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (track.cum[mid] <= dd) lo = mid + 1; else hi = mid;
  }
  const i = Math.max(0, lo - 1);
  const j = (i + 1) % track.count;
  const segLen = track.cum[i + 1] - track.cum[i] || 1;
  const t = (dd - track.cum[i]) / segLen;
  const a = track.points[i];
  const b = track.points[j];
  return {
    x: a[0] + (b[0] - a[0]) * t,
    y: a[1] + (b[1] - a[1]) * t,
    heading: track.heading[i],
    curvature: track.curvature[i],
    index: i,
  };
}

// Sharpest |curvature| in the next `ahead` metres from distance d.
export function maxCurvatureAhead(track, d, ahead) {
  let worst = 0;
  const steps = Math.max(4, Math.floor(ahead / 40));
  for (let s = 0; s <= steps; s++) {
    const p = pointAtDistance(track, d + (ahead * s) / steps);
    worst = Math.max(worst, Math.abs(p.curvature));
  }
  return worst;
}

// Signed lateral offset of (x, y) from the centreline (positive = left of travel).
export function lateralOffset(track, near, x, y) {
  const p = track.points[near.index];
  const h = track.heading[near.index];
  const nx = -Math.sin(h);
  const ny = Math.cos(h);
  return (x - p[0]) * nx + (y - p[1]) * ny;
}
