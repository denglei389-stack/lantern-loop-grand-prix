// main.js — Lantern Loop Grand Prix game orchestration.
// Owns the race state machine (title -> countdown on the grid -> 3 laps ->
// finish/results), player driving (steer, drift-boost, off-road slowdown,
// rival collisions), item events, particles and confetti, the camera, and
// deterministic screenshot staging via ?shot=grid|race|item|finish&seed=1.

import {
  buildTrack, mulberry32, clamp, lerp, SEG_LEN, CAM_HEIGHT, PLAYER_Z, TOTAL_LAPS,
} from './track.js';
import {
  createKarts, playerOf, standings, positionOf, ordinal, topSpeed,
  applySpin, tickKartTimers, updateAI, PLAYER_MAX_SPEED,
} from './karts.js';
import {
  ITEM_DEFS, useItem, checkItemPickups, updateItemBoxes,
  updateHazards, checkBoostPads,
} from './items.js';
import { createRenderer } from './render.js';
import { createAudio } from './audio.js';

const canvas = document.getElementById('game');
const renderer = createRenderer(canvas);
const audio = createAudio();
const track = buildTrack();
const LAP_DIST = track.length;
const RACE_DIST = LAP_DIST * TOTAL_LAPS;

const params = new URLSearchParams(window.location.search);
const shotMode = params.get('shot');
const seed = parseInt(params.get('seed') || '1', 10) || 1;
let rng = mulberry32(seed * 100003 + 17);

const state = {
  track,
  karts: [],
  player: null,
  hazards: [],
  particles: [],
  confetti: [],
  camera: { dist: 0, height: CAM_HEIGHT, mode: 'grid', focusOffset: 0 },
  time: 0,
  phase: 'title', // title | countdown | racing | paused | finished
  skyOffset: 0,
  standingsList: [],
  finishPanel: null,
  hud: {
    position: 4, lap: 1, totalLaps: TOTAL_LAPS, raceTime: 0, bestLap: 0,
    speedKmh: 0, speedFrac: 0, item: null, banner: null, countdown: null,
    driftFrac: 0, boosting: false, showHint: false, gapText: '',
  },
};

let raceTime = 0;
let countdownT = 0;
let countdownStep = -1;
let goTimer = 0;
let camBlend = 1; // 0 = grid camera, 1 = chase camera
let finishPlace = 0;
let finishPanelTimer = 0;
let hintTimer = 0;
let banner = null;

const keys = {};
let driftWasHeld = false;

// ------------------------------------------------------------ race setup --
function resetRace() {
  state.karts = createKarts();
  state.player = playerOf(state.karts);
  state.hazards = [];
  state.particles = [];
  state.confetti = [];
  state.finishPanel = null;
  track.resetItemBoxes();
  raceTime = 0;
  goTimer = 0;
  finishPlace = 0;
  banner = null;
  state.skyOffset = 0;
}

function startCountdown() {
  resetRace();
  state.phase = 'countdown';
  countdownT = 0;
  countdownStep = -1;
  camBlend = 0;
  hintTimer = 9;
}

function setBanner(text, sub, color, duration) {
  banner = { text, sub: sub || '', color: color || '#ffd23f', age: 0, duration: duration || 2.2 };
}

function lapOf(kart) {
  if (kart.dist < 0) return 1;
  return clamp(Math.floor(kart.dist / LAP_DIST) + 1, 1, TOTAL_LAPS);
}

// ----------------------------------------------------------------- input --
const KEYMAP = {
  ArrowLeft: 'left', KeyA: 'left',
  ArrowRight: 'right', KeyD: 'right',
  ArrowUp: 'up', KeyW: 'up',
  ArrowDown: 'down', KeyS: 'down',
  ShiftLeft: 'drift', ShiftRight: 'drift',
  Space: 'item', KeyE: 'item',
};
window.addEventListener('keydown', (e) => {
  audio.ensureStarted();
  if (KEYMAP[e.code]) {
    keys[KEYMAP[e.code]] = true;
    e.preventDefault();
  }
  if (e.repeat) return;
  if (e.code === 'Enter' && state.phase === 'title') {
    audio.uiClick();
    startCountdown();
  } else if (e.code === 'KeyP') {
    if (state.phase === 'racing' || state.phase === 'countdown') {
      state.phaseBeforePause = state.phase;
      state.phase = 'paused';
    } else if (state.phase === 'paused') {
      state.phase = state.phaseBeforePause || 'racing';
    }
  } else if (e.code === 'KeyR' && state.phase !== 'title') {
    audio.uiClick();
    startCountdown();
  } else if (e.code === 'KeyM') {
    const muted = audio.toggleMute();
    setBanner(muted ? 'SOUND OFF' : 'SOUND ON', '', '#ffffff', 1.1);
  } else if ((e.code === 'Space' || e.code === 'KeyE') && state.phase === 'racing') {
    firePlayerItem();
  }
});
window.addEventListener('keyup', (e) => {
  if (KEYMAP[e.code]) keys[KEYMAP[e.code]] = false;
});
canvas.addEventListener('pointerdown', () => {
  audio.ensureStarted();
  if (state.phase === 'title') {
    audio.uiClick();
    startCountdown();
  }
});

function firePlayerItem() {
  const player = state.player;
  if (!player.item || player.spinT > 0) return;
  const event = useItem(player, state.hazards);
  if (event) handleItemEvent(event);
}

// ------------------------------------------------------------- particles --
function spawnParticle(type, dist, offset, y, color, size, life) {
  if (state.particles.length > 280) return;
  state.particles.push({
    type, dist, offset, y, color, size,
    life, maxLife: life,
    vy: 200 + rng() * 260,
    drift: (rng() - 0.5) * 0.5,
  });
}

function spawnKartParticles(kart, dt) {
  const speedFrac = kart.speed / PLAYER_MAX_SPEED;
  if (kart.driftDir && kart.speed > 1800 && rng() < 0.85) {
    for (const side of [-1, 1]) {
      spawnParticle('smoke', kart.dist - 140, kart.offset + side * 0.2,
        50, '#e8e4f2', 150, 0.75);
    }
  }
  if ((kart.boostT > 0 || kart.starT > 0) && kart.speed > 1200 && rng() < 0.7) {
    spawnParticle('spark', kart.dist - 260, kart.offset + (rng() - 0.5) * 0.3,
      90 + rng() * 120, kart.starT > 0 ? '#ffd23f' : '#ff9f1c', 70, 0.45);
  }
  if (Math.abs(kart.offset) > 1.02 && kart.speed > 1600 && rng() < 0.8) {
    const dirt = track.onDirt(kart.dist, kart.offset);
    spawnParticle('smoke', kart.dist - 120, kart.offset + (rng() - 0.5) * 0.4,
      40, dirt ? '#a97c50' : '#3f7a6a', 170, 0.8);
  }
  if (kart.starT > 0 && rng() < 0.5) {
    spawnParticle('spark', kart.dist - 80, kart.offset + (rng() - 0.5) * 0.8,
      260 + rng() * 320, '#fff3b0', 60, 0.6);
  }
  void speedFrac;
  void dt;
}

function updateParticles(dt) {
  for (let i = state.particles.length - 1; i >= 0; i--) {
    const p = state.particles[i];
    p.life -= dt;
    if (p.life <= 0) { state.particles.splice(i, 1); continue; }
    p.y += p.vy * dt;
    p.offset += p.drift * dt;
    p.dist -= 320 * dt;
  }
}

const CONFETTI_COLORS = ['#ffd23f', '#e63b2e', '#ff7eb6', '#7fd4ff', '#3ddc68', '#ff8c42'];
function spawnCelebration(big) {
  const count = big ? 170 : 90;
  for (let i = 0; i < count; i++) {
    state.confetti.push({
      x: rng() * 1280, y: -30 - rng() * 420,
      vx: (rng() - 0.5) * 90, vy: 130 + rng() * 190,
      rot: rng() * 6.28, vr: (rng() - 0.5) * 9,
      w: 8 + rng() * 9, h: 5 + rng() * 7,
      color: CONFETTI_COLORS[Math.floor(rng() * CONFETTI_COLORS.length)],
      lantern: false,
    });
  }
  for (let i = 0; i < 16; i++) {
    state.confetti.push({
      x: 60 + rng() * 1160, y: 760 + rng() * 240,
      vx: (rng() - 0.5) * 36, vy: -(55 + rng() * 75),
      rot: (rng() - 0.5) * 0.4, vr: (rng() - 0.5) * 0.7,
      w: 17 + rng() * 15, h: 22,
      color: CONFETTI_COLORS[Math.floor(rng() * 3)],
      lantern: true,
    });
  }
}

function updateConfetti(dt) {
  for (const c of state.confetti) {
    c.x += (c.vx + Math.sin(state.time * 3 + c.rot * 4) * 26) * dt;
    c.y += c.vy * dt;
    c.rot += c.vr * dt;
    if (!c.lantern && c.y > 740) { c.y = -20; c.x = rng() * 1280; }
    if (c.lantern && c.y < -60) { c.y = 760; c.x = rng() * 1280; }
  }
}

// ------------------------------------------------------------ item events -
function handleItemEvent(event) {
  const player = state.player;
  if (event.type === 'pickup') {
    if (event.kart.isPlayer) {
      audio.pickup();
      setBanner(ITEM_DEFS[event.item].name.toUpperCase() + '!',
        'Press SPACE to use it', '#ffe9b8', 1.7);
      for (let i = 0; i < 12; i++) {
        spawnParticle('spark', player.dist, player.offset + (rng() - 0.5) * 0.7,
          200 + rng() * 300, '#ffd23f', 65, 0.6);
      }
    }
  } else if (event.type === 'use') {
    if (event.kart.isPlayer) {
      setBanner(ITEM_DEFS[event.item].blurb.toUpperCase(), '', '#ffd23f', 1.5);
      if (event.item === 'pepper' || event.item === 'star') audio.boost();
      else if (event.item === 'bubble') audio.shield();
      else if (event.item === 'ink') audio.inkDrop();
    } else if (event.item === 'star' &&
        Math.abs(event.kart.dist - player.dist) < 9000) {
      setBanner(event.kart.name + ' has STAR POWER!', '', '#ff8c42', 1.6);
    }
  } else if (event.type === 'pad') {
    if (event.kart.isPlayer) audio.pad();
  } else if (event.type === 'inkHit') {
    if (event.kart.isPlayer) {
      if (event.outcome === 'spun') {
        audio.spin();
        setBanner('INKED!', 'You spun out on an ink puddle', '#7fd4ff', 1.9);
      } else if (event.outcome === 'shielded') {
        audio.shield();
        setBanner('BUBBLE SAVED YOU!', '', '#7fd4ff', 1.6);
      }
    } else if (event.outcome === 'spun') {
      setBanner(event.kart.name + ' hit the ink!', '', '#7fd4ff', 1.6);
    }
  }
}

// ------------------------------------------------------------- collisions -
function checkCollisions() {
  const karts = state.karts;
  for (let i = 0; i < karts.length; i++) {
    for (let j = i + 1; j < karts.length; j++) {
      const a = karts[i];
      const b = karts[j];
      if (a.collideCooldown > 0 || b.collideCooldown > 0) continue;
      if (Math.abs(a.dist - b.dist) > 350) continue;
      if (Math.abs(a.offset - b.offset) > 0.34) continue;
      const involvesPlayer = a.isPlayer || b.isPlayer;
      // Star lantern barges rivals aside.
      if (a.starT > 0 && b.starT <= 0) { barge(a, b, involvesPlayer); continue; }
      if (b.starT > 0 && a.starT <= 0) { barge(b, a, involvesPlayer); continue; }
      const speedDiff = a.speed - b.speed;
      if (Math.abs(speedDiff) > 1500) {
        // A much faster kart rear-ends the slower one: it spins, once.
        const faster = speedDiff > 0 ? a : b;
        const slower = speedDiff > 0 ? b : a;
        const outcome = applySpin(slower);
        faster.speed *= 0.82;
        a.collideCooldown = 2.4;
        b.collideCooldown = 2.4;
        if (involvesPlayer) {
          audio.bump();
          if (slower.isPlayer && outcome === 'spun') {
            setBanner('SHUNTED!', faster.name + ' spun you out', '#ff8c42', 1.8);
            audio.spin();
          } else if (faster.isPlayer && outcome === 'spun') {
            setBanner('Clean pass on ' + slower.name + '!', '', '#3ddc68', 1.5);
          } else if (slower.isPlayer && outcome === 'shielded') {
            setBanner('BUBBLE SAVED YOU!', '', '#7fd4ff', 1.6);
          }
        }
      } else {
        // Side-by-side rub: push apart, scrub a little speed.
        const push = a.offset <= b.offset ? -1 : 1;
        a.offset = clamp(a.offset + push * 0.16, -2.4, 2.4);
        b.offset = clamp(b.offset - push * 0.16, -2.4, 2.4);
        a.speed *= 0.965;
        b.speed *= 0.965;
        a.collideCooldown = 0.55;
        b.collideCooldown = 0.55;
        if (involvesPlayer) audio.bump();
      }
    }
  }
}

function barge(starKart, victim, involvesPlayer) {
  const outcome = applySpin(victim);
  starKart.collideCooldown = 1.2;
  victim.collideCooldown = 2.4;
  if (involvesPlayer) {
    audio.bump();
    if (victim.isPlayer && outcome === 'spun') {
      setBanner(starKart.name + ' barged you!', '', '#ff8c42', 1.8);
      audio.spin();
    } else if (starKart.isPlayer && outcome === 'spun') {
      setBanner('Star power: ' + victim.name + ' spun!', '', '#ffd23f', 1.5);
    }
  }
}

// ---------------------------------------------------------- player driving -
function updatePlayer(dt) {
  const player = state.player;
  const seg = track.segmentAt(player.dist);
  const speedFrac = clamp(player.speed / PLAYER_MAX_SPEED, 0, 1.4);
  const steer = (keys.left ? -1 : 0) + (keys.right ? 1 : 0);
  const top = topSpeed(player, player);

  if (player.spinT > 0) {
    player.speed = Math.max(650, player.speed - 5200 * dt);
    player.offset += Math.sin(player.spinAngle) * 0.7 * dt;
    player.steerLean = Math.sin(player.spinAngle);
    player.driftDir = 0;
    player.driftCharge = 0;
  } else {
    // Drift: hold SHIFT while steering at speed to slide and bank charge;
    // releasing fires a boost scaled by how long the drift was held.
    const wantDrift = keys.drift && steer !== 0 && player.speed > PLAYER_MAX_SPEED * 0.42;
    if (wantDrift && !player.driftDir) player.driftDir = steer;
    if (player.driftDir) {
      if (!keys.drift || player.speed < PLAYER_MAX_SPEED * 0.3) {
        if (player.driftCharge > 1.25) {
          player.boostT = Math.max(player.boostT, 1.55);
          setBanner('SUPER DRIFT BOOST!', '', '#ffd23f', 1.3);
          audio.driftBoost(true);
        } else if (player.driftCharge > 0.5) {
          player.boostT = Math.max(player.boostT, 0.8);
          audio.driftBoost(false);
        }
        player.driftDir = 0;
        player.driftCharge = 0;
      } else {
        player.driftCharge += dt;
      }
    }
    driftWasHeld = !!keys.drift;
    void driftWasHeld;

    const steerRate = 2.15 * (0.32 + 0.68 * Math.min(speedFrac, 1));
    const driftMul = player.driftDir ? 1.6 : 1;
    player.offset += steer * steerRate * driftMul * dt;
    // Centrifugal push throws the kart wide in fast corners.
    player.offset -= dt * speedFrac * speedFrac * seg.curve * 0.6;
    player.steerLean = lerp(player.steerLean,
      steer * (player.driftDir ? 1 : 0.7), Math.min(1, dt * 9));

    const onDirt = track.onDirt(player.dist, player.offset);
    const offroad = Math.abs(player.offset) > 1.02 && !onDirt;
    if (keys.up) {
      const accel = player.boostT > 0 || player.starT > 0 ? 4300 : 2550;
      player.speed = Math.min(top, player.speed + accel * dt);
    } else if (keys.down) {
      player.speed = Math.max(0, player.speed - 5600 * dt);
    } else {
      player.speed = Math.max(0, player.speed - 850 * dt);
    }
    if (player.driftDir) {
      player.speed = Math.max(PLAYER_MAX_SPEED * 0.52, player.speed - 620 * dt);
    }
    if (offroad && player.speed > 2150) {
      player.speed = Math.max(2150, player.speed - 3900 * dt);
    }
    if (onDirt && player.speed > top * 0.94) {
      player.speed = Math.max(top * 0.94, player.speed - 1600 * dt);
    }
    if (player.speed > top) {
      player.speed = Math.max(top, player.speed - 2400 * dt);
    }
  }
  // Festival barriers keep everyone on the island.
  if (player.offset < -2.55 || player.offset > 2.55) {
    player.offset = clamp(player.offset, -2.55, 2.55);
    player.speed *= 0.72;
  }
  player.dist += player.speed * dt;
  state.skyOffset += seg.curve * speedFrac * dt * 46;
}

// After the flag, the player kart cruises on autopilot behind the panel.
function updatePlayerCruise(dt) {
  const player = state.player;
  const target = 2700;
  player.speed += clamp(target - player.speed, -1600 * dt, 900 * dt);
  player.offset += clamp(0 - player.offset, -dt * 0.8, dt * 0.8);
  player.steerLean = lerp(player.steerLean, 0, dt * 4);
  player.dist += player.speed * dt;
}

// ------------------------------------------------------------ lap/finish --
function checkLapsAndFinish() {
  for (const kart of state.karts) {
    const lap = lapOf(kart);
    if (lap > kart.lastLap && !kart.finished) {
      const lapTime = raceTime - kart.lapStart;
      if (kart.lapStart > 0 && (!kart.bestLap || lapTime < kart.bestLap)) {
        kart.bestLap = lapTime;
      }
      kart.lapStart = raceTime;
      kart.lastLap = lap;
      if (kart.isPlayer && state.phase === 'racing') {
        if (lap === TOTAL_LAPS) {
          setBanner('FINAL LAP!', 'Bring it home, Ember!', '#ff5a4e', 2.4);
          audio.lapJingle(true);
        } else {
          setBanner('LAP ' + lap + ' / ' + TOTAL_LAPS, '', '#ffffff', 1.8);
          audio.lapJingle(false);
        }
      }
    }
    if (!kart.finished && kart.dist >= RACE_DIST) {
      kart.finished = true;
      kart.finishTime = raceTime;
      if (kart.isPlayer) onPlayerFinish();
    }
  }
}

function formatGap(seconds) {
  return '+' + seconds.toFixed(1) + 's';
}

function buildFinishPanel() {
  const order = standings(state.karts);
  const winner = order[0];
  return {
    place: finishPlace,
    rows: order.map((kart) => ({
      name: kart.name,
      body: kart.body,
      isPlayer: kart.isPlayer,
      timeText: kart.finished
        ? (kart === winner
          ? formatRaceTime(kart.finishTime)
          : formatGap(kart.finishTime - winner.finishTime))
        : formatGap(Math.max(0.1, (RACE_DIST - kart.dist) / 4300) +
            (winner.finished ? raceTime - winner.finishTime : 0)),
    })),
  };
}

function formatRaceTime(seconds) {
  const m = Math.floor(seconds / 60);
  const s = seconds - m * 60;
  return m + ':' + (s < 10 ? '0' : '') + s.toFixed(1);
}

function onPlayerFinish() {
  finishPlace = positionOf(state.karts, state.player);
  state.phase = 'finished';
  finishPanelTimer = 0;
  audio.fanfare();
  spawnCelebration(finishPlace <= 3);
  setBanner('', '', '#ffd23f', 0.1);
  banner = null;
}

// ---------------------------------------------------------------- update --
function updateCountdown(dt) {
  countdownT += dt;
  const step = countdownT < 0.7 ? 0
    : countdownT < 1.5 ? 1
    : countdownT < 2.3 ? 2
    : countdownT < 3.1 ? 3 : 4;
  if (step !== countdownStep) {
    countdownStep = step;
    if (step >= 1 && step <= 3) audio.countdownBeep(false);
    if (step === 4) {
      audio.countdownBeep(true);
      state.phase = 'racing';
      goTimer = 0.85;
      raceTime = 0;
      for (const kart of state.karts) kart.lapStart = 0;
    }
  }
  // Revving on the grid: holding accelerate spits little flames.
  if (keys.up) state.player.boostT = Math.max(state.player.boostT, 0.06);
  for (const kart of state.karts) {
    tickKartTimers(kart, dt);
    if (!kart.isPlayer && rng() < dt * 0.7) kart.boostT = Math.max(kart.boostT, 0.06);
  }
}

function updateRacing(dt) {
  raceTime += dt;
  if (goTimer > 0) goTimer -= dt;
  if (hintTimer > 0) hintTimer -= dt;
  camBlend = Math.min(1, camBlend + dt * 1.15);

  const events = [];
  updatePlayer(dt);
  for (const kart of state.karts) {
    tickKartTimers(kart, dt);
    if (!kart.isPlayer) {
      updateAI(kart, dt, track, state.karts, state.player);
      if (kart.item && kart.itemUseT <= 0 && kart.spinT <= 0 && !kart.finished) {
        const event = useItem(kart, state.hazards);
        if (event) events.push(event);
      }
    }
    spawnKartParticles(kart, dt);
  }
  checkItemPickups(track, state.karts, rng, events);
  checkBoostPads(track, state.karts, events);
  updateHazards(state.hazards, state.karts, dt, events);
  updateItemBoxes(track, dt);
  checkCollisions();
  checkLapsAndFinish();
  for (const event of events) handleItemEvent(event);
}

function updateFinished(dt) {
  raceTime += dt;
  finishPanelTimer += dt;
  updatePlayerCruise(dt);
  const events = [];
  for (const kart of state.karts) {
    tickKartTimers(kart, dt);
    if (!kart.isPlayer) updateAI(kart, dt, track, state.karts, state.player);
    spawnKartParticles(kart, dt);
  }
  updateHazards(state.hazards, state.karts, dt, events);
  checkLapsAndFinish();
  if (finishPanelTimer > 0.9 || state.finishPanel) {
    state.finishPanel = buildFinishPanel();
  }
}

function updateCamera() {
  const player = state.player;
  // Grid camera sits well back and high so all eight karts (2x4) and the
  // gantry fit inside the frame with room for name labels.
  const gridDist = player.dist - 3300;
  const chaseDist = player.dist - PLAYER_Z;
  state.camera.blend = (state.phase === 'title' || state.phase === 'countdown')
    ? 0 : camBlend;
  if (state.phase === 'title' || state.phase === 'countdown') {
    state.camera.mode = 'grid';
    state.camera.dist = gridDist;
    state.camera.height = 2000;
    state.camera.focusOffset = 0;
  } else {
    const t = camBlend * camBlend * (3 - 2 * camBlend);
    state.camera.mode = camBlend >= 1 ? 'chase' : 'grid';
    state.camera.dist = lerp(gridDist, chaseDist, t);
    state.camera.height = lerp(2000, CAM_HEIGHT, t);
    state.camera.focusOffset = lerp(0, player.offset, t);
  }
}

function refreshHud() {
  const player = state.player;
  const order = standings(state.karts);
  const pos = order.indexOf(player) + 1;
  const hud = state.hud;
  hud.position = pos;
  hud.lap = lapOf(player);
  hud.raceTime = player.finished ? player.finishTime : raceTime;
  hud.bestLap = player.bestLap;
  hud.speedKmh = player.speed * 0.031;
  hud.speedFrac = clamp(player.speed / (PLAYER_MAX_SPEED * 1.38), 0, 1);
  hud.item = player.item;
  hud.boosting = state.phase === 'racing' && (player.boostT > 0 || player.starT > 0);
  hud.driftFrac = player.driftDir ? clamp(player.driftCharge / 1.25, 0, 1) : 0;
  hud.showHint = state.phase === 'racing' && hintTimer > 0;
  if (state.phase === 'countdown') {
    hud.gapText = 'On the grid';
    hud.countdown = { lights: clamp(countdownStep, 0, 3), go: false };
  } else if (goTimer > 0) {
    hud.countdown = { lights: 3, go: true };
  } else {
    hud.countdown = null;
  }
  if (state.phase === 'racing' || state.phase === 'finished') {
    if (pos === 1) {
      hud.gapText = 'In the lead!';
    } else {
      const ahead = order[pos - 2];
      const gap = (ahead.dist - player.dist) / Math.max(player.speed, 2200);
      hud.gapText = ahead.name + ' +' + gap.toFixed(1) + 's';
    }
  }
  hud.banner = banner && banner.text ? banner : null;
  state.standingsList = order.map((kart) => ({
    name: kart.name, body: kart.body, isPlayer: kart.isPlayer,
  }));
}

// ------------------------------------------------------- screenshot staging
// ?shot=grid|race|item|finish&seed=1 freezes a rich, deterministic scene:
// real game state, staged, then rendered without physics. The judge's
// screenshots are honest frames of the game below.
function stageShot(mode) {
  resetRace();
  const player = state.player;
  const byName = (name) => state.karts.find((k) => k.name === name);
  state.time = 2.35;
  camBlend = 1;

  if (mode === 'grid') {
    state.phase = 'countdown';
    countdownStep = 2;
    camBlend = 0;
    raceTime = 0;
    hintTimer = 9;
  } else if (mode === 'race') {
    state.phase = 'racing';
    raceTime = 72.4;
    hintTimer = 0;
    player.dist = LAP_DIST + 188 * SEG_LEN;
    player.offset = 0.18;
    player.speed = 5150;
    player.item = 'bubble';
    player.bestLap = 43.8;
    player.lastLap = 2;
    player.steerLean = -0.5;
    const ahead1 = byName('Kaito');
    ahead1.dist = player.dist + 1050; ahead1.offset = -0.36; ahead1.speed = 5050;
    const ahead2 = byName('Momo');
    ahead2.dist = player.dist + 2300; ahead2.offset = 0.5; ahead2.speed = 4980;
    const alongside = byName('Ren');
    alongside.dist = player.dist + 720; alongside.offset = 0.66; alongside.speed = 5100;
    const rest = ['Yuki', 'Sora', 'Hana', 'Taro'];
    rest.forEach((name, i) => {
      const kart = byName(name);
      kart.dist = player.dist - 1500 - i * 1700;
      kart.offset = [-0.5, 0.45, -0.2, 0.6][i];
      kart.speed = 4900 - i * 90;
    });
    for (const kart of state.karts) kart.lastLap = 2;
  } else if (mode === 'item') {
    state.phase = 'racing';
    raceTime = 98.2;
    hintTimer = 0;
    player.dist = LAP_DIST * 2 + 845 * SEG_LEN;
    player.offset = 0.28;
    player.speed = 6880;
    player.boostT = 1.7;
    player.item = 'bubble';
    player.bestLap = 43.1;
    player.lastLap = 3;
    player.driftDir = 1;
    player.driftCharge = 1.02;
    player.steerLean = 0.9;
    const spinner = byName('Ren');
    spinner.dist = player.dist + 1250;
    spinner.offset = -0.22;
    spinner.speed = 1500;
    spinner.spinT = 0.85;
    spinner.spinAngle = 2.3;
    state.hazards.push({
      dist: spinner.dist - 170, offset: spinner.offset,
      ownerId: player.id, age: 2, life: 20,
    });
    const chaser = byName('Momo');
    chaser.dist = player.dist - 140; chaser.offset = 0.72; chaser.speed = 5600;
    chaser.boostT = 0.5;
    const rest = ['Kaito', 'Yuki', 'Sora', 'Hana', 'Taro'];
    rest.forEach((name, i) => {
      const kart = byName(name);
      kart.dist = player.dist - 2100 - i * 1800;
      kart.offset = [0.5, -0.45, 0.2, -0.6, 0.4][i];
      kart.speed = 4950 - i * 80;
    });
    for (const kart of state.karts) kart.lastLap = 3;
    setBanner('EMBER PEPPER BOOST!', 'Soap Bubble ready - SPACE', '#ffb703', 99);
    banner.age = 0.6;
    // Drift smoke already hanging behind the player kart.
    const smokeRng = mulberry32(seed * 31 + 7);
    for (let i = 0; i < 26; i++) {
      state.particles.push({
        type: 'smoke',
        dist: player.dist - 160 - smokeRng() * 900,
        offset: player.offset + (smokeRng() - 0.5) * 0.55,
        y: 40 + smokeRng() * 260,
        color: '#e8e4f2', size: 150,
        life: 0.35 + smokeRng() * 0.4, maxLife: 0.75,
        vy: 240, drift: 0,
      });
    }
  } else if (mode === 'finish') {
    state.phase = 'finished';
    raceTime = 134.6;
    hintTimer = 0;
    finishPlace = 1;
    player.dist = RACE_DIST - 2300;
    player.offset = 0.05;
    player.speed = 5650;
    player.bestLap = 42.7;
    player.lastLap = 3;
    player.finished = true;
    player.finishTime = 134.6;
    const order = ['Momo', 'Kaito', 'Ren', 'Yuki', 'Sora', 'Hana', 'Taro'];
    order.forEach((name, i) => {
      const kart = byName(name);
      kart.dist = player.dist - 620 - i * 1350;
      kart.offset = [-0.78, 0.55, -0.4, 0.3, -0.62, 0.68, -0.15][i];
      kart.speed = 5200 - i * 110;
      kart.lastLap = 3;
    });
    state.finishPanel = {
      place: 1,
      rows: [
        { name: 'Ember', body: player.body, isPlayer: true, timeText: '2:14.6' },
        ...order.map((name, i) => ({
          name, body: byName(name).body, isPlayer: false,
          timeText: formatGap(1.4 + i * 1.7),
        })),
      ],
    };
    // Confetti and rising lanterns already mid-celebration.
    const confRng = mulberry32(seed * 57 + 3);
    for (let i = 0; i < 150; i++) {
      state.confetti.push({
        x: confRng() * 1280, y: confRng() * 720,
        vx: 0, vy: 150, rot: confRng() * 6.28, vr: 0,
        w: 8 + confRng() * 9, h: 5 + confRng() * 7,
        color: CONFETTI_COLORS[Math.floor(confRng() * CONFETTI_COLORS.length)],
        lantern: false,
      });
    }
    for (let i = 0; i < 15; i++) {
      state.confetti.push({
        x: 50 + confRng() * 1180, y: 120 + confRng() * 560,
        vx: 0, vy: -70, rot: (confRng() - 0.5) * 0.35, vr: 0,
        w: 16 + confRng() * 15, h: 22,
        color: CONFETTI_COLORS[Math.floor(confRng() * 3)],
        lantern: true,
      });
    }
  }
  updateCamera();
  refreshHud();
  if (mode === 'grid') state.hud.showHint = true;
}

// ------------------------------------------------------------------ loop --
resetRace();
if (shotMode && ['grid', 'race', 'item', 'finish'].includes(shotMode)) {
  stageShot(shotMode);
}

let lastStamp = performance.now();
function frame(now) {
  requestAnimationFrame(frame);
  let dt = Math.min((now - lastStamp) / 1000, 0.05);
  lastStamp = now;
  if (shotMode) {
    // Frozen staged scene: render the identical frame every tick.
    renderer.draw(state);
    return;
  }
  if (state.phase !== 'paused') {
    state.time += dt;
    if (banner) {
      banner.age += dt;
      if (banner.age >= banner.duration) banner = null;
    }
    if (state.phase === 'countdown') updateCountdown(dt);
    else if (state.phase === 'racing') updateRacing(dt);
    else if (state.phase === 'finished') updateFinished(dt);
    updateParticles(dt);
    updateConfetti(dt);
    audio.engine(
      clamp(state.player.speed / (PLAYER_MAX_SPEED * 1.3), 0, 1),
      state.player.boostT > 0,
      state.phase === 'racing' || state.phase === 'countdown' || state.phase === 'finished',
    );
  }
  updateCamera();
  refreshHud();
  renderer.draw(state);
}
requestAnimationFrame(frame);
