# Copper Ridge GP

![Copper Ridge GP](https://make.fun/badge/best-racing-game-20261202-2000.svg)
![Rank](https://make.fun/badge/best-racing-game-20261202-2000/abyc2255/racing-game/rank.svg)
![Reward](https://make.fun/badge/best-racing-game-20261202-2000/abyc2255/racing-game/reward.svg)

A top-down 2D sprint racer built for the [Make the best racing game](https://make.fun/bounty/best-racing-game-20261202-2000) bounty. Three laps around Copper Ridge — a closed circuit with a long top straight, a fast sweeper, a hairpin that punishes late braking, and an S-bend section through the infield. You race Mara, Juno and Vex, three AI drivers with different top speeds, racing lines and braking habits.

## How to play

Open `game/index.html` in a desktop browser (or serve `game/` with any static HTTP server). No network, no install, no account.

- **Drive:** Arrow keys or WASD — up accelerates, down brakes/reverses, left/right steer.
- **Drift:** hold **SPACE** (or steer hard at speed) to slide the tail out through corners. Drifting leaves tire marks and scrubs speed, so use it where the corner is tight.
- **Off track:** run wide onto the grass and the car bogs down — get back on the asphalt fast.
- **Restart:** **R**. **Pause:** **P**. **Mute:** **M**. Click or press **Enter** to start from the title screen.

## The race

- 3 laps, 4 cars, standing start with 3-2-1-GO lights.
- The lap counter, live position (P1/4), speedometer and best lap are always on screen; a minimap tracks the whole field.
- Corners reward braking early: the hairpin and the S-bends have a target speed well below the straight-line top speed, and the AI brakes at different points, so the pack stays close for the whole race.
- Scrapes and collisions flash and throw sparks; high speed stretches the view and draws speed lines at the screen edges.
- Finish the race to see the full standings table with total times and best laps.

## Photo shots

The game supports deterministic staged states for screenshots, no input needed:

- `?shot=start&seed=1` — the full grid on the start line under the lights.
- `?shot=race&seed=1` — mid-race, lap 2, in the pack.
- `?shot=finish&seed=1` — the results screen after the chequered flag.

## Structure

- `game/track.js` — the Copper Ridge circuit: centreline spline, curvature, lap/progress lookups.
- `game/car.js` — arcade car physics: throttle, braking, steering, drift, grass slowdown.
- `game/ai.js` — AI drivers: racing line, corner speed, rubber-banding to keep the field close.
- `game/audio.js` — synthesized engine and skid sounds (WebAudio, no audio files).
- `game/game.js` — the loop, rendering, HUD, countdown, results and photo shots.
- `main.ts` — copies `game/` and `screenshots/` to the output directory and writes `dossier.json`.
- `vendor/makefun-game.ts` — the kit's dossier library, unchanged.

Everything in `game/` is original work made for this bounty: original track shape, original car art drawn in code, synthesized sounds. No third-party assets, no network requests.
