// car.js — arcade car physics: throttle, braking, steering, drift, grass.
// Own code, written for this entry.

import { nearestOnTrack } from './track.js';

export const CAR_LENGTH = 46;
export const CAR_WIDTH = 24;

export function createCar(opts) {
  return {
    name: opts.name,
    color: opts.color,
    accent: opts.accent,
    shape: opts.shape || 'sport', // sport | wedge | round
    x: opts.x,
    y: opts.y,
    angle: opts.angle,
    vx: 0,
    vy: 0,
    speed: 0, // forward speed, px/s (signed)
    dist: 0, // distance travelled along the track from the start line
    lap: 1,
    finished: false,
    finishTime: null,
    lapTimes: [],
    lapStartTime: 0,
    bestLap: null,
    lastSample: 0,
    offTrack: false,
    drifting: false,
    scraping: 0, // frames of scrape flash left
    dust: 0, // frames of dust left
    progress: 0, // total distance along the track, for standings
    isPlayer: !!opts.isPlayer,
  };
}

function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }

// input: { throttle: 0..1, brake: 0..1, steer: -1..1, drift: bool }
// Returns nothing; mutates the car. `events` collects visual cues.
export function updateCar(car, input, dt, track, events) {
  const near = nearestOnTrack(track, car.x, car.y);
  const offTrack = near.dist > track.halfWidth - 8;
  car.offTrack = offTrack;

  const fx = Math.cos(car.angle);
  const fy = Math.sin(car.angle);
  // Split velocity into forward and lateral parts.
  let fwd = car.vx * fx + car.vy * fy;
  let latX = car.vx - fwd * fx;
  let latY = car.vy - fwd * fy;

  const topSpeed = offTrack ? 250 : 640;
  const accel = offTrack ? 170 : 430;
  if (input.throttle > 0 && fwd < topSpeed) {
    fwd += accel * input.throttle * dt * (1 - Math.max(0, fwd) / (topSpeed * 1.25));
  }
  if (input.brake > 0) {
    fwd -= (fwd > 20 ? 780 : 320) * input.brake * dt;
  }
  if (input.throttle <= 0 && input.brake <= 0) {
    // Coast drag + rolling resistance.
    fwd -= fwd * 0.55 * dt;
  }
  // Grass drag.
  if (offTrack) fwd -= fwd * 1.15 * dt;
  fwd = clamp(fwd, -170, 760);

  // Steering: sharper at low speed, dulled at very high speed.
  const spd = Math.abs(fwd);
  const steerAuthority = clamp(spd / 130, 0, 1) * (1 - clamp(spd / 1500, 0, 0.32));
  const turnRate = 2.9 * steerAuthority * (fwd < 0 ? -1 : 1);
  car.angle += input.steer * turnRate * dt;

  // Drift: hard steering at speed, or handbrake, breaks rear grip.
  const hardSteer = Math.abs(input.steer) > 0.82 && spd > 380;
  car.drifting = (hardSteer || input.drift) && spd > 240 && !offTrack;
  const grip = car.drifting ? 2.4 : 9.5;
  const keep = Math.max(0, 1 - grip * dt);
  latX *= keep;
  latY *= keep;
  if (car.drifting && events) events.drift = true;
  if (offTrack && spd > 120 && events) events.dust = true;

  // Recompose velocity from the new heading.
  const nfx = Math.cos(car.angle);
  const nfy = Math.sin(car.angle);
  car.vx = fwd * nfx + latX;
  car.vy = fwd * nfy + latY;
  car.x += car.vx * dt;
  car.y += car.vy * dt;
  car.speed = fwd;

  // Track progress: nearest-sample delta, clamped so a cut corner or a
  // teleport across the loop cannot jump the lap counter.
  const now = nearestOnTrack(track, car.x, car.y);
  let di = now.index - car.lastSample;
  const half = track.count / 2;
  if (di > half) di -= track.count;
  if (di < -half) di += track.count;
  const maxStep = (Math.abs(fwd) * dt + 26) / (track.length / track.count);
  di = clamp(di, -maxStep, maxStep);
  car.dist += di * (track.length / track.count);
  car.lastSample = (car.lastSample + di + track.count * 4) % track.count;
  if (car.dist < 0) car.dist = 0;
  // dist already accumulates across laps, so it IS total progress.
  car.progress = car.dist;
}
