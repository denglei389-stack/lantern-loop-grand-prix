// track.js — Lantern Loop circuit definition.
// A pseudo-3D road made of short segments. Each segment knows its curve,
// its height at both ends, the roadside sprites standing on it, and any
// gameplay furniture (item boxes, boost pads, the dirt shortcut).
// Everything here is data: rendering lives in render.js, racing in main.js.

export const SEG_LEN = 200;          // world units per segment
export const ROAD_W = 2200;          // half-width of the road in world units
export const CAM_HEIGHT = 1150;      // chase-camera height above the road
export const CAM_DEPTH = 0.84;       // projection depth (field of view)
export const PLAYER_Z = CAM_HEIGHT * CAM_DEPTH; // camera-to-player distance
export const DRAW_DIST = 150;        // segments drawn ahead of the camera
export const TOTAL_LAPS = 3;

// Deterministic random source so scenery and screenshot staging are stable.
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const lerp = (a, b, t) => a + (b - a) * t;
// Smooth ease in/out used to blend curve and height into each road section.
const easeInOut = (a, b, t) => a + (b - a) * (-Math.cos(t * Math.PI) / 2 + 0.5);

export function buildTrack() {
  const segments = [];
  let lastY = 0;

  function addSegment(curve, y) {
    const n = segments.length;
    segments.push({
      index: n,
      curve,
      y1: lastY,
      y2: y,
      alt: Math.floor(n / 3) % 2 === 0,   // rumble-strip colour band
      sprites: [],                        // {type, offset, scale, variant}
      itemBoxes: null,                    // [{offset, active, respawnT}]
      boostPads: null,                    // [offset, ...]
      dirtSide: 0,                        // -1 = dirt shortcut on the left
      // Filled in by the renderer every frame:
      p1: { x: 0, y: 0, w: 0, scale: 0 },
      p2: { x: 0, y: 0, w: 0, scale: 0 },
      clip: 0,
      fog: 0,
      looped: false,
    });
    lastY = y;
  }

  // One named stretch of circuit: ease the curve/height in, hold, ease out.
  function addRoad(enter, hold, leave, curve, hillDelta) {
    const startY = lastY;
    const endY = startY + hillDelta;
    const total = enter + hold + leave;
    for (let n = 0; n < enter; n++) {
      addSegment(easeInOut(0, curve, n / enter),
        easeInOut(startY, endY, n / total));
    }
    for (let n = 0; n < hold; n++) {
      addSegment(curve, easeInOut(startY, endY, (enter + n) / total));
    }
    for (let n = 0; n < leave; n++) {
      addSegment(easeInOut(curve, 0, n / leave),
        easeInOut(startY, endY, (enter + hold + n) / total));
    }
  }

  // ---- Circuit layout: a lantern-festival loop around a teal river. ----
  const sections = [];
  const section = (name, enter, hold, leave, curve, hill) => {
    const from = segments.length;
    addRoad(enter, hold, leave, curve, hill);
    sections.push({ name, from, to: segments.length - 1, curve });
    return sections[sections.length - 1];
  };

  section('Lantern Straight', 10, 55, 15, 0, 0);        // start/finish
  section('Ember Bend', 25, 30, 25, 2.2, 900);          // gentle right, rising
  section('River Sweeper', 30, 35, 25, -3, 600);        // long left by the water
  section('Pagoda Climb', 25, 30, 25, 1.2, 2600);       // climb toward the pagoda
  section('Festival Descent', 25, 30, 25, 3.2, -2400);  // downhill right
  const hairpin = section('Foxfire Hairpin', 22, 26, 22, -6, -500);
  section('Market Straight', 12, 60, 14, 0, 0);         // stalls + lantern strings
  section('Twin Lanterns S', 20, 18, 12, 4.2, 700);     // S-curves
  section('Twin Lanterns S2', 12, 18, 20, -4.2, -700);
  section('Shrine Ascent', 28, 32, 25, 2.8, 3000);      // big climb
  section('Crest Drop', 20, 22, 24, -2, -3400);         // over the crest, falling
  section('Drum Corner', 20, 22, 20, 5.6, -400);        // tight right, drift bait
  section('Home Straight', 14, 46, 14, 0, -lastY);      // level back to the line

  const N = segments.length;
  const length = N * SEG_LEN;

  // The dirt shortcut cuts across the inside (left) of the hairpin. It is
  // narrower than the road and skips the off-road slowdown, with two boost
  // pads on the dirt: a reward for drivers who spot the sign and commit.
  const shortcut = {
    from: hairpin.from + 8,
    to: hairpin.to - 6,
    side: -1,
    innerEdge: -1.02,   // offset where dirt starts (road edge is -1)
    outerEdge: -2.35,   // offset where dirt ends
  };
  for (let i = shortcut.from; i <= shortcut.to; i++) {
    segments[i].dirtSide = shortcut.side;
  }
  const dirtCentre = (shortcut.innerEdge + shortcut.outerEdge) / 2;
  segments[shortcut.from + 4].boostPads = [dirtCentre];
  segments[shortcut.to - 5].boostPads = [dirtCentre];

  // Roadside dressing, seeded so every visit sees the same festival.
  const rng = mulberry32(20261223);
  for (let i = 0; i < N; i++) {
    const seg = segments[i];
    // Lantern strings arching over the road, denser near the start.
    if (i % 22 === 6 || (i < 90 && i % 14 === 4)) {
      seg.sprites.push({ type: 'lanternString', offset: 0, scale: 1, variant: i });
    }
    // Single lantern poles alternating sides.
    if (i % 9 === 3) {
      const side = Math.floor(i / 9) % 2 === 0 ? -1 : 1;
      if (!(seg.dirtSide === side)) {
        seg.sprites.push({ type: 'lanternPole', offset: side * 1.32, scale: 1, variant: i % 3 });
      }
    }
    // Pines and festival stalls scattered beyond the verges.
    if (rng() < 0.34) {
      const side = rng() < 0.5 ? -1 : 1;
      if (seg.dirtSide !== side || rng() < 0.3) {
        seg.sprites.push({
          type: rng() < 0.72 ? 'pine' : 'stall',
          offset: side * (1.9 + rng() * 1.7),
          scale: 0.8 + rng() * 0.7,
          variant: Math.floor(rng() * 4),
        });
      }
    }
    if (rng() < 0.16) {
      const side = rng() < 0.5 ? -1 : 1;
      seg.sprites.push({
        type: 'rockLantern',
        offset: side * (1.55 + rng() * 0.5),
        scale: 0.7 + rng() * 0.5,
        variant: Math.floor(rng() * 3),
      });
    }
  }

  // Landmarks: pagoda overlooking the climb, torii-style shrine gate,
  // warning chevrons before the tight corners, and the shortcut sign.
  const pagodaSeg = sections[3].from + 34;
  segments[pagodaSeg].sprites.push({ type: 'pagoda', offset: -3.1, scale: 1, variant: 0 });
  const shrineSeg = sections[9].from + 40;
  segments[shrineSeg].sprites.push({ type: 'pagoda', offset: 3.4, scale: 0.72, variant: 1 });
  segments[hairpin.from - 16].sprites.push({ type: 'sign', offset: -1.5, scale: 1, variant: -1 });
  segments[hairpin.from - 7].sprites.push({ type: 'shortcutSign', offset: -1.55, scale: 1, variant: 0 });
  const drum = sections[11];
  segments[drum.from - 14].sprites.push({ type: 'sign', offset: 1.5, scale: 1, variant: 1 });
  segments[sections[7].from - 12].sprites.push({ type: 'sign', offset: 1.5, scale: 1, variant: 1 });

  // Item-box rows: three glowing crates across the road, respawning.
  const itemRows = [];
  for (let i = 95; i < N - 40; i += 108) {
    segments[i].itemBoxes = [-0.62, 0, 0.62].map((offset) => ({
      offset, active: true, respawnT: 0,
    }));
    itemRows.push(i);
  }

  // Boost pads on the racing line at the exits of fast corners.
  const padAt = (i, offsets) => {
    const seg = segments[((i % N) + N) % N];
    seg.boostPads = (seg.boostPads || []).concat(offsets);
  };
  padAt(sections[4].to - 4, [-0.45, 0.45]);   // Festival Descent exit
  padAt(sections[6].from + 30, [-0.45, 0.45]); // Market Straight
  padAt(sections[10].to - 6, [-0.45, 0.45]);   // Crest Drop landing
  padAt(sections[12].from + 26, [-0.45, 0.45]); // Home Straight charge

  // Minimap outline: integrate heading from curve so the loop shape is true.
  const minimap = buildMinimap(segments);

  const track = {
    segments,
    length,
    sections,
    shortcut,
    itemRows,
    minimap,
    startIndex: 0,
    // Segment under an absolute race distance (wraps around the loop).
    segmentAt(dist) {
      const idx = Math.floor((((dist % length) + length) % length) / SEG_LEN);
      return segments[idx];
    },
    // Interpolated road height at an absolute distance.
    heightAt(dist) {
      const wrapped = ((dist % length) + length) % length;
      const seg = segments[Math.floor(wrapped / SEG_LEN)];
      const pct = (wrapped % SEG_LEN) / SEG_LEN;
      return lerp(seg.y1, seg.y2, pct);
    },
    // True when an offset is on the dirt shortcut at this distance.
    onDirt(dist, offset) {
      const seg = track.segmentAt(dist);
      if (!seg.dirtSide) return false;
      return offset <= shortcut.innerEdge && offset >= shortcut.outerEdge;
    },
    resetItemBoxes() {
      for (const seg of segments) {
        if (seg.itemBoxes) {
          for (const box of seg.itemBoxes) { box.active = true; box.respawnT = 0; }
        }
      }
    },
  };
  return track;
}

// Walk the circuit once to get a recognisable loop outline for the HUD
// minimap. Segment curve is a pseudo-3D bend amount, not a heading: its
// signed sum nearly cancels (left and right bends), which used to squash
// the map into a vertical squiggle. Instead, treat bend magnitude as
// turning in one rotational direction, scaled so the whole lap turns
// exactly 360 degrees, then spread the residual closure error evenly
// along the lap so the outline closes on itself. Each axis is normalised
// to 0..1 so the loop fills the minimap box.
function buildMinimap(segments) {
  const totalBend = segments.reduce((sum, seg) => sum + Math.abs(seg.curve), 0) || 1;
  const turnPerBend = (Math.PI * 2) / totalBend;
  const raw = [];
  let heading = -Math.PI / 2;
  let x = 0;
  let y = 0;
  for (const seg of segments) {
    heading += Math.abs(seg.curve) * turnPerBend;
    x += Math.cos(heading);
    y += Math.sin(heading);
    raw.push({ x, y, index: seg.index });
  }
  const endX = x;
  const endY = y;
  raw.forEach((p, i) => {
    const f = (i + 1) / raw.length;
    p.x -= endX * f;
    p.y -= endY * f;
  });
  const points = raw.filter((p) => p.index % 4 === 0);
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const p of points) {
    minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
    minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y);
  }
  const spanX = (maxX - minX) || 1;
  const spanY = (maxY - minY) || 1;
  for (const p of points) {
    p.x = (p.x - minX) / spanX;
    p.y = (p.y - minY) / spanY;
  }
  return points;
}

// Screen position of a point on the minimap for an absolute race distance.
export function minimapPoint(track, dist) {
  const pts = track.minimap;
  const wrapped = ((dist % track.length) + track.length) % track.length;
  const frac = wrapped / track.length;
  const f = frac * pts.length;
  const a = pts[Math.floor(f) % pts.length];
  const b = pts[(Math.floor(f) + 1) % pts.length];
  const t = f - Math.floor(f);
  return { x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t) };
}

export { clamp, lerp };
