// game.js — Copper Ridge GP: loop, rendering, HUD, countdown, results, shots.
// Own code, written for this entry.

import { buildTrack, pointAtDistance, nearestOnTrack, WORLD_W, WORLD_H } from './track.js';
import { createCar, updateCar, CAR_LENGTH, CAR_WIDTH } from './car.js';
import { createDriver, driveAI, driveAutopilot } from './ai.js';
import { EngineSound } from './audio.js';

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const W = canvas.width;
const H = canvas.height;
const TOTAL_LAPS = 3;

// Seeded RNG so the photo shots are deterministic.
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
function fmtTime(s) {
  if (s == null || !isFinite(s)) return '--:--.--';
  const m = Math.floor(s / 60);
  const sec = s - m * 60;
  return m + ':' + sec.toFixed(2).padStart(5, '0');
}

const track = buildTrack();
const sound = new EngineSound();

// ------------------------------------------------------------------ state
const state = {
  phase: 'title', // title | countdown | racing | finished
  time: 0, // wall time in the current phase
  raceTime: 0,
  countdown: 0,
  lastBeep: -1,
  paused: false,
  muted: false,
  cars: [],
  drivers: [],
  player: null,
  camera: { x: 1200, y: 800, zoom: 0.5 },
  camTarget: { x: 1200, y: 800, zoom: 0.5 },
  marks: [], // tire marks: {x1,y1,x2,y2,life}
  particles: [], // {x,y,vx,vy,life,maxLife,kind}
  toast: '',
  toastTime: 0,
  shot: null, // 'start' | 'race' | 'finish' | null
  shotDone: false,
  results: null,
};

const RIVALS = [
  { name: 'Mara', color: '#2f7fe0', accent: '#bfe0ff', shape: 'wedge', topSpeed: 592, lane: -34, wobble: 14, phase: 1.3, skill: 0.82 },
  { name: 'Juno', color: '#37b24d', accent: '#d3f9d8', shape: 'round', topSpeed: 578, lane: 30, wobble: 18, phase: 4.1, skill: 0.74 },
  { name: 'Vex', color: '#9775fa', accent: '#e5dbff', shape: 'sport', topSpeed: 604, lane: 4, wobble: 10, phase: 2.6, skill: 0.9 },
];

function gridSpot(index) {
  // Start line is sample 0 on the top straight; grid sits just behind it.
  const back = 52 + Math.floor(index / 2) * 62;
  const side = index % 2 === 0 ? -38 : 38;
  const p = pointAtDistance(track, track.length - back);
  const nx = -Math.sin(p.heading);
  const ny = Math.cos(p.heading);
  return { x: p.x + nx * side, y: p.y + ny * side, angle: p.heading };
}

function resetRace() {
  state.cars = [];
  state.drivers = [];
  state.marks = [];
  state.particles = [];
  state.raceTime = 0;
  state.results = null;
  state.toast = '';
  const grid = [gridSpot(0), gridSpot(1), gridSpot(2), gridSpot(3)];
  const playerSpot = grid[0];
  const player = createCar({
    name: 'You', color: '#f76707', accent: '#ffe8cc', shape: 'sport',
    x: playerSpot.x, y: playerSpot.y, angle: playerSpot.angle, isPlayer: true,
  });
  player.lastSample = 0;
  state.player = player;
  state.cars.push(player);
  RIVALS.forEach((r, i) => {
    const spot = grid[i + 1];
    const car = createCar({
      name: r.name, color: r.color, accent: r.accent, shape: r.shape,
      x: spot.x, y: spot.y, angle: spot.angle,
    });
    car.lastSample = 0;
    state.cars.push(car);
    state.drivers.push(createDriver(car, track, r));
  });
  // Camera starts on the grid.
  state.camera.x = player.x;
  state.camera.y = player.y;
  state.camera.zoom = 0.55;
  state.camTarget = { x: player.x, y: player.y, zoom: 0.55 };
}

function startCountdown() {
  resetRace();
  state.phase = 'countdown';
  state.time = 0;
  state.countdown = 3.6;
  state.lastBeep = -1;
}

// ------------------------------------------------------------------ input
const keys = {};
const input = { throttle: 0, brake: 0, steer: 0, drift: false };

function readKeys() {
  const up = keys['arrowup'] || keys['w'];
  const down = keys['arrowdown'] || keys['s'];
  const left = keys['arrowleft'] || keys['a'];
  const right = keys['arrowright'] || keys['d'];
  input.throttle = up ? 1 : 0;
  input.brake = down ? 1 : 0;
  input.steer = (left ? -1 : 0) + (right ? 1 : 0);
  input.drift = !!keys[' '];
}

window.addEventListener('keydown', (e) => {
  const k = e.key.toLowerCase();
  if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(k)) e.preventDefault();
  if (k === 'm') { state.muted = sound.toggleMute(); return; }
  if (k === 'p' && state.phase === 'racing') { state.paused = !state.paused; return; }
  if (k === 'r' && (state.phase === 'racing' || state.phase === 'finished' || state.phase === 'countdown')) { startCountdown(); return; }
  if ((k === 'enter' || k === ' ') && state.phase === 'title') { sound.ensure(); startCountdown(); return; }
  keys[k] = true;
  sound.ensure();
});
window.addEventListener('keyup', (e) => { keys[e.key.toLowerCase()] = false; });
canvas.addEventListener('mousedown', () => {
  sound.ensure();
  if (state.phase === 'title') startCountdown();
  else if (state.phase === 'finished') startCountdown();
});

// ------------------------------------------------------------------ static track layer
const staticLayer = document.createElement('canvas');
staticLayer.width = WORLD_W;
staticLayer.height = WORLD_H;
function paintStaticLayer() {
  const c = staticLayer.getContext('2d');
  const rng = mulberry32(7);
  // Grass.
  c.fillStyle = '#4c7a3d';
  c.fillRect(0, 0, WORLD_W, WORLD_H);
  for (let i = 0; i < 1400; i++) {
    const g = 110 + Math.floor(rng() * 40);
    c.fillStyle = `rgba(${40 + rng() * 30 | 0},${g},${50 + rng() * 20 | 0},0.5)`;
    c.fillRect(rng() * WORLD_W, rng() * WORLD_H, 3 + rng() * 5, 3 + rng() * 5);
  }
  // Gravel runoff, then asphalt.
  const path = new Path2D();
  track.points.forEach((p, i) => { if (i === 0) path.moveTo(p[0], p[1]); else path.lineTo(p[0], p[1]); });
  path.closePath();
  c.lineJoin = 'round';
  c.lineCap = 'round';
  c.strokeStyle = '#8a7a4d';
  c.lineWidth = (track.halfWidth + 16) * 2;
  c.stroke(path);
  c.strokeStyle = '#3a3f4a';
  c.lineWidth = track.halfWidth * 2;
  c.stroke(path);
  // Asphalt texture speckles along the road.
  for (let i = 0; i < 500; i++) {
    const p = track.points[Math.floor(rng() * track.count)];
    const off = (rng() - 0.5) * (track.halfWidth * 2 - 20);
    const nx = -Math.sin(track.heading[track.points.indexOf(p)]);
    const ny = Math.cos(track.heading[track.points.indexOf(p)]);
    c.fillStyle = 'rgba(255,255,255,0.05)';
    c.fillRect(p[0] + nx * off, p[1] + ny * off, 4, 4);
  }
  // Edge lines.
  c.strokeStyle = 'rgba(255,255,255,0.85)';
  c.lineWidth = 3;
  for (const side of [-1, 1]) {
    c.beginPath();
    track.points.forEach((p, i) => {
      const h = track.heading[i];
      const x = p[0] + -Math.sin(h) * side * (track.halfWidth - 5);
      const y = p[1] + Math.cos(h) * side * (track.halfWidth - 5);
      if (i === 0) c.moveTo(x, y); else c.lineTo(x, y);
    });
    c.closePath();
    c.stroke();
  }
  // Red/white curbs on the outside of sharp corners.
  for (let i = 0; i < track.count; i++) {
    if (Math.abs(track.curvature[i]) < 0.0026) continue;
    const p = track.points[i];
    const h = track.heading[i];
    const side = track.curvature[i] > 0 ? 1 : -1; // outside of the bend
    const ex = p[0] + -Math.sin(h) * side * (track.halfWidth + 8);
    const ey = p[1] + Math.cos(h) * side * (track.halfWidth + 8);
    c.fillStyle = (Math.floor(i / 3) % 2 === 0) ? '#e03131' : '#f8f9fa';
    c.save();
    c.translate(ex, ey);
    c.rotate(h);
    c.fillRect(-7, -7, 14, 14);
    c.restore();
  }
  // Centre dashes.
  c.strokeStyle = 'rgba(255,214,100,0.55)';
  c.lineWidth = 4;
  c.setLineDash([26, 36]);
  c.stroke(path);
  c.setLineDash([]);
  // Start/finish chequered line at sample 0.
  const s0 = track.points[0];
  const h0 = track.heading[0];
  c.save();
  c.translate(s0[0], s0[1]);
  c.rotate(h0);
  const cell = 11;
  for (let r = 0; r < 2; r++) {
    for (let col = 0; col < 16; col++) {
      c.fillStyle = (r + col) % 2 === 0 ? '#111' : '#fff';
      c.fillRect(-cell, -track.halfWidth + col * cell, cell * 2, cell);
    }
  }
  c.restore();
  // Trees outside the track.
  let placed = 0;
  let guard = 0;
  while (placed < 90 && guard++ < 3000) {
    const x = 60 + rng() * (WORLD_W - 120);
    const y = 60 + rng() * (WORLD_H - 120);
    if (nearestOnTrack(track, x, y).dist < track.halfWidth + 70) continue;
    const r = 14 + rng() * 16;
    c.fillStyle = 'rgba(0,0,0,0.25)';
    c.beginPath(); c.ellipse(x + 5, y + 7, r, r * 0.8, 0, 0, Math.PI * 2); c.fill();
    c.fillStyle = '#2b5d23';
    c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.fill();
    c.fillStyle = '#3d7a32';
    c.beginPath(); c.arc(x - r * 0.25, y - r * 0.25, r * 0.62, 0, Math.PI * 2); c.fill();
    placed++;
  }
}
paintStaticLayer();

// ------------------------------------------------------------------ update
function lapCrossed(car, prevLap) {
  if (car.lap > prevLap) {
    const lapTime = state.raceTime - car.lapStartTime;
    car.lapStartTime = state.raceTime;
    car.lapTimes.push(lapTime);
    if (!car.bestLap || lapTime < car.bestLap) car.bestLap = lapTime;
    if (car.isPlayer) {
      if (car.lap === TOTAL_LAPS) {
        state.toast = 'FINAL LAP — bring it home!';
        state.toastTime = 2.5;
      } else if (car.lap < TOTAL_LAPS) {
        state.toast = 'LAP ' + car.lap + ' — ' + fmtTime(lapTime);
        state.toastTime = 2.0;
      }
      // lap === TOTAL_LAPS + 1 means the race is over: no toast.
    }
  }
}

function update(dt) {
  if (state.phase === 'countdown') {
    state.time += dt;
    state.countdown -= dt;
    const light = state.countdown > 2.6 ? 3 : state.countdown > 1.6 ? 2 : state.countdown > 0.6 ? 1 : 0;
    if (light !== state.lastBeep && light >= 0) {
      state.lastBeep = light;
      sound.beep(light === 0 ? 1320 : 660, light === 0 ? 0.35 : 0.12);
    }
    if (state.countdown <= 0) {
      state.phase = 'racing';
      state.time = 0;
      state.raceTime = 0;
      for (const car of state.cars) { car.lapStartTime = 0; car.dist = 0; car.lap = 1; }
    }
    return;
  }
  if (state.phase !== 'racing') return;
  state.raceTime += dt;
  if (state.toastTime > 0) state.toastTime -= dt;

  const autopilot = state.shot === 'race' || state.shot === 'finish';
  // Player.
  const p = state.player;
  const prevLapP = p.lap;
  const pInput = autopilot ? driveAutopilot(p, dt, track, state.raceTime) : (readKeys(), input);
  const pEvents = {};
  updateCar(p, pInput, dt, track, pEvents);
  p.lap = Math.min(TOTAL_LAPS + 1, Math.floor(p.dist / track.length) + 1);
  lapCrossed(p, prevLapP);
  if (pEvents.drift) addTireMarks(p);
  if (pEvents.dust) addDust(p);
  // AI.
  for (const d of state.drivers) {
    const car = d.car;
    const prevLap = car.lap;
    const aiInput = driveAI(d, dt, track, state.cars, mulberry32(1));
    const ev = {};
    updateCar(car, aiInput, dt, track, ev);
    car.lap = Math.min(TOTAL_LAPS + 1, Math.floor(car.dist / track.length) + 1);
    lapCrossed(car, prevLap);
    if (ev.drift) addTireMarks(car);
    if (ev.dust) addDust(car);
  }
  resolveCollisions();
  updateParticles(dt);
  // Finish.
  if (!p.finished && p.lap > TOTAL_LAPS) {
    p.finished = true;
    p.finishTime = state.raceTime;
    finishRace();
  }
  for (const car of state.cars) {
    if (!car.finished && car.lap > TOTAL_LAPS) {
      car.finished = true;
      car.finishTime = state.raceTime;
    }
  }
  // Camera follows the player.
  const lead = 0.25;
  state.camTarget.x = p.x + Math.cos(p.angle) * p.speed * lead;
  state.camTarget.y = p.y + Math.sin(p.angle) * p.speed * lead;
  state.camTarget.zoom = clamp(1.05 - Math.abs(p.speed) / 2600, 0.78, 1.0);
  // Sound.
  sound.update(Math.abs(p.speed) / 640, state.phase === 'racing', p.drifting);
}

function finishRace() {
  state.phase = 'finished';
  state.time = 0;
  // Cars still on track when the player finishes get a projected time from
  // their remaining distance, so the standings table is complete.
  const raceLen = TOTAL_LAPS * track.length;
  for (const car of state.cars) {
    if (!car.finished) {
      const remaining = Math.max(0, raceLen - car.progress);
      car.finished = true;
      car.finishTime = state.raceTime + remaining / 480;
    }
  }
  const order = [...state.cars].sort((a, b) => {
    const fa = a.finishTime ?? Infinity;
    const fb = b.finishTime ?? Infinity;
    if (fa !== fb) return fa - fb;
    return b.progress - a.progress;
  });
  state.results = order.map((car, i) => ({
    pos: i + 1,
    name: car.name,
    isPlayer: car.isPlayer,
    color: car.color,
    time: car.finishTime,
    bestLap: car.bestLap,
  }));
  sound.beep(1046, 0.4);
}

function resolveCollisions() {
  const cars = state.cars;
  for (let i = 0; i < cars.length; i++) {
    for (let j = i + 1; j < cars.length; j++) {
      const a = cars[i];
      const b = cars[j];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const d = Math.hypot(dx, dy);
      const min = 34;
      if (d > 0.01 && d < min) {
        const push = (min - d) / 2;
        const nx = dx / d;
        const ny = dy / d;
        a.x -= nx * push; a.y -= ny * push;
        b.x += nx * push; b.y += ny * push;
        // Exchange a little forward speed and flash a scrape.
        const rel = Math.abs((b.vx - a.vx) * nx + (b.vy - a.vy) * ny);
        if (rel > 60) {
          a.scraping = 8; b.scraping = 8;
          addSparks((a.x + b.x) / 2, (a.y + b.y) / 2);
          const avg = (a.speed + b.speed) / 2;
          a.speed = avg; b.speed = avg;
        }
      }
    }
  }
  for (const car of cars) if (car.scraping > 0) car.scraping--;
}

function addTireMarks(car) {
  const bx = car.x - Math.cos(car.angle) * (CAR_LENGTH / 2 - 6);
  const by = car.y - Math.sin(car.angle) * (CAR_LENGTH / 2 - 6);
  const px = -Math.sin(car.angle);
  const py = Math.cos(car.angle);
  for (const s of [-1, 1]) {
    state.marks.push({
      x1: bx + px * s * 9, y1: by + py * s * 9,
      x2: bx + px * s * 9 - car.vx * 0.03, y2: by + py * s * 9 - car.vy * 0.03,
      life: 5,
    });
  }
  if (state.marks.length > 500) state.marks.splice(0, state.marks.length - 500);
}

function addDust(car) {
  state.particles.push({
    x: car.x - Math.cos(car.angle) * 18 + (Math.random() - 0.5) * 20,
    y: car.y - Math.sin(car.angle) * 18 + (Math.random() - 0.5) * 20,
    vx: (Math.random() - 0.5) * 30, vy: (Math.random() - 0.5) * 30,
    life: 0.7, maxLife: 0.7, kind: 'dust',
  });
}

function addSparks(x, y) {
  for (let i = 0; i < 8; i++) {
    const a = Math.random() * Math.PI * 2;
    state.particles.push({
      x, y, vx: Math.cos(a) * (60 + Math.random() * 120), vy: Math.sin(a) * (60 + Math.random() * 120),
      life: 0.35, maxLife: 0.35, kind: 'spark',
    });
  }
}

function updateParticles(dt) {
  for (const pt of state.particles) {
    pt.x += pt.vx * dt;
    pt.y += pt.vy * dt;
    pt.life -= dt;
  }
  state.particles = state.particles.filter((pt) => pt.life > 0);
  for (const m of state.marks) m.life -= dt;
  state.marks = state.marks.filter((m) => m.life > 0);
}

// ------------------------------------------------------------------ render
function drawCar(c, car) {
  c.save();
  c.translate(car.x, car.y);
  // Shadow.
  c.fillStyle = 'rgba(0,0,0,0.35)';
  c.beginPath();
  c.ellipse(2, 4, CAR_LENGTH / 2 + 2, CAR_WIDTH / 2 + 3, car.angle, 0, Math.PI * 2);
  c.fill();
  c.rotate(car.angle);
  // Wheels.
  c.fillStyle = '#151515';
  for (const [wx, wy] of [[-14, -13], [14, -13], [-14, 13], [14, 13]]) {
    c.fillRect(wx - 5, wy - 4, 10, 8);
  }
  // Body by silhouette.
  c.fillStyle = car.color;
  c.beginPath();
  if (car.shape === 'wedge') {
    c.moveTo(CAR_LENGTH / 2, 0);
    c.lineTo(CAR_LENGTH / 2 - 12, -CAR_WIDTH / 2);
    c.lineTo(-CAR_LENGTH / 2 + 6, -CAR_WIDTH / 2);
    c.lineTo(-CAR_LENGTH / 2, 0);
    c.lineTo(-CAR_LENGTH / 2 + 6, CAR_WIDTH / 2);
    c.lineTo(CAR_LENGTH / 2 - 12, CAR_WIDTH / 2);
  } else if (car.shape === 'round') {
    c.roundRect(-CAR_LENGTH / 2, -CAR_WIDTH / 2, CAR_LENGTH, CAR_WIDTH, 12);
  } else {
    c.moveTo(CAR_LENGTH / 2, 0);
    c.lineTo(CAR_LENGTH / 2 - 10, -CAR_WIDTH / 2 + 2);
    c.lineTo(-CAR_LENGTH / 2 + 8, -CAR_WIDTH / 2 + 2);
    c.lineTo(-CAR_LENGTH / 2, -CAR_WIDTH / 2 + 8);
    c.lineTo(-CAR_LENGTH / 2, CAR_WIDTH / 2 - 8);
    c.lineTo(-CAR_LENGTH / 2 + 8, CAR_WIDTH / 2 - 2);
    c.lineTo(CAR_LENGTH / 2 - 10, CAR_WIDTH / 2 - 2);
  }
  c.closePath();
  c.fill();
  // Accent stripe + cockpit.
  c.fillStyle = car.accent;
  c.fillRect(-6, -5, 16, 10);
  c.fillStyle = 'rgba(20,30,50,0.9)';
  c.beginPath();
  c.roundRect(2, -7, 12, 14, 4);
  c.fill();
  // Spoiler for the sport shape.
  if (car.shape === 'sport') {
    c.fillStyle = '#1c1c22';
    c.fillRect(-CAR_LENGTH / 2 - 3, -CAR_WIDTH / 2 - 2, 5, CAR_WIDTH + 4);
  }
  // Scrape flash.
  if (car.scraping > 0) {
    c.fillStyle = 'rgba(255,220,80,' + (car.scraping / 8) * 0.8 + ')';
    c.beginPath();
    c.arc(0, 0, CAR_LENGTH / 2 + 6, 0, Math.PI * 2);
    c.fill();
  }
  // Player marker: small white chevron above.
  if (car.isPlayer) {
    c.fillStyle = '#fff';
    c.beginPath();
    c.moveTo(0, -CAR_WIDTH / 2 - 14);
    c.lineTo(-7, -CAR_WIDTH / 2 - 24);
    c.lineTo(7, -CAR_WIDTH / 2 - 24);
    c.closePath();
    c.fill();
  }
  c.restore();
}

function drawSpeedLines(c) {
  const p = state.player;
  const s = Math.abs(p.speed);
  if (s < 470 || state.phase !== 'racing') return;
  const n = Math.floor((s - 470) / 22);
  c.save();
  c.strokeStyle = 'rgba(255,255,255,0.28)';
  c.lineWidth = 2;
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2;
    const r0 = 330 + Math.random() * 60;
    const r1 = r0 + 26 + Math.random() * 30;
    const cx = W / 2 + Math.cos(a) * r0;
    const cy = H / 2 + Math.sin(a) * r0;
    c.beginPath();
    c.moveTo(cx, cy);
    c.lineTo(W / 2 + Math.cos(a) * r1, H / 2 + Math.sin(a) * r1);
    c.stroke();
  }
  c.restore();
}

function drawHUD(c) {
  const p = state.player;
  const order = [...state.cars].sort((a, b) => b.progress - a.progress);
  const pos = order.indexOf(p) + 1;
  const kmh = Math.round(Math.abs(p.speed) * 0.32);
  // Top bar.
  c.fillStyle = 'rgba(10,14,20,0.72)';
  c.fillRect(0, 0, W, 64);
  c.fillStyle = '#fff';
  c.font = 'bold 26px system-ui, sans-serif';
  c.textAlign = 'left';
  c.textBaseline = 'middle';
  c.fillText('COPPER RIDGE GP', 18, 33);
  c.font = 'bold 30px system-ui, sans-serif';
  c.textAlign = 'center';
  c.fillText('LAP ' + Math.min(p.lap, TOTAL_LAPS) + '/' + TOTAL_LAPS, W / 2 - 130, 33);
  c.fillStyle = pos === 1 ? '#ffd43b' : '#fff';
  c.fillText('P' + pos + '/4', W / 2 + 10, 33);
  c.textAlign = 'right';
  c.fillStyle = '#ffd43b';
  c.font = 'bold 34px system-ui, sans-serif';
  c.fillText(kmh + '', W - 92, 30);
  c.font = '16px system-ui, sans-serif';
  c.fillStyle = '#fff';
  c.fillText('km/h', W - 46, 30);
  c.font = '15px system-ui, sans-serif';
  c.fillStyle = 'rgba(255,255,255,0.75)';
  c.fillText('BEST ' + fmtTime(p.bestLap), W - 18, 54);
  // Lap progress bar under the top bar.
  c.fillStyle = 'rgba(255,255,255,0.18)';
  c.fillRect(0, 64, W, 5);
  c.fillStyle = '#ffd43b';
  c.fillRect(0, 64, W * clamp(p.progress / (TOTAL_LAPS * track.length), 0, 1), 5);
  // Toast.
  if (state.toastTime > 0) {
    c.font = 'bold 24px system-ui, sans-serif';
    c.textAlign = 'center';
    c.fillStyle = 'rgba(10,14,20,0.75)';
    const tw = c.measureText(state.toast).width + 36;
    c.fillRect(W / 2 - tw / 2, 84, tw, 40);
    c.fillStyle = '#ffe066';
    c.fillText(state.toast, W / 2, 105);
  }
  // Off-track warning.
  if (p.offTrack && state.phase === 'racing') {
    c.font = 'bold 20px system-ui, sans-serif';
    c.textAlign = 'center';
    c.fillStyle = '#ff922b';
    c.fillText('OFF TRACK — SLOWING DOWN', W / 2, H - 108);
  }
  // Controls hint.
  c.font = '15px system-ui, sans-serif';
  c.textAlign = 'left';
  c.fillStyle = 'rgba(255,255,255,0.65)';
  c.fillText('Arrows / WASD drive · SPACE drift · R restart · P pause · M mute', 16, H - 16);
  drawMinimap(c);
}

function drawMinimap(c) {
  const mw = 210;
  const mh = 132;
  const mx = W - mw - 14;
  const my = H - mh - 14;
  const s = Math.min(mw / WORLD_W, mh / WORLD_H);
  c.fillStyle = 'rgba(10,14,20,0.72)';
  c.beginPath();
  c.roundRect(mx - 6, my - 6, mw + 12, mh + 12, 8);
  c.fill();
  c.save();
  c.translate(mx, my);
  c.scale(s, s);
  c.strokeStyle = '#cfd4dc';
  c.lineWidth = 10;
  c.lineJoin = 'round';
  c.beginPath();
  track.points.forEach((pt, i) => { if (i === 0) c.moveTo(pt[0], pt[1]); else c.lineTo(pt[0], pt[1]); });
  c.closePath();
  c.stroke();
  for (const car of state.cars) {
    c.fillStyle = car.isPlayer ? '#fff' : car.color;
    c.beginPath();
    c.arc(car.x, car.y, car.isPlayer ? 16 : 11, 0, Math.PI * 2);
    c.fill();
    c.strokeStyle = '#111';
    c.lineWidth = 3;
    c.stroke();
  }
  c.restore();
}

function drawCountdown(c) {
  const t = state.countdown;
  const label = t > 2.6 ? '3' : t > 1.6 ? '2' : t > 0.6 ? '1' : 'GO!';
  // Lights.
  const lights = t > 2.6 ? 0 : t > 1.6 ? 1 : t > 0.6 ? 2 : 3;
  c.save();
  c.fillStyle = 'rgba(10,14,20,0.8)';
  c.beginPath();
  c.roundRect(W / 2 - 150, 150, 300, 84, 12);
  c.fill();
  for (let i = 0; i < 3; i++) {
    c.fillStyle = i < lights ? '#e03131' : '#3a3f4a';
    if (lights === 3) c.fillStyle = '#37b24d';
    c.beginPath();
    c.arc(W / 2 - 90 + i * 90, 192, 26, 0, Math.PI * 2);
    c.fill();
  }
  c.font = 'bold 92px system-ui, sans-serif';
  c.textAlign = 'center';
  c.fillStyle = lights === 3 ? '#69db7c' : '#fff';
  c.shadowColor = 'rgba(0,0,0,0.6)';
  c.shadowBlur = 18;
  c.fillText(label, W / 2, 360);
  c.restore();
  c.font = 'bold 22px system-ui, sans-serif';
  c.fillStyle = '#fff';
  c.fillText('3 LAPS · FIRST TO THE LINE WINS', W / 2, 430);
}

function drawTitle(c) {
  c.fillStyle = 'rgba(8,10,16,0.55)';
  c.fillRect(0, 0, W, H);
  c.textAlign = 'center';
  c.fillStyle = '#ffd43b';
  c.font = 'bold 84px system-ui, sans-serif';
  c.shadowColor = 'rgba(0,0,0,0.7)';
  c.shadowBlur = 24;
  c.fillText('COPPER RIDGE GP', W / 2, 300);
  c.shadowBlur = 0;
  c.fillStyle = '#fff';
  c.font = '28px system-ui, sans-serif';
  c.fillText('A 3-lap sprint around a track with a sting in its tail.', W / 2, 356);
  c.font = '22px system-ui, sans-serif';
  c.fillStyle = '#ffe066';
  c.fillText('Beat Mara, Juno and Vex — brake early, drift the hairpin, own the S-bends.', W / 2, 398);
  c.fillStyle = '#fff';
  c.font = 'bold 26px system-ui, sans-serif';
  const blink = Math.floor(state.time * 2) % 2 === 0;
  if (blink) c.fillText('CLICK OR PRESS ENTER TO RACE', W / 2, 480);
  c.font = '18px system-ui, sans-serif';
  c.fillStyle = 'rgba(255,255,255,0.8)';
  c.fillText('Arrows / WASD to drive · SPACE to drift · R to restart', W / 2, 530);
}

function drawResults(c) {
  c.fillStyle = 'rgba(8,10,16,0.72)';
  c.fillRect(0, 0, W, H);
  const p = state.player;
  const myRes = state.results.find((r) => r.isPlayer);
  c.textAlign = 'center';
  c.fillStyle = myRes.pos === 1 ? '#ffd43b' : '#fff';
  c.font = 'bold 64px system-ui, sans-serif';
  c.fillText(myRes.pos === 1 ? 'YOU WIN!' : 'FINISH — P' + myRes.pos, W / 2, 170);
  c.fillStyle = '#fff';
  c.font = '22px system-ui, sans-serif';
  c.fillText('Total ' + fmtTime(p.finishTime) + '   ·   Best lap ' + fmtTime(p.bestLap), W / 2, 214);
  // Standings table.
  const tw = 560;
  const tx = W / 2 - tw / 2;
  let ty = 260;
  c.fillStyle = 'rgba(255,255,255,0.08)';
  c.beginPath();
  c.roundRect(tx, ty, tw, 44 + state.results.length * 46, 12);
  c.fill();
  c.font = 'bold 20px system-ui, sans-serif';
  c.textAlign = 'left';
  c.fillStyle = 'rgba(255,255,255,0.7)';
  c.fillText('POS', tx + 20, ty + 30);
  c.fillText('DRIVER', tx + 100, ty + 30);
  c.textAlign = 'right';
  c.fillText('TIME', tx + tw - 140, ty + 30);
  c.fillText('BEST LAP', tx + tw - 20, ty + 30);
  ty += 44;
  for (const r of state.results) {
    c.font = (r.isPlayer ? 'bold ' : '') + '22px system-ui, sans-serif';
    c.textAlign = 'left';
    c.fillStyle = r.isPlayer ? '#ffd43b' : '#fff';
    c.fillText('P' + r.pos, tx + 20, ty + 30);
    c.fillStyle = r.color;
    c.fillRect(tx + 68, ty + 14, 18, 18);
    c.fillStyle = r.isPlayer ? '#ffd43b' : '#fff';
    c.fillText(r.name + (r.isPlayer ? '  (you)' : ''), tx + 100, ty + 30);
    c.textAlign = 'right';
    c.fillText(r.time != null ? fmtTime(r.time) : '—', tx + tw - 140, ty + 30);
    c.fillText(fmtTime(r.bestLap), tx + tw - 20, ty + 30);
    ty += 46;
  }
  c.textAlign = 'center';
  c.font = 'bold 24px system-ui, sans-serif';
  c.fillStyle = '#fff';
  const blink = Math.floor(state.time * 2) % 2 === 0;
  if (blink) c.fillText('PRESS R TO RACE AGAIN', W / 2, ty + 60);
}

function render() {
  // Smooth camera.
  state.camera.x += (state.camTarget.x - state.camera.x) * 0.12;
  state.camera.y += (state.camTarget.y - state.camera.y) * 0.12;
  state.camera.zoom += (state.camTarget.zoom - state.camera.zoom) * 0.08;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#22331d';
  ctx.fillRect(0, 0, W, H);
  ctx.save();
  const z = state.camera.zoom;
  ctx.translate(W / 2, H / 2);
  ctx.scale(z, z);
  ctx.translate(-state.camera.x, -state.camera.y);
  ctx.drawImage(staticLayer, 0, 0);
  // Tire marks.
  ctx.strokeStyle = 'rgba(20,20,20,0.4)';
  ctx.lineWidth = 5;
  ctx.lineCap = 'round';
  for (const m of state.marks) {
    ctx.globalAlpha = clamp(m.life / 5, 0, 0.55);
    ctx.beginPath();
    ctx.moveTo(m.x1, m.y1);
    ctx.lineTo(m.x2, m.y2);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  // Cars, sorted so the player draws last (on top).
  const drawOrder = [...state.cars].sort((a, b) => (a.isPlayer ? 1 : 0) - (b.isPlayer ? 1 : 0));
  for (const car of drawOrder) drawCar(ctx, car);
  // Particles.
  for (const pt of state.particles) {
    const a = clamp(pt.life / pt.maxLife, 0, 1);
    if (pt.kind === 'dust') {
      ctx.fillStyle = 'rgba(190,170,120,' + (a * 0.5) + ')';
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, 6 + (1 - a) * 14, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.strokeStyle = 'rgba(255,210,80,' + a + ')';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(pt.x, pt.y);
      ctx.lineTo(pt.x - pt.vx * 0.05, pt.y - pt.vy * 0.05);
      ctx.stroke();
    }
  }
  ctx.restore();
  drawSpeedLines(ctx);
  if (state.phase !== 'title') drawHUD(ctx);
  if (state.phase === 'countdown') drawCountdown(ctx);
  if (state.phase === 'title') drawTitle(ctx);
  if (state.phase === 'finished') drawResults(ctx);
  if (state.paused) {
    ctx.fillStyle = 'rgba(8,10,16,0.6)';
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#fff';
    ctx.font = 'bold 48px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('PAUSED', W / 2, H / 2);
  }
}

// ------------------------------------------------------------------ main loop
let last = performance.now();
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  state.time += dt;
  if (!state.paused) update(dt);
  render();
  if (!state.shotDone) requestAnimationFrame(frame);
}

// ------------------------------------------------------------------ photo shots
function setupShot(mode, seed) {
  state.shot = mode;
  const rng = mulberry32(seed);
  void rng;
  if (mode === 'start') {
    resetRace();
    state.phase = 'countdown';
    state.countdown = 3.4; // lights show "3"
    state.time = 0;
    // Whole-track overview for the cover.
    state.camera.x = 1200;
    state.camera.y = 800;
    state.camera.zoom = 0.46;
    state.camTarget = { x: 1200, y: 800, zoom: 0.46 };
  } else if (mode === 'race') {
    resetRace();
    state.phase = 'racing';
    state.raceTime = 0;
    // Simulate ~16 s of racing with the autopilot driving the player.
    for (let i = 0; i < 16 * 60; i++) update(1 / 60);
    state.camTarget.zoom = 0.9;
  } else if (mode === 'finish') {
    resetRace();
    state.phase = 'racing';
    state.raceTime = 0;
    // Simulate until the player finishes (cap at 150 s of race time).
    let guard = 0;
    while (state.phase === 'racing' && guard++ < 150 * 60) update(1 / 60);
    if (state.phase !== 'finished') {
      // Fallback: force the finish so the shot still shows the results.
      state.player.lap = TOTAL_LAPS + 1;
      state.player.finished = true;
      state.player.finishTime = state.raceTime;
      finishRace();
    }
    state.camTarget.zoom = 0.95;
  }
  // Snap the camera to its target: a staged shot renders a single frame,
  // so the usual smooth follow would leave the camera behind at the grid.
  state.camera.x = state.camTarget.x;
  state.camera.y = state.camTarget.y;
  state.camera.zoom = state.camTarget.zoom;
  render();
  state.shotDone = true;
  document.title = 'Copper Ridge GP — shot ' + mode;
}

// ------------------------------------------------------------------ boot
(function boot() {
  const params = new URLSearchParams(window.location.search);
  const shot = params.get('shot');
  const seed = parseInt(params.get('seed') || '1', 10) || 1;
  resetRace();
  state.phase = 'title';
  if (shot === 'start' || shot === 'race' || shot === 'finish') {
    setupShot(shot, seed);
  } else {
    // Title view: slow orbit over the track so the menu feels alive.
    state.camTarget = { x: 1200, y: 800, zoom: 0.46 };
    requestAnimationFrame(frame);
  }
})();
