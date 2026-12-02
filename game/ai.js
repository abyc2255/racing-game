// ai.js — AI drivers: follow the racing line, brake for corners, keep the
// field close with gentle rubber-banding. Own code, written for this entry.

import { pointAtDistance, maxCurvatureAhead, lateralOffset, nearestOnTrack } from './track.js';

function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }

function angleDiff(a, b) {
  let d = a - b;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d < -Math.PI) d += 2 * Math.PI;
  return d;
}

export function createDriver(car, track, opts) {
  return {
    car,
    topSpeed: opts.topSpeed, // px/s
    accel: opts.accel ?? 1, // multiplier on corner exit
    lane: opts.lane, // preferred lateral offset, px
    wobble: opts.wobble ?? 0, // slow lateral wander amplitude
    phase: opts.phase ?? 0,
    skill: opts.skill ?? 0.8, // 0..1, how late it brakes
    time: 0,
  };
}

// Steer + throttle for one frame. `rivals` is the full car list, used only
// for rubber-banding against the player so the pack stays close.
export function driveAI(driver, dt, track, rivals, rng) {
  const car = driver.car;
  driver.time += dt;
  const near = nearestOnTrack(track, car.x, car.y);
  const along = near.along;
  const lookAhead = 90 + Math.abs(car.speed) * 0.42;
  const target = pointAtDistance(track, along + lookAhead);
  // Slowly wandering racing line: preferred lane + a sine wobble.
  const wander = Math.sin(driver.time * 0.55 + driver.phase) * driver.wobble;
  const lane = clamp(driver.lane + wander, -track.halfWidth + 34, track.halfWidth - 34);
  const nx = -Math.sin(target.heading);
  const ny = Math.cos(target.heading);
  const tx = target.x + nx * lane;
  const ty = target.y + ny * lane;
  const wantAngle = Math.atan2(ty - car.y, tx - car.x);
  const diff = angleDiff(wantAngle, car.angle);
  const steer = clamp(diff * 2.4, -1, 1);

  // Corner speed: the sharper the road ahead, the slower the target.
  const corner = maxCurvatureAhead(track, along, lookAhead + 120);
  // curvature ~0.001 on straights, ~0.006 in the hairpin.
  const cornerSpeed = 640 - clamp((corner - 0.0012) * 90000, 0, 380) * (1.15 - driver.skill * 0.35);
  let targetSpeed = Math.min(driver.topSpeed, cornerSpeed);
  // Gentle rubber-band: if far behind the player, go a touch quicker.
  const player = rivals.find((c) => c.isPlayer);
  if (player && !car.isPlayer) {
    const gap = player.progress - car.progress;
    if (gap > 500) targetSpeed *= 1.06;
    else if (gap < -700) targetSpeed *= 0.96;
  }
  const throttle = car.speed < targetSpeed ? 1 : 0;
  const brake = car.speed > targetSpeed + 40 ? 1 : 0;
  void rng;
  return { throttle, brake, steer, drift: false };
}

// Player autopilot (used for the deterministic photo shots): same line
// following, but quicker and with a wider, braver lane.
export function driveAutopilot(car, dt, track, time) {
  const near = nearestOnTrack(track, car.x, car.y);
  const along = near.along;
  const lookAhead = 100 + Math.abs(car.speed) * 0.45;
  const target = pointAtDistance(track, along + lookAhead);
  const lane = Math.sin(time * 0.4) * 26;
  const nx = -Math.sin(target.heading);
  const ny = Math.cos(target.heading);
  const tx = target.x + nx * lane;
  const ty = target.y + ny * lane;
  const wantAngle = Math.atan2(ty - car.y, tx - car.x);
  let diff = wantAngle - car.angle;
  while (diff > Math.PI) diff -= 2 * Math.PI;
  while (diff < -Math.PI) diff += 2 * Math.PI;
  const steer = clamp(diff * 2.6, -1, 1);
  const corner = maxCurvatureAhead(track, along, lookAhead + 120);
  const cornerSpeed = 660 - clamp((corner - 0.0012) * 90000, 0, 300);
  const targetSpeed = Math.min(640, cornerSpeed);
  return {
    throttle: car.speed < targetSpeed ? 1 : 0,
    brake: car.speed > targetSpeed + 40 ? 1 : 0,
    steer,
    drift: Math.abs(steer) > 0.9 && Math.abs(car.speed) > 420,
  };
}

export { lateralOffset };
