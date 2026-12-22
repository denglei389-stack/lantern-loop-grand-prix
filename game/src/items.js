// items.js — festival pickups and hazards.
// Four original items, all themed on the night market:
//   pepper  Ember Pepper   — a fiery speed boost with exhaust flames
//   bubble  Soap Bubble    — a shield that absorbs one spin-out
//   ink     Ink Puddle     — dropped behind you; rivals who cross it spin
//   star    Star Lantern   — brief invincibility plus speed, golden glow
// Item boxes sit in rows of three across the road and respawn. What you
// draw depends on race position: leaders get defence, trailers get fire.

import { applySpin, positionOf } from './karts.js';

export const ITEM_DEFS = {
  pepper: { name: 'Ember Pepper', short: 'PEPPER', blurb: 'Fiery boost!' },
  bubble: { name: 'Soap Bubble', short: 'BUBBLE', blurb: 'Shield up!' },
  ink: { name: 'Ink Puddle', short: 'INK', blurb: 'Ink dropped!' },
  star: { name: 'Star Lantern', short: 'STAR', blurb: 'Star power!' },
};

// Weighted draw by position (1 = leading). Comebacks stay possible without
// punishing the leader every box row.
const DRAW_TABLE = {
  front: [['bubble', 34], ['ink', 30], ['pepper', 26], ['star', 10]],
  mid: [['pepper', 34], ['bubble', 24], ['ink', 22], ['star', 20]],
  back: [['pepper', 38], ['star', 34], ['bubble', 16], ['ink', 12]],
};

export function drawItem(position, rng) {
  const table = position <= 2 ? DRAW_TABLE.front
    : position <= 5 ? DRAW_TABLE.mid : DRAW_TABLE.back;
  let roll = rng() * 100;
  for (const [key, weight] of table) {
    roll -= weight;
    if (roll <= 0) return key;
  }
  return 'pepper';
}

// Fire the held item. Mutates the kart (and the hazard list for ink) and
// returns an event descriptor main.js turns into banners and sounds.
export function useItem(kart, hazards) {
  const key = kart.item;
  if (!key) return null;
  kart.item = null;
  if (key === 'pepper') {
    kart.boostT = Math.max(kart.boostT, 2.3);
  } else if (key === 'bubble') {
    kart.shieldT = 9;
  } else if (key === 'star') {
    kart.starT = 5.2;
    kart.boostT = Math.max(kart.boostT, 1.2);
  } else if (key === 'ink') {
    hazards.push({
      dist: kart.dist - 520,
      offset: kart.offset,
      ownerId: kart.id,
      age: 0,
      life: 26,
    });
  }
  return { type: 'use', item: key, kart };
}

// Item-box pickup checks for every kart. A kart already holding an item
// leaves the box for someone else. Events report player pickups.
export function checkItemPickups(track, karts, rng, events) {
  for (const kart of karts) {
    if (kart.finished || kart.spinT > 0) continue;
    const seg = track.segmentAt(kart.dist);
    if (!seg.itemBoxes || kart.lastBoxSeg === seg.index) continue;
    for (const box of seg.itemBoxes) {
      if (!box.active) continue;
      if (Math.abs(kart.offset - box.offset) < 0.4) {
        kart.lastBoxSeg = seg.index;
        if (!kart.item) {
          kart.item = drawItem(positionOf(karts, kart), rng);
          kart.itemUseT = 1 + rng() * 3.2; // AI fires after a human pause
          box.active = false;
          box.respawnT = 6;
          events.push({ type: 'pickup', item: kart.item, kart });
        }
        break;
      }
    }
  }
}

export function updateItemBoxes(track, dt) {
  for (const seg of track.segments) {
    if (!seg.itemBoxes) continue;
    for (const box of seg.itemBoxes) {
      if (!box.active) {
        box.respawnT -= dt;
        if (box.respawnT <= 0) box.active = true;
      }
    }
  }
}

// Ink puddles: age them, expire them, and spin whoever crosses one
// (unless a bubble absorbs it or a star lantern shrugs it off).
export function updateHazards(hazards, karts, dt, events) {
  for (let i = hazards.length - 1; i >= 0; i--) {
    const hz = hazards[i];
    hz.age += dt;
    hz.life -= dt;
    if (hz.life <= 0) { hazards.splice(i, 1); continue; }
    if (hz.age < 0.6) continue; // grace so the dropper escapes cleanly
    for (const kart of karts) {
      if (kart.id === hz.ownerId || kart.finished) continue;
      if (Math.abs(kart.dist - hz.dist) < 190 &&
          Math.abs(kart.offset - hz.offset) < 0.36) {
        const outcome = applySpin(kart);
        events.push({ type: 'inkHit', outcome, kart });
        hazards.splice(i, 1);
        break;
      }
    }
  }
}

// Boost pads painted on the road (and on the dirt shortcut). Crossing one
// lights a short boost; a cooldown stops a pad retriggering every frame.
export function checkBoostPads(track, karts, events) {
  for (const kart of karts) {
    if (kart.finished || kart.padCooldown > 0 || kart.spinT > 0) continue;
    const seg = track.segmentAt(kart.dist);
    if (!seg.boostPads) continue;
    for (const padOffset of seg.boostPads) {
      if (Math.abs(kart.offset - padOffset) < 0.42) {
        kart.boostT = Math.max(kart.boostT, 1.05);
        kart.padCooldown = 1.6;
        events.push({ type: 'pad', kart });
        break;
      }
    }
  }
}
