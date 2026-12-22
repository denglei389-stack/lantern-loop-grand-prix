// karts.js — the eight racers of the Lantern Loop Grand Prix.
// Owns the roster (names, colours, skill), grid placement, the AI drivers
// (racing lines, corner braking, mild rubber-banding, avoidance) and the
// shared kart state every other module reads: distance, offset, speed,
// item, boost/shield/star/spin timers.

import { clamp } from './track.js';

export const PLAYER_MAX_SPEED = 5400;   // world units per second
export const KART_COUNT = 8;

// Distinct liveries so every kart reads at a glance in a pack.
export const ROSTER = [
  { name: 'Ember',  body: '#e63b2e', accent: '#ffd23f', helmet: '#fff3d6', skill: 1.0 },
  { name: 'Momo',   body: '#ff7eb6', accent: '#ffffff', helmet: '#ff7eb6', skill: 0.985 },
  { name: 'Kaito',  body: '#2e9be6', accent: '#bfe9ff', helmet: '#123a5e', skill: 0.995 },
  { name: 'Yuki',   body: '#f4f6fb', accent: '#7fd4ff', helmet: '#7fd4ff', skill: 0.975 },
  { name: 'Ren',    body: '#7c4dff', accent: '#ffd23f', helmet: '#2a165e', skill: 0.99 },
  { name: 'Sora',   body: '#12b5a5', accent: '#eafffb', helmet: '#0b5e56', skill: 0.965 },
  { name: 'Hana',   body: '#ff9f1c', accent: '#7a2d12', helmet: '#ff9f1c', skill: 0.955 },
  { name: 'Taro',   body: '#43c94c', accent: '#f7ffd6', helmet: '#14521c', skill: 0.945 },
];

// Grid slots: two columns, four rows, just behind the start line (dist 0).
// The player starts 4th — close enough to see the leaders, with work to do.
export const PLAYER_SLOT = 3;
export function gridSlot(slot) {
  const row = Math.floor(slot / 2);
  const col = slot % 2;
  return {
    dist: -620 - row * 540,
    offset: (col === 0 ? -0.46 : 0.46) + (row % 2 ? 0.07 : -0.07),
  };
}

export function createKarts() {
  const karts = [];
  // Slot order interleaves rivals around the player.
  const slotOrder = [2, 4, 1, 0, 5, 3, 6, 7]; // roster index per slot; 0 = player
  for (let slot = 0; slot < KART_COUNT; slot++) {
    const who = ROSTER[slotOrder[slot]];
    const place = gridSlot(slot);
    karts.push({
      id: slot,
      slot,
      name: who.name,
      body: who.body,
      accent: who.accent,
      helmet: who.helmet,
      skill: who.skill,
      isPlayer: slotOrder[slot] === 0,
      dist: place.dist,          // absolute race distance (wraps on track)
      offset: place.offset,      // lateral position, road half-widths
      speed: 0,
      steerLean: 0,              // visual body roll -1..1
      driftDir: 0,               // -1/0/1 while drifting (player)
      driftCharge: 0,            // seconds of drift banked
      item: null,                // held item key or null
      itemUseT: 0,               // AI delay before using a held item
      boostT: 0,                 // ember-pepper / pad / drift boost timer
      shieldT: 0,                // soap-bubble shield timer
      starT: 0,                  // star-lantern invincibility timer
      spinT: 0,                  // spin-out timer (no control)
      spinAngle: 0,              // visual rotation while spinning
      padCooldown: 0,
      collideCooldown: 0,
      lastBoxSeg: -1,
      laneBias: (slot % 3 - 1) * 0.28,  // personal racing-line preference
      finished: false,
      finishTime: 0,
      bestLap: 0,
      lapStart: 0,
      lastLap: 1,
    });
  }
  return karts;
}

export function playerOf(karts) {
  return karts.find((k) => k.isPlayer);
}

// Live standings, leader first. Finished karts rank by finish time.
export function standings(karts) {
  return [...karts].sort((a, b) => {
    if (a.finished && b.finished) return a.finishTime - b.finishTime;
    if (a.finished) return -1;
    if (b.finished) return 1;
    return b.dist - a.dist;
  });
}

export function positionOf(karts, kart) {
  return standings(karts).indexOf(kart) + 1;
}

export function ordinal(n) {
  return ['1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th'][n - 1] || n + 'th';
}

// Top speed right now, including boost/star lift and AI rubber-banding.
// Rubber-banding is deliberately mild: the pack stays in sight, but a
// clean driver still walks away.
export function topSpeed(kart, player) {
  let top = kart.isPlayer
    ? PLAYER_MAX_SPEED
    : PLAYER_MAX_SPEED * 0.965 * kart.skill;
  if (!kart.isPlayer && player) {
    const gap = kart.dist - player.dist;
    if (gap > 11000) top *= 0.965;        // leader eases off a touch
    else if (gap < -11000) top *= 1.035;  // tail-ender finds pace
  }
  if (kart.boostT > 0) top *= 1.38;
  if (kart.starT > 0) top *= 1.3;
  return top;
}

// Try to spin a kart out. A soap bubble absorbs one hit; a star lantern
// shrugs everything off. Returns 'spun' | 'shielded' | 'immune' | 'already'.
export function applySpin(kart) {
  if (kart.spinT > 0) return 'already';
  if (kart.starT > 0) return 'immune';
  if (kart.shieldT > 0) {
    kart.shieldT = 0;
    return 'shielded';
  }
  kart.spinT = 1.15;
  kart.spinAngle = 0;
  kart.boostT = 0;
  kart.driftDir = 0;
  kart.driftCharge = 0;
  return 'spun';
}

// Timers shared by player and AI. Speed consequences are applied by the
// drivers themselves; this only counts clocks down.
export function tickKartTimers(kart, dt) {
  kart.boostT = Math.max(0, kart.boostT - dt);
  kart.shieldT = Math.max(0, kart.shieldT - dt);
  kart.starT = Math.max(0, kart.starT - dt);
  kart.padCooldown = Math.max(0, kart.padCooldown - dt);
  kart.collideCooldown = Math.max(0, kart.collideCooldown - dt);
  if (kart.spinT > 0) {
    kart.spinT = Math.max(0, kart.spinT - dt);
    kart.spinAngle += dt * 11;
  }
}

// One AI driver tick: pick a target speed for the corner ahead, steer for
// the racing line (inside of the bend plus a personal lane), dodge slower
// karts, and integrate. Item use is timed here but fired by main.js so
// items.js stays the single place that applies item effects.
export function updateAI(kart, dt, track, karts, player) {
  if (kart.finished) {
    kart.speed = Math.max(1400, kart.speed - 900 * dt);
    kart.dist += kart.speed * dt;
    return;
  }
  const seg = track.segmentAt(kart.dist + 900); // look into the corner
  const curve = Math.abs(seg.curve);
  let target = topSpeed(kart, player);
  // Brake for real corners; braver (higher-skill) drivers brake less.
  const cornerFactor = 1 - Math.min(0.42, curve * 0.062) * (1.25 - kart.skill);
  target *= cornerFactor;
  if (kart.spinT > 0) target = Math.min(target, 700);

  const accel = kart.boostT > 0 || kart.starT > 0 ? 3600 : 2300 * kart.skill;
  if (kart.speed < target) kart.speed = Math.min(target, kart.speed + accel * dt);
  else kart.speed = Math.max(target, kart.speed - 4200 * dt);

  // Racing line: hug the inside of the bend, keep a personal lane.
  let desired = clamp(-seg.curve * 0.085 + kart.laneBias, -0.78, 0.78);
  // Avoid driving through the kart ahead: swing to the emptier side.
  for (const other of karts) {
    if (other === kart) continue;
    const gap = other.dist - kart.dist;
    if (gap > 0 && gap < 850 && Math.abs(other.offset - kart.offset) < 0.42) {
      desired = clamp(kart.offset + (kart.offset <= other.offset ? -0.62 : 0.62), -0.85, 0.85);
      if (gap < 420 && kart.speed > other.speed) {
        kart.speed = Math.max(other.speed * 0.96, kart.speed - 2600 * dt);
      }
    }
  }
  if (kart.spinT > 0) {
    kart.offset += Math.sin(kart.spinAngle) * 0.55 * dt;
  } else {
    const steerRate = 1.5 * (0.45 + 0.55 * (kart.speed / PLAYER_MAX_SPEED));
    const delta = clamp(desired - kart.offset, -steerRate * dt, steerRate * dt);
    kart.offset += delta;
    kart.steerLean = clamp(delta / Math.max(dt, 0.001) * 0.55, -1, 1);
  }
  kart.offset = clamp(kart.offset, -1.15, 1.15);
  kart.dist += kart.speed * dt;
  if (kart.item && kart.itemUseT > 0) kart.itemUseT -= dt;
}
