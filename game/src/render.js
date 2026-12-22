// render.js — all drawing for Lantern Loop Grand Prix.
// Pseudo-3D segment projection for the road, procedural sprites for the
// festival scenery and karts (no image assets), and a canvas HUD with
// position, lap counter, minimap, standings, item slot and speedometer.
// main.js owns state; this module only reads it and paints a frame.

import {
  SEG_LEN, ROAD_W, CAM_DEPTH, DRAW_DIST, minimapPoint, clamp, lerp, mulberry32,
} from './track.js';
import { ordinal } from './karts.js';
import { ITEM_DEFS } from './items.js';

export const VIEW_W = 1280;
export const VIEW_H = 720;

const FONT_DISPLAY = '"Arial Black", Arial, sans-serif';
const FONT_BODY = 'Arial, sans-serif';

// Night-festival palette: indigo sky, teal ground, crimson and gold trim.
const PAL = {
  skyTop: '#0b1035', skyMid: '#1d1b4e', skyGlow: '#5a2a63',
  mountainFar: '#232257', mountainNear: '#171640',
  river: '#0e5a66', riverLight: '#17a2b8',
  groundA: '#123a3a', groundB: '#0e2f33',
  roadA: '#33375c', roadB: '#2c3050',
  rumbleA: '#d7263d', rumbleB: '#f4ead8',
  lane: '#ffd23f', dirtA: '#6b4a2f', dirtB: '#5d3f28',
  fog: '24,22,64',
  panel: 'rgba(10,12,38,0.72)', panelEdge: 'rgba(255,210,63,0.55)',
  ink: '#0d0d1a',
};

function rr(ctx, x, y, w, h, r) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

function poly(ctx, x1, y1, x2, y2, x3, y3, x4, y4, color) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.lineTo(x3, y3); ctx.lineTo(x4, y4);
  ctx.closePath();
  ctx.fill();
}

function outlinedText(ctx, text, x, y, font, fill, align) {
  ctx.font = font;
  ctx.textAlign = align || 'center';
  ctx.textBaseline = 'middle';
  const px = /([0-9.]+)px/.exec(font);
  const size = px ? parseFloat(px[1]) : 16;
  ctx.lineWidth = clamp(size / 8, 2, 9);
  ctx.lineJoin = 'round';
  ctx.strokeStyle = 'rgba(8,8,28,0.85)';
  ctx.strokeText(text, x, y);
  ctx.fillStyle = fill;
  ctx.fillText(text, x, y);
}

export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d');
  const starRng = mulberry32(777);
  const stars = Array.from({ length: 170 }, () => ({
    x: starRng() * VIEW_W, y: starRng() * 330,
    r: 0.7 + starRng() * 1.7, tw: starRng() * 6.28,
  }));
  const mountainRng = mulberry32(4242);
  const peaksFar = Array.from({ length: 26 }, () => 60 + mountainRng() * 130);
  const peaksNear = Array.from({ length: 20 }, () => 30 + mountainRng() * 85);

  // ------------------------------------------------------------- sky ----
  function drawSky(state) {
    const g = ctx.createLinearGradient(0, 0, 0, 420);
    g.addColorStop(0, PAL.skyTop);
    g.addColorStop(0.55, PAL.skyMid);
    g.addColorStop(0.85, PAL.skyGlow);
    g.addColorStop(1, '#7a3b5e');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, VIEW_W, VIEW_H);
    // Stars with a gentle twinkle.
    for (const s of stars) {
      const a = 0.45 + 0.4 * Math.sin(state.time * 1.7 + s.tw);
      ctx.fillStyle = 'rgba(255,246,214,' + a.toFixed(3) + ')';
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.r, 0, 6.29);
      ctx.fill();
    }
    // Crescent moon with a halo, top right.
    const mx = 1095, my = 92;
    const halo = ctx.createRadialGradient(mx, my, 8, mx, my, 105);
    halo.addColorStop(0, 'rgba(255,238,190,0.5)');
    halo.addColorStop(1, 'rgba(255,238,190,0)');
    ctx.fillStyle = halo;
    ctx.fillRect(mx - 110, my - 110, 220, 220);
    ctx.fillStyle = '#ffefc2';
    ctx.beginPath(); ctx.arc(mx, my, 40, 0, 6.29); ctx.fill();
    ctx.fillStyle = PAL.skyTop;
    ctx.beginPath(); ctx.arc(mx + 19, my - 9, 35, 0, 6.29); ctx.fill();
    // Distant festival fireworks dots over the river bend.
    drawFireworks(state.time);
    // Mountain silhouettes, two parallax layers.
    drawMountains(peaksFar, 392, state.skyOffset * 0.35, PAL.mountainFar);
    drawMountains(peaksNear, 404, state.skyOffset * 0.7, PAL.mountainNear);
    // Teal river band at the horizon with lantern reflections.
    ctx.fillStyle = PAL.river;
    ctx.fillRect(0, 396, VIEW_W, 26);
    ctx.fillStyle = PAL.riverLight;
    const shimmer = mulberry32(99);
    for (let i = 0; i < 46; i++) {
      const x = (shimmer() * VIEW_W + state.skyOffset * 1.4) % VIEW_W;
      const y = 400 + shimmer() * 18;
      ctx.globalAlpha = 0.25 + 0.35 * Math.abs(Math.sin(state.time * 2 + i));
      ctx.fillRect(x, y, 14 + shimmer() * 26, 2.4);
    }
    ctx.globalAlpha = 1;
    ctx.fillStyle = PAL.groundB;
    ctx.fillRect(0, 420, VIEW_W, VIEW_H - 420);
  }

  function drawFireworks(time) {
    const bursts = [
      { x: 240, y: 130, hue: '#ffd23f', phase: 0 },
      { x: 620, y: 88, hue: '#ff7eb6', phase: 2.1 },
      { x: 920, y: 160, hue: '#7fd4ff', phase: 4.0 },
    ];
    for (const b of bursts) {
      const cycle = (time * 0.28 + b.phase) % 3;
      if (cycle > 1.4) continue;
      const t = cycle / 1.4;
      const radius = 14 + t * 74;
      ctx.globalAlpha = (1 - t) * 0.85;
      ctx.strokeStyle = b.hue;
      ctx.lineWidth = 2.4;
      for (let i = 0; i < 14; i++) {
        const a = (i / 14) * 6.283;
        ctx.beginPath();
        ctx.moveTo(b.x + Math.cos(a) * radius * 0.55, b.y + Math.sin(a) * radius * 0.55);
        ctx.lineTo(b.x + Math.cos(a) * radius, b.y + Math.sin(a) * radius);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }
  }

  function drawMountains(peaks, baseY, offset, color) {
    const step = 150;
    const span = peaks.length * step;
    let start = -((offset % span) + span) % span;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(-step, baseY);
    for (let x = start - step; x < VIEW_W + step; x += step) {
      const i = Math.round((x - start) / step);
      const peak = peaks[((i % peaks.length) + peaks.length) % peaks.length];
      ctx.lineTo(x + step / 2, baseY - peak);
      ctx.lineTo(x + step, baseY);
    }
    ctx.lineTo(VIEW_W + step, baseY);
    ctx.closePath();
    ctx.fill();
  }

  // ------------------------------------------------------------ road ----
  function project(p, camX, camY, camDist, worldY, worldZ) {
    const camZ = worldZ - camDist;
    p.scale = CAM_DEPTH / Math.max(camZ, 1);
    p.x = VIEW_W / 2 + p.scale * (0 - camX) * (VIEW_W / 2);
    p.y = VIEW_H / 2 - p.scale * (worldY - camY) * (VIEW_H / 2);
    p.w = p.scale * ROAD_W * (VIEW_W / 2);
    p.camZ = camZ;
  }

  function drawSegment(seg, track) {
    const { p1, p2 } = seg;
    const alt = seg.alt;
    // Ground strip.
    ctx.fillStyle = alt ? PAL.groundA : PAL.groundB;
    ctx.fillRect(0, p2.y, VIEW_W, p1.y - p2.y);
    // Dirt shortcut shoulder on the inside of the hairpin.
    if (seg.dirtSide) {
      const s = track.shortcut;
      poly(ctx,
        p1.x + s.outerEdge * p1.w, p1.y, p1.x + s.innerEdge * p1.w, p1.y,
        p2.x + s.innerEdge * p2.w, p2.y, p2.x + s.outerEdge * p2.w, p2.y,
        alt ? PAL.dirtA : PAL.dirtB);
      // Tire tracks in the dirt.
      const mid = (s.innerEdge + s.outerEdge) / 2;
      ctx.strokeStyle = 'rgba(40,26,14,0.55)';
      ctx.lineWidth = Math.max(1, p1.w * 0.045);
      ctx.beginPath();
      ctx.moveTo(p1.x + (mid - 0.22) * p1.w, p1.y);
      ctx.lineTo(p2.x + (mid - 0.22) * p2.w, p2.y);
      ctx.moveTo(p1.x + (mid + 0.22) * p1.w, p1.y);
      ctx.lineTo(p2.x + (mid + 0.22) * p2.w, p2.y);
      ctx.stroke();
    }
    // Rumble strips, crimson and cream.
    const r1 = p1.w * 0.14, r2 = p2.w * 0.14;
    const rumble = alt ? PAL.rumbleA : PAL.rumbleB;
    poly(ctx, p1.x - p1.w - r1, p1.y, p1.x - p1.w, p1.y, p2.x - p2.w, p2.y, p2.x - p2.w - r2, p2.y, rumble);
    poly(ctx, p1.x + p1.w, p1.y, p1.x + p1.w + r1, p1.y, p2.x + p2.w + r2, p2.y, p2.x + p2.w, p2.y, rumble);
    // Asphalt.
    poly(ctx, p1.x - p1.w, p1.y, p1.x + p1.w, p1.y, p2.x + p2.w, p2.y, p2.x - p2.w, p2.y,
      alt ? PAL.roadA : PAL.roadB);
    // Gold lane dashes.
    if (alt) {
      const lw1 = p1.w * 0.022, lw2 = p2.w * 0.022;
      for (const laneX of [-0.34, 0.34]) {
        poly(ctx,
          p1.x + laneX * p1.w - lw1, p1.y, p1.x + laneX * p1.w + lw1, p1.y,
          p2.x + laneX * p2.w + lw2, p2.y, p2.x + laneX * p2.w - lw2, p2.y,
          'rgba(255,210,63,0.75)');
      }
    }
    // Start/finish checkers across the line.
    if (seg.index === 0 || seg.index === track.segments.length - 1) {
      const rows = 2, cols = 10;
      for (let rI = 0; rI < rows; rI++) {
        const tA = rI / rows, tB = (rI + 1) / rows;
        const yA = lerp(p1.y, p2.y, tA), yB = lerp(p1.y, p2.y, tB);
        const xA = lerp(p1.x, p2.x, tA), xB = lerp(p1.x, p2.x, tB);
        const wA = lerp(p1.w, p2.w, tA), wB = lerp(p1.w, p2.w, tB);
        for (let c = 0; c < cols; c++) {
          const o1 = -1 + (c / cols) * 2, o2 = -1 + ((c + 1) / cols) * 2;
          poly(ctx, xA + o1 * wA, yA, xA + o2 * wA, yA, xB + o2 * wB, yB, xB + o1 * wB, yB,
            (rI + c) % 2 ? '#14141f' : '#f4ead8');
        }
      }
    }
    // Boost pads: glowing gold chevrons.
    if (seg.boostPads) {
      for (const padOffset of seg.boostPads) {
        const pw1 = p1.w * 0.3, pw2 = p2.w * 0.3;
        poly(ctx,
          p1.x + padOffset * p1.w - pw1, p1.y, p1.x + padOffset * p1.w + pw1, p1.y,
          p2.x + padOffset * p2.w + pw2, p2.y, p2.x + padOffset * p2.w - pw2, p2.y,
          'rgba(255,150,30,0.85)');
        ctx.fillStyle = 'rgba(255,240,190,0.95)';
        const cx1 = p1.x + padOffset * p1.w, cx2 = p2.x + padOffset * p2.w;
        ctx.beginPath();
        ctx.moveTo(cx1 - pw1 * 0.55, p1.y);
        ctx.lineTo(cx1, lerp(p1.y, p2.y, 0.55));
        ctx.lineTo(cx1 + pw1 * 0.55, p1.y);
        ctx.lineTo(cx2 + pw2 * 0.55, p2.y);
        ctx.lineTo(cx2, lerp(p2.y, p1.y, 0.45));
        ctx.lineTo(cx2 - pw2 * 0.55, p2.y);
        ctx.closePath();
        ctx.fill();
      }
    }
    // Distance fog into the indigo night.
    if (seg.fog > 0.01) {
      ctx.fillStyle = 'rgba(' + PAL.fog + ',' + seg.fog.toFixed(3) + ')';
      ctx.fillRect(0, p2.y, VIEW_W, p1.y - p2.y);
    }
  }

  // --------------------------------------------------------- sprites ----
  // Screen placement for something standing on a segment at a lateral
  // offset, interpolated within the segment. Returns null if off-frame.
  function placeOnSegment(seg, offset, pct) {
    const scale = lerp(seg.p1.scale, seg.p2.scale, pct);
    const w = lerp(seg.p1.w, seg.p2.w, pct);
    return {
      x: lerp(seg.p1.x, seg.p2.x, pct) + offset * w,
      y: lerp(seg.p1.y, seg.p2.y, pct),
      w,
      scale,
      clip: seg.clip,
    };
  }

  function withClip(clipY, draw) {
    if (clipY >= VIEW_H) { draw(); return; }
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, VIEW_W, Math.max(clipY, 0));
    ctx.clip();
    draw();
    ctx.restore();
  }

  function lanternGlow(x, y, r, color, alpha) {
    const g = ctx.createRadialGradient(x, y, 1, x, y, r);
    g.addColorStop(0, color);
    g.addColorStop(1, 'rgba(255,160,60,0)');
    ctx.globalAlpha = alpha;
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, 6.29);
    ctx.fill();
    ctx.globalAlpha = 1;
  }

  // One paper lantern: ribbed oval, cap and tassel, warm core.
  function drawLantern(x, y, size, color) {
    lanternGlow(x, y, size * 2.1, 'rgba(255,170,70,0.55)', 0.8);
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.ellipse(x, y, size * 0.62, size * 0.78, 0, 0, 6.29);
    ctx.fill();
    ctx.strokeStyle = 'rgba(90,20,20,0.45)';
    ctx.lineWidth = Math.max(1, size * 0.07);
    for (const f of [-0.38, 0, 0.38]) {
      ctx.beginPath();
      ctx.ellipse(x, y, Math.abs(size * f) + size * 0.08, size * 0.78, 0, 0, 6.29);
      ctx.stroke();
    }
    ctx.fillStyle = '#ffd23f';
    ctx.fillRect(x - size * 0.3, y - size * 0.92, size * 0.6, size * 0.18);
    ctx.fillRect(x - size * 0.3, y + size * 0.74, size * 0.6, size * 0.18);
    ctx.strokeStyle = '#ffd23f';
    ctx.lineWidth = Math.max(1, size * 0.09);
    ctx.beginPath();
    ctx.moveTo(x, y + size * 0.92);
    ctx.lineTo(x, y + size * 1.35);
    ctx.stroke();
  }

  const LANTERN_COLORS = ['#e63b2e', '#ffb703', '#ff7eb6', '#ff8c42'];

  function drawSprite(state, seg, sprite) {
    const at = placeOnSegment(seg, sprite.offset, 0);
    if (at.y < 300 && sprite.type !== 'pagoda') return;
    const unit = at.scale * (VIEW_H / 2); // pixels per world unit (height)
    const alpha = 1 - seg.fog * 0.8;
    ctx.globalAlpha = Math.max(alpha, 0);
    withClip(at.clip, () => {
      if (sprite.type === 'lanternPole') {
        const h = 1500 * unit;
        if (h < 6) return;
        ctx.strokeStyle = '#3a2418';
        ctx.lineWidth = Math.max(2, h * 0.035);
        ctx.beginPath();
        ctx.moveTo(at.x, at.y);
        ctx.lineTo(at.x, at.y - h);
        const inward = sprite.offset < 0 ? 1 : -1;
        ctx.lineTo(at.x + inward * h * 0.22, at.y - h);
        ctx.stroke();
        drawLantern(at.x + inward * h * 0.22, at.y - h + h * 0.13,
          h * 0.13, LANTERN_COLORS[sprite.variant % 4]);
      } else if (sprite.type === 'lanternString') {
        // Two poles and a sagging string of lanterns over the road.
        const h = 1950 * unit;
        if (h < 8) return;
        const leftX = at.x - 1.45 * at.w;
        const rightX = at.x + 1.45 * at.w;
        ctx.strokeStyle = '#3a2418';
        ctx.lineWidth = Math.max(2, h * 0.03);
        for (const px of [leftX, rightX]) {
          ctx.beginPath();
          ctx.moveTo(px, at.y);
          ctx.lineTo(px, at.y - h);
          ctx.stroke();
        }
        const sag = h * 0.16;
        ctx.strokeStyle = 'rgba(20,14,30,0.9)';
        ctx.lineWidth = Math.max(1, h * 0.012);
        ctx.beginPath();
        ctx.moveTo(leftX, at.y - h);
        ctx.quadraticCurveTo(at.x, at.y - h + sag * 2, rightX, at.y - h);
        ctx.stroke();
        for (let i = 0; i < 7; i++) {
          const t = (i + 0.5) / 7;
          const lx = lerp(leftX, rightX, t);
          const ly = at.y - h + sag * 2 * (1 - Math.pow(2 * t - 1, 2)) + h * 0.09;
          drawLantern(lx, ly, h * 0.085, LANTERN_COLORS[(i + sprite.variant) % 4]);
        }
      } else if (sprite.type === 'pine') {
        const h = 1750 * unit * sprite.scale;
        if (h < 8) return;
        ctx.fillStyle = '#2c1c12';
        ctx.fillRect(at.x - h * 0.03, at.y - h * 0.3, h * 0.06, h * 0.3);
        ctx.fillStyle = sprite.variant % 2 ? '#0d3b34' : '#0a322e';
        for (let tier = 0; tier < 3; tier++) {
          const tw = h * (0.52 - tier * 0.13);
          const ty = at.y - h * (0.22 + tier * 0.26);
          ctx.beginPath();
          ctx.moveTo(at.x - tw / 2, ty);
          ctx.lineTo(at.x + tw / 2, ty);
          ctx.lineTo(at.x, ty - h * 0.34);
          ctx.closePath();
          ctx.fill();
        }
      } else if (sprite.type === 'stall') {
        const w = 1250 * unit * sprite.scale;
        const h = 950 * unit * sprite.scale;
        if (h < 8) return;
        ctx.fillStyle = '#4a2c1a';
        ctx.fillRect(at.x - w / 2, at.y - h * 0.62, w, h * 0.62);
        ctx.fillStyle = ['#d7263d', '#ffb703', '#12b5a5', '#ff7eb6'][sprite.variant % 4];
        ctx.beginPath();
        ctx.moveTo(at.x - w * 0.62, at.y - h * 0.62);
        ctx.lineTo(at.x + w * 0.62, at.y - h * 0.62);
        ctx.lineTo(at.x + w * 0.4, at.y - h);
        ctx.lineTo(at.x - w * 0.4, at.y - h);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = 'rgba(255,214,140,0.95)';
        ctx.fillRect(at.x - w * 0.38, at.y - h * 0.5, w * 0.76, h * 0.3);
        drawLantern(at.x - w * 0.5, at.y - h * 0.5, h * 0.11, '#e63b2e');
        drawLantern(at.x + w * 0.5, at.y - h * 0.5, h * 0.11, '#ffb703');
      } else if (sprite.type === 'rockLantern') {
        const h = 640 * unit * sprite.scale;
        if (h < 6) return;
        ctx.fillStyle = '#3d415e';
        ctx.beginPath();
        ctx.moveTo(at.x - h * 0.3, at.y);
        ctx.lineTo(at.x - h * 0.16, at.y - h * 0.55);
        ctx.lineTo(at.x + h * 0.16, at.y - h * 0.55);
        ctx.lineTo(at.x + h * 0.3, at.y);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = '#2c2f47';
        ctx.fillRect(at.x - h * 0.34, at.y - h * 0.72, h * 0.68, h * 0.18);
        lanternGlow(at.x, at.y - h * 0.42, h * 0.55, 'rgba(255,190,90,0.7)', 0.9);
        ctx.fillStyle = '#ffe3a3';
        ctx.fillRect(at.x - h * 0.11, at.y - h * 0.52, h * 0.22, h * 0.2);
      } else if (sprite.type === 'pagoda') {
        const h = 5400 * unit * sprite.scale;
        if (h < 20) return;
        const tiers = 5;
        for (let i = 0; i < tiers; i++) {
          const f = i / tiers;
          const tw = h * 0.42 * (1 - f * 0.55);
          const ty = at.y - h * (f * 0.82);
          const th = h * 0.17;
          ctx.fillStyle = i % 2 ? '#5e2430' : '#6e2b38';
          ctx.fillRect(at.x - tw * 0.34, ty - th, tw * 0.68, th);
          ctx.fillStyle = 'rgba(255,214,140,0.95)';
          for (let win = -1; win <= 1; win++) {
            ctx.fillRect(at.x + win * tw * 0.2 - tw * 0.05, ty - th * 0.72, tw * 0.1, th * 0.42);
          }
          ctx.fillStyle = '#1d1b3e';
          ctx.beginPath();
          ctx.moveTo(at.x - tw / 2, ty - th);
          ctx.quadraticCurveTo(at.x, ty - th * 1.55, at.x + tw / 2, ty - th);
          ctx.lineTo(at.x + tw * 0.36, ty - th * 1.22);
          ctx.lineTo(at.x - tw * 0.36, ty - th * 1.22);
          ctx.closePath();
          ctx.fill();
        }
        drawLantern(at.x, at.y - h * 0.98, h * 0.035, '#ffb703');
      } else if (sprite.type === 'sign' || sprite.type === 'shortcutSign') {
        const h = 900 * unit;
        if (h < 8) return;
        ctx.strokeStyle = '#3a2418';
        ctx.lineWidth = Math.max(2, h * 0.045);
        ctx.beginPath();
        ctx.moveTo(at.x, at.y);
        ctx.lineTo(at.x, at.y - h * 0.72);
        ctx.stroke();
        const bw = h * 0.95, bh = h * 0.42;
        ctx.fillStyle = sprite.type === 'shortcutSign' ? '#7a4a21' : '#f4ead8';
        rr(ctx, at.x - bw / 2, at.y - h * 0.72 - bh, bw, bh, h * 0.06);
        ctx.fill();
        ctx.strokeStyle = '#d7263d';
        ctx.lineWidth = Math.max(2, h * 0.04);
        rr(ctx, at.x - bw / 2, at.y - h * 0.72 - bh, bw, bh, h * 0.06);
        ctx.stroke();
        if (sprite.type === 'shortcutSign') {
          ctx.fillStyle = '#ffe9b8';
          ctx.font = '900 ' + Math.round(h * 0.2) + 'px ' + FONT_BODY;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText('DIRT CUT', at.x, at.y - h * 0.72 - bh * 0.62);
          ctx.font = '900 ' + Math.round(h * 0.26) + 'px ' + FONT_BODY;
          ctx.fillText('<--', at.x, at.y - h * 0.72 - bh * 0.24);
        } else {
          ctx.fillStyle = '#d7263d';
          const dir = sprite.variant;
          for (let i = 0; i < 2; i++) {
            const cx = at.x + dir * (i - 0.5) * bw * 0.34;
            ctx.beginPath();
            ctx.moveTo(cx - dir * bw * 0.1, at.y - h * 0.72 - bh * 0.78);
            ctx.lineTo(cx + dir * bw * 0.14, at.y - h * 0.72 - bh * 0.5);
            ctx.lineTo(cx - dir * bw * 0.1, at.y - h * 0.72 - bh * 0.22);
            ctx.lineTo(cx - dir * bw * 0.02, at.y - h * 0.72 - bh * 0.5);
            ctx.closePath();
            ctx.fill();
          }
        }
      }
    });
    ctx.globalAlpha = 1;
  }

  // Start/finish gantry: red pillars, checkered banner, hanging lanterns.
  function drawGantry(state, seg) {
    const at = placeOnSegment(seg, 0, 0);
    const unit = at.scale * (VIEW_H / 2);
    const h = 2150 * unit;
    if (h < 14) return;
    ctx.globalAlpha = Math.max(1 - seg.fog * 0.8, 0);
    withClip(at.clip, () => {
      const leftX = at.x - 1.3 * at.w;
      const rightX = at.x + 1.3 * at.w;
      const pillarW = Math.max(3, at.w * 0.09);
      for (const px of [leftX, rightX]) {
        ctx.fillStyle = '#b51f33';
        ctx.fillRect(px - pillarW / 2, at.y - h, pillarW, h);
        ctx.fillStyle = '#ffd23f';
        ctx.fillRect(px - pillarW / 2, at.y - h, pillarW, h * 0.05);
        ctx.fillRect(px - pillarW * 0.8, at.y - h * 0.06, pillarW * 1.6, h * 0.06);
        drawLantern(px, at.y - h * 0.82, h * 0.055, '#e63b2e');
      }
      // Crossbeam with checkered banner.
      const beamH = h * 0.2;
      ctx.fillStyle = '#8f1830';
      ctx.fillRect(leftX - pillarW, at.y - h - beamH * 0.4, (rightX - leftX) + pillarW * 2, beamH * 0.45);
      const bannerY = at.y - h + beamH * 0.08;
      const cols = 16;
      const bw = (rightX - leftX) / cols;
      for (let c = 0; c < cols; c++) {
        for (let rI = 0; rI < 2; rI++) {
          ctx.fillStyle = (c + rI) % 2 ? '#14141f' : '#f4ead8';
          ctx.fillRect(leftX + c * bw, bannerY + rI * beamH * 0.42, bw + 1, beamH * 0.42);
        }
      }
      ctx.fillStyle = '#ffd23f';
      ctx.fillRect(leftX, bannerY + beamH * 0.84, rightX - leftX, beamH * 0.1);
      if (h > 90) {
        outlinedText(ctx, 'LANTERN LOOP', at.x, at.y - h - beamH * 0.18,
          '900 ' + Math.round(beamH * 0.52) + 'px ' + FONT_DISPLAY, '#ffe9b8');
      }
      for (let i = 0; i < 5; i++) {
        const t = (i + 0.5) / 5;
        drawLantern(lerp(leftX, rightX, t), bannerY + beamH * 1.25, h * 0.045,
          LANTERN_COLORS[i % 4]);
      }
    });
    ctx.globalAlpha = 1;
  }

  function drawItemBox(state, seg, box) {
    const at = placeOnSegment(seg, box.offset, 0.5);
    const unit = at.scale * (VIEW_H / 2);
    const size = 385 * unit;
    if (size < 5) return;
    const bob = Math.sin(state.time * 3.2 + seg.index) * size * 0.12;
    const cy = at.y - size * 0.95 + bob;
    ctx.globalAlpha = Math.max(1 - seg.fog * 0.8, 0);
    withClip(at.clip, () => {
      ctx.fillStyle = 'rgba(0,0,0,0.35)';
      ctx.beginPath();
      ctx.ellipse(at.x, at.y, size * 0.42, size * 0.13, 0, 0, 6.29);
      ctx.fill();
      lanternGlow(at.x, cy, size * 1.25, 'rgba(255,190,70,0.65)', 0.95);
      // Rotating golden crate with a star face.
      const squash = 0.72 + 0.28 * Math.abs(Math.cos(state.time * 2.4 + seg.index));
      ctx.save();
      ctx.translate(at.x, cy);
      ctx.scale(squash, 1);
      const grad = ctx.createLinearGradient(0, -size / 2, 0, size / 2);
      grad.addColorStop(0, '#ffe27a');
      grad.addColorStop(0.55, '#ffb703');
      grad.addColorStop(1, '#f08c00');
      ctx.fillStyle = grad;
      rr(ctx, -size / 2, -size / 2, size, size, size * 0.16);
      ctx.fill();
      ctx.strokeStyle = '#8a4d00';
      ctx.lineWidth = Math.max(2, size * 0.06);
      rr(ctx, -size / 2, -size / 2, size, size, size * 0.16);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(138,77,0,0.7)';
      ctx.lineWidth = Math.max(1.5, size * 0.045);
      ctx.beginPath();
      ctx.moveTo(-size / 2, 0); ctx.lineTo(size / 2, 0);
      ctx.moveTo(0, -size / 2); ctx.lineTo(0, size / 2);
      ctx.stroke();
      drawStar(0, 0, size * 0.3, '#fff6d8', '#d7263d');
      ctx.restore();
    });
    ctx.globalAlpha = 1;
  }

  function drawStar(x, y, r, fill, edge) {
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const rad = i % 2 ? r * 0.45 : r;
      const a = -Math.PI / 2 + (i / 10) * 6.283;
      const px = x + Math.cos(a) * rad;
      const py = y + Math.sin(a) * rad;
      if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
    if (edge) {
      ctx.strokeStyle = edge;
      ctx.lineWidth = Math.max(1.5, r * 0.14);
      ctx.stroke();
    }
  }

  function drawInkPuddle(state, seg, hazard, pct) {
    const at = placeOnSegment(seg, hazard.offset, pct);
    const unit = at.scale * (VIEW_H / 2);
    const w = 780 * unit;
    if (w < 6) return;
    ctx.globalAlpha = Math.max(1 - seg.fog * 0.8, 0);
    withClip(at.clip, () => {
      ctx.fillStyle = '#10101e';
      ctx.beginPath();
      ctx.ellipse(at.x, at.y, w * 0.5, w * 0.16, 0, 0, 6.29);
      ctx.fill();
      ctx.beginPath();
      ctx.ellipse(at.x - w * 0.42, at.y + w * 0.03, w * 0.16, w * 0.06, 0, 0, 6.29);
      ctx.ellipse(at.x + w * 0.45, at.y - w * 0.02, w * 0.13, w * 0.05, 0, 0, 6.29);
      ctx.fill();
      ctx.fillStyle = 'rgba(140,170,255,0.5)';
      ctx.beginPath();
      ctx.ellipse(at.x - w * 0.14, at.y - w * 0.04, w * 0.2, w * 0.045, -0.2, 0, 6.29);
      ctx.fill();
    });
    ctx.globalAlpha = 1;
  }

  // ------------------------------------------------------------ karts ---
  // Procedural rear-view kart: chunky wheels, bodywork, spoiler, driver
  // with striped helmet, exhaust flames on boost, bubble/star effects.
  function drawKart(state, kart, x, baseY, w, opts) {
    const h = w * 0.76;
    const time = state.time;
    ctx.save();
    ctx.translate(x, baseY);
    if (kart.spinT > 0) ctx.scale(Math.cos(kart.spinAngle) || 0.08, 1);
    ctx.rotate(clamp(kart.steerLean, -1, 1) * 0.045 + (kart.driftDir ? kart.driftDir * 0.05 : 0));
    // Shadow.
    ctx.fillStyle = 'rgba(0,0,0,0.42)';
    ctx.beginPath();
    ctx.ellipse(0, -h * 0.02, w * 0.52, h * 0.09, 0, 0, 6.29);
    ctx.fill();
    // Star-lantern golden aura behind everything.
    if (kart.starT > 0) {
      lanternGlow(0, -h * 0.45, w * 0.85, 'rgba(255,210,63,0.75)', 0.95);
    }
    // Exhaust flames when boosting (flicker is time-based, seeded by id).
    if (kart.boostT > 0 || kart.starT > 0) {
      const flick = 0.8 + 0.35 * Math.sin(time * 43 + kart.id * 7);
      for (const side of [-1, 1]) {
        const fx = side * w * 0.13;
        const fy = -h * 0.14;
        const len = h * 0.52 * flick;
        const layers = [
          ['rgba(255,110,20,0.9)', 1], ['rgba(255,190,40,0.95)', 0.66],
          ['rgba(255,246,200,1)', 0.38],
        ];
        for (const [color, f] of layers) {
          ctx.fillStyle = color;
          ctx.beginPath();
          ctx.moveTo(fx - w * 0.055 * f, fy);
          ctx.quadraticCurveTo(fx, fy + len * f, fx + w * 0.055 * f, fy);
          ctx.quadraticCurveTo(fx, fy + len * 0.32 * f, fx - w * 0.055 * f, fy);
          ctx.fill();
        }
      }
    }
    // Wheels: big rears, smaller fronts tucked inside.
    const wheel = (wx, wy, ww, wh) => {
      ctx.fillStyle = '#15151f';
      rr(ctx, wx - ww / 2, wy - wh, ww, wh, ww * 0.32);
      ctx.fill();
      ctx.fillStyle = '#2e2e40';
      rr(ctx, wx - ww * 0.32, wy - wh * 0.92, ww * 0.64, wh * 0.84, ww * 0.24);
      ctx.fill();
      ctx.fillStyle = kart.accent;
      ctx.beginPath();
      ctx.arc(wx, wy - wh * 0.5, ww * 0.2, 0, 6.29);
      ctx.fill();
      ctx.fillStyle = '#15151f';
      ctx.beginPath();
      ctx.arc(wx, wy - wh * 0.5, ww * 0.09, 0, 6.29);
      ctx.fill();
    };
    wheel(-w * 0.34, -h * 0.16, w * 0.17, h * 0.3);
    wheel(w * 0.34, -h * 0.16, w * 0.17, h * 0.3);
    wheel(-w * 0.47, 0, w * 0.24, h * 0.44);
    wheel(w * 0.47, 0, w * 0.24, h * 0.44);
    // Side pods and main body shell.
    ctx.fillStyle = shade(kart.body, -28);
    rr(ctx, -w * 0.46, -h * 0.34, w * 0.92, h * 0.3, w * 0.1);
    ctx.fill();
    const bodyGrad = ctx.createLinearGradient(0, -h * 0.62, 0, -h * 0.1);
    bodyGrad.addColorStop(0, shade(kart.body, 34));
    bodyGrad.addColorStop(0.6, kart.body);
    bodyGrad.addColorStop(1, shade(kart.body, -34));
    ctx.fillStyle = bodyGrad;
    ctx.beginPath();
    ctx.moveTo(-w * 0.38, -h * 0.12);
    ctx.quadraticCurveTo(-w * 0.42, -h * 0.5, -w * 0.24, -h * 0.58);
    ctx.lineTo(w * 0.24, -h * 0.58);
    ctx.quadraticCurveTo(w * 0.42, -h * 0.5, w * 0.38, -h * 0.12);
    ctx.quadraticCurveTo(0, -h * 0.02, -w * 0.38, -h * 0.12);
    ctx.fill();
    // Accent stripe and rear panel with racing number.
    ctx.fillStyle = kart.accent;
    ctx.fillRect(-w * 0.07, -h * 0.58, w * 0.14, h * 0.44);
    ctx.fillStyle = 'rgba(10,10,26,0.85)';
    rr(ctx, -w * 0.17, -h * 0.34, w * 0.34, h * 0.2, w * 0.04);
    ctx.fill();
    if (w > 90) {
      ctx.fillStyle = '#fff6d8';
      ctx.font = '900 ' + Math.round(h * 0.17) + 'px ' + FONT_DISPLAY;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(kart.slot + 1), 0, -h * 0.235);
    }
    // Exhaust pipes.
    ctx.fillStyle = '#9aa3b8';
    for (const side of [-1, 1]) {
      rr(ctx, side * w * 0.13 - w * 0.045, -h * 0.2, w * 0.09, h * 0.1, w * 0.03);
      ctx.fill();
      ctx.fillStyle = '#23232f';
      ctx.beginPath();
      ctx.ellipse(side * w * 0.13, -h * 0.115, w * 0.032, h * 0.028, 0, 0, 6.29);
      ctx.fill();
      ctx.fillStyle = '#9aa3b8';
    }
    // Spoiler on twin struts.
    ctx.fillStyle = '#1c1c2c';
    ctx.fillRect(-w * 0.27, -h * 0.72, w * 0.05, h * 0.2);
    ctx.fillRect(w * 0.22, -h * 0.72, w * 0.05, h * 0.2);
    ctx.fillStyle = shade(kart.body, -12);
    rr(ctx, -w * 0.42, -h * 0.84, w * 0.84, h * 0.14, w * 0.05);
    ctx.fill();
    ctx.fillStyle = kart.accent;
    ctx.fillRect(-w * 0.42, -h * 0.84, w * 0.84, h * 0.045);
    // Seat and driver torso.
    ctx.fillStyle = '#23233a';
    rr(ctx, -w * 0.2, -h * 0.66, w * 0.4, h * 0.3, w * 0.08);
    ctx.fill();
    ctx.fillStyle = shade(kart.body, -48);
    rr(ctx, -w * 0.16, -h * 0.78, w * 0.32, h * 0.3, w * 0.1);
    ctx.fill();
    ctx.fillStyle = kart.accent;
    ctx.fillRect(-w * 0.16, -h * 0.56, w * 0.32, h * 0.05);
    // Arms reaching to the wheel.
    ctx.strokeStyle = shade(kart.body, -48);
    ctx.lineWidth = w * 0.075;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-w * 0.15, -h * 0.7);
    ctx.quadraticCurveTo(-w * 0.3, -h * 0.62, -w * 0.26, -h * 0.52);
    ctx.moveTo(w * 0.15, -h * 0.7);
    ctx.quadraticCurveTo(w * 0.3, -h * 0.62, w * 0.26, -h * 0.52);
    ctx.stroke();
    // Helmet with centre stripe and a tiny lantern charm.
    const hy = -h * 0.94;
    const hr = w * 0.145;
    const helmGrad = ctx.createRadialGradient(-hr * 0.35, hy - hr * 0.4, hr * 0.2, 0, hy, hr * 1.15);
    helmGrad.addColorStop(0, shade(kart.helmet, 40));
    helmGrad.addColorStop(1, shade(kart.helmet, -26));
    ctx.fillStyle = helmGrad;
    ctx.beginPath();
    ctx.arc(0, hy, hr, 0, 6.29);
    ctx.fill();
    ctx.save();
    ctx.beginPath();
    ctx.arc(0, hy, hr, 0, 6.29);
    ctx.clip();
    ctx.fillStyle = kart.body;
    ctx.fillRect(-hr * 0.34, hy - hr, hr * 0.68, hr * 2);
    ctx.fillStyle = kart.accent;
    ctx.fillRect(-hr * 0.12, hy - hr, hr * 0.24, hr * 2);
    ctx.fillStyle = 'rgba(255,255,255,0.35)';
    ctx.beginPath();
    ctx.ellipse(-hr * 0.45, hy - hr * 0.45, hr * 0.3, hr * 0.16, -0.6, 0, 6.29);
    ctx.fill();
    ctx.restore();
    drawLantern(hr * 0.95, hy + hr * 0.55, hr * 0.3, '#ffb703');
    // Soap-bubble shield.
    if (kart.shieldT > 0) {
      ctx.strokeStyle = 'rgba(150,230,255,0.9)';
      ctx.lineWidth = Math.max(2, w * 0.012);
      ctx.fillStyle = 'rgba(120,210,255,0.13)';
      ctx.beginPath();
      ctx.arc(0, -h * 0.48, w * 0.62, 0, 6.29);
      ctx.fill();
      ctx.stroke();
      ctx.strokeStyle = 'rgba(255,255,255,0.85)';
      ctx.beginPath();
      ctx.arc(0, -h * 0.48, w * 0.55, -2.4, -1.5);
      ctx.stroke();
    }
    // Spin stars circling the helmet.
    if (kart.spinT > 0) {
      for (let i = 0; i < 3; i++) {
        const a = time * 7 + (i / 3) * 6.283;
        drawStar(Math.cos(a) * w * 0.3, hy - hr * 0.7 + Math.sin(a) * h * 0.06,
          w * 0.055, '#ffd23f', '#b51f33');
      }
    }
    ctx.restore();
    // Name label above rivals (and a YOU marker on the grid).
    if (opts && opts.label && w > (kart.isPlayer ? 40 : 58)) {
      const label = kart.isPlayer ? 'YOU' : kart.name;
      const fontSize = clamp(w * 0.11, 13, 20);
      ctx.font = '900 ' + fontSize + 'px ' + FONT_BODY;
      const tw = ctx.measureText(label).width + 16;
      // On the grid, rival labels sit beside their kart so the four rows
      // do not stack into one another; the player keeps a YOU arrow above.
      const side = (!kart.isPlayer && opts.labelSide) ? opts.labelSide : 0;
      const lx = side ? x + side * (w / 2 + tw / 2 + 7) : x;
      const ly = side ? baseY - h * 0.52 : baseY - h - hr * 2 - 15;
      ctx.fillStyle = kart.isPlayer ? 'rgba(215,38,61,0.92)' : 'rgba(10,12,38,0.78)';
      rr(ctx, lx - tw / 2, ly - fontSize * 0.72, tw, fontSize * 1.45, fontSize * 0.7);
      ctx.fill();
      ctx.strokeStyle = kart.body;
      ctx.lineWidth = 2;
      rr(ctx, lx - tw / 2, ly - fontSize * 0.72, tw, fontSize * 1.45, fontSize * 0.7);
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, lx, ly + 1);
      if (kart.isPlayer) {
        ctx.fillStyle = '#ffd23f';
        ctx.beginPath();
        ctx.moveTo(x - 9, ly + fontSize * 0.85);
        ctx.lineTo(x + 9, ly + fontSize * 0.85);
        ctx.lineTo(x, ly + fontSize * 0.85 + 12);
        ctx.closePath();
        ctx.fill();
      }
    }
  }

  // Lighten/darken a #rrggbb colour by an amount.
  function shade(hex, amt) {
    const n = parseInt(hex.slice(1), 16);
    const r = clamp((n >> 16) + amt, 0, 255);
    const g = clamp(((n >> 8) & 255) + amt, 0, 255);
    const b = clamp((n & 255) + amt, 0, 255);
    return 'rgb(' + r + ',' + g + ',' + b + ')';
  }

  // -------------------------------------------------------- item icons --
  function drawItemIcon(key, x, y, size) {
    ctx.save();
    ctx.translate(x, y);
    if (key === 'pepper') {
      ctx.rotate(0.5);
      ctx.fillStyle = '#e63b2e';
      ctx.beginPath();
      ctx.moveTo(0, -size * 0.34);
      ctx.quadraticCurveTo(size * 0.42, -size * 0.2, size * 0.3, size * 0.18);
      ctx.quadraticCurveTo(size * 0.2, size * 0.48, -size * 0.08, size * 0.52);
      ctx.quadraticCurveTo(size * 0.08, size * 0.2, -size * 0.18, -size * 0.05);
      ctx.quadraticCurveTo(-size * 0.3, -size * 0.3, 0, -size * 0.34);
      ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.45)';
      ctx.beginPath();
      ctx.ellipse(size * 0.08, -size * 0.05, size * 0.09, size * 0.24, 0.35, 0, 6.29);
      ctx.fill();
      ctx.strokeStyle = '#2e9e4f';
      ctx.lineWidth = size * 0.11;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(0, -size * 0.34);
      ctx.quadraticCurveTo(size * 0.05, -size * 0.55, size * 0.24, -size * 0.58);
      ctx.stroke();
      ctx.fillStyle = '#43c94c';
      ctx.beginPath();
      ctx.ellipse(0, -size * 0.36, size * 0.24, size * 0.11, 0, 0, 6.29);
      ctx.fill();
    } else if (key === 'bubble') {
      const g = ctx.createRadialGradient(-size * 0.18, -size * 0.2, size * 0.05, 0, 0, size * 0.52);
      g.addColorStop(0, 'rgba(255,255,255,0.85)');
      g.addColorStop(0.45, 'rgba(150,225,255,0.35)');
      g.addColorStop(1, 'rgba(90,180,255,0.55)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(0, 0, size * 0.5, 0, 6.29);
      ctx.fill();
      ctx.strokeStyle = 'rgba(210,245,255,0.95)';
      ctx.lineWidth = size * 0.045;
      ctx.stroke();
      ctx.strokeStyle = 'rgba(255,255,255,0.95)';
      ctx.lineWidth = size * 0.07;
      ctx.beginPath();
      ctx.arc(0, 0, size * 0.36, -2.5, -1.6);
      ctx.stroke();
      ctx.fillStyle = 'rgba(255,255,255,0.9)';
      ctx.beginPath();
      ctx.arc(size * 0.22, size * 0.26, size * 0.07, 0, 6.29);
      ctx.fill();
    } else if (key === 'ink') {
      ctx.fillStyle = '#14142a';
      ctx.beginPath();
      ctx.ellipse(0, size * 0.3, size * 0.46, size * 0.2, 0, 0, 6.29);
      ctx.fill();
      ctx.beginPath();
      ctx.ellipse(-size * 0.4, size * 0.4, size * 0.15, size * 0.07, 0, 0, 6.29);
      ctx.ellipse(size * 0.42, size * 0.38, size * 0.12, size * 0.06, 0, 0, 6.29);
      ctx.fill();
      // Ink bottle tipping over the puddle.
      ctx.save();
      ctx.translate(size * 0.08, -size * 0.16);
      ctx.rotate(0.85);
      ctx.fillStyle = '#2c2c4a';
      rr(ctx, -size * 0.2, -size * 0.3, size * 0.4, size * 0.52, size * 0.09);
      ctx.fill();
      ctx.fillStyle = '#7fd4ff';
      ctx.fillRect(-size * 0.2, -size * 0.05, size * 0.4, size * 0.16);
      ctx.fillStyle = '#ffd23f';
      ctx.fillRect(-size * 0.11, -size * 0.44, size * 0.22, size * 0.15);
      ctx.restore();
      ctx.fillStyle = 'rgba(140,170,255,0.65)';
      ctx.beginPath();
      ctx.ellipse(-size * 0.15, size * 0.24, size * 0.18, size * 0.05, -0.2, 0, 6.29);
      ctx.fill();
    } else if (key === 'star') {
      lanternGlow(0, 0, size * 0.72, 'rgba(255,210,63,0.8)', 0.95);
      ctx.fillStyle = '#ffb703';
      ctx.beginPath();
      ctx.ellipse(0, 0, size * 0.4, size * 0.5, 0, 0, 6.29);
      ctx.fill();
      ctx.strokeStyle = 'rgba(140,70,0,0.6)';
      ctx.lineWidth = size * 0.035;
      for (const f of [-0.24, 0, 0.24]) {
        ctx.beginPath();
        ctx.ellipse(0, 0, Math.abs(size * f) + size * 0.05, size * 0.5, 0, 0, 6.29);
        ctx.stroke();
      }
      ctx.fillStyle = '#d7263d';
      ctx.fillRect(-size * 0.2, -size * 0.6, size * 0.4, size * 0.12);
      ctx.fillRect(-size * 0.2, size * 0.48, size * 0.4, size * 0.12);
      drawStar(0, 0, size * 0.3, '#fff6d8', '#d7263d');
    }
    ctx.restore();
  }

  // -------------------------------------------------------------- HUD ---
  function panel(x, y, w, h) {
    ctx.shadowBlur = 0;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 0;
    ctx.fillStyle = PAL.panel;
    rr(ctx, x, y, w, h, 16);
    ctx.fill();
    ctx.strokeStyle = PAL.panelEdge;
    ctx.lineWidth = 2;
    rr(ctx, x, y, w, h, 16);
    ctx.stroke();
  }

  function formatTime(seconds) {
    if (!seconds && seconds !== 0) return '--:--.-';
    const m = Math.floor(seconds / 60);
    const s = seconds - m * 60;
    return m + ':' + (s < 10 ? '0' : '') + s.toFixed(1);
  }

  function drawHUD(state) {
    const hud = state.hud;
    ctx.textBaseline = 'middle';
    // Item slot and speedometer only belong to live racing: on the grid
    // they crowd the back rows, and at the finish they fight the standings.
    const showDrivingHud = state.phase === 'racing' || state.phase === 'paused';
    // Position, top left, huge.
    panel(22, 20, 216, 104);
    outlinedText(ctx, ordinal(hud.position), 86, 62, '900 60px ' + FONT_DISPLAY, '#ffd23f');
    outlinedText(ctx, '/ 8', 180, 74, '900 30px ' + FONT_DISPLAY, '#ffffff');
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.font = '700 17px ' + FONT_BODY;
    ctx.textAlign = 'center';
    ctx.fillText(hud.gapText || '', 130, 108);
    // Lap + timer, top right.
    panel(1018, 20, 240, 104);
    outlinedText(ctx, 'LAP ' + hud.lap + '/' + hud.totalLaps, 1138, 50,
      '900 42px ' + FONT_DISPLAY, '#ffffff');
    ctx.fillStyle = '#ffe9b8';
    ctx.font = '700 25px ' + FONT_BODY;
    ctx.textAlign = 'center';
    ctx.fillText(formatTime(hud.raceTime), 1138, 88);
    if (hud.bestLap) {
      ctx.fillStyle = 'rgba(255,255,255,0.75)';
      ctx.font = '700 15px ' + FONT_BODY;
      ctx.fillText('BEST ' + formatTime(hud.bestLap), 1138, 112);
    }
    drawMinimap(state);
    drawStandingsMini(state);
    if (showDrivingHud) {
    // Item slot, bottom left.
    const slotX = 26, slotY = 566, slotS = 122;
    panel(slotX, slotY, slotS, slotS);
    if (hud.item) {
      const pulse = 1 + 0.05 * Math.sin(state.time * 5);
      drawItemIcon(hud.item, slotX + slotS / 2, slotY + 52, 78 * pulse);
      ctx.fillStyle = '#ffffff';
      ctx.font = '900 19px ' + FONT_BODY;
      ctx.textAlign = 'center';
      ctx.fillText(ITEM_DEFS[hud.item].short, slotX + slotS / 2, slotY + 104);
    } else {
      ctx.strokeStyle = 'rgba(255,255,255,0.35)';
      ctx.lineWidth = 3;
      ctx.setLineDash([8, 7]);
      rr(ctx, slotX + 16, slotY + 14, slotS - 32, slotS - 44, 12);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = 'rgba(255,255,255,0.6)';
      ctx.font = '700 17px ' + FONT_BODY;
      ctx.textAlign = 'center';
      ctx.fillText('NO ITEM', slotX + slotS / 2, slotY + 104);
    }
    ctx.fillStyle = 'rgba(255,233,184,0.9)';
    ctx.font = '700 16px ' + FONT_BODY;
    ctx.textAlign = 'center';
    ctx.fillText('SPACE = USE', slotX + slotS / 2, slotY + slotS + 18);
    // Drift charge bar above the item slot.
    if (hud.driftFrac > 0.02) {
      const bw = 190;
      panel(slotX, slotY - 50, bw, 40);
      ctx.fillStyle = '#ffffff';
      ctx.font = '900 14px ' + FONT_BODY;
      ctx.textAlign = 'left';
      ctx.fillText('DRIFT', slotX + 12, slotY - 39);
      ctx.fillStyle = 'rgba(255,255,255,0.18)';
      rr(ctx, slotX + 66, slotY - 46, bw - 78, 14, 7);
      ctx.fill();
      ctx.fillStyle = hud.driftFrac >= 1 ? '#ffd23f' : hud.driftFrac > 0.55 ? '#ff8c42' : '#7fd4ff';
      rr(ctx, slotX + 66, slotY - 46, (bw - 78) * clamp(hud.driftFrac, 0, 1), 14, 7);
      ctx.fill();
    }
    // Speedometer, bottom right.
    panel(1036, 576, 222, 112);
    if (hud.boosting) {
      outlinedText(ctx, 'BOOST!', 1147, 598, '900 23px ' + FONT_DISPLAY, '#ff8c42');
    }
    outlinedText(ctx, String(Math.round(hud.speedKmh)), 1118, 642,
      '900 56px ' + FONT_DISPLAY, hud.boosting ? '#ffb703' : '#ffffff');
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.font = '700 19px ' + FONT_BODY;
    ctx.textAlign = 'left';
    ctx.fillText('km/h', 1182, 654);
    // Speed arc, kept inside the panel.
    ctx.strokeStyle = 'rgba(255,255,255,0.2)';
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.arc(1147, 650, 66, Math.PI * 0.98, Math.PI * 2.02);
    ctx.stroke();
    ctx.strokeStyle = hud.boosting ? '#ff8c42' : '#ffd23f';
    ctx.beginPath();
    ctx.arc(1147, 650, 66, Math.PI * 0.98,
      Math.PI * 0.98 + Math.PI * 1.04 * clamp(hud.speedFrac, 0, 1));
    ctx.stroke();
    } // showDrivingHud
    // Centre banner (lap calls, item calls, final lap...).
    if (hud.banner) {
      const b = hud.banner;
      const scaleIn = clamp(b.age * 5, 0, 1);
      const alpha = b.age > b.duration - 0.4 ? clamp((b.duration - b.age) / 0.4, 0, 1) : 1;
      ctx.globalAlpha = alpha;
      ctx.save();
      ctx.translate(VIEW_W / 2, 182);
      ctx.scale(0.7 + 0.3 * scaleIn, 0.7 + 0.3 * scaleIn);
      ctx.font = '900 44px ' + FONT_DISPLAY;
      const textW = ctx.measureText(b.text).width;
      ctx.font = '700 23px ' + FONT_BODY;
      const subW = b.sub ? ctx.measureText(b.sub).width : 0;
      const bw = Math.max(textW, subW) + 64;
      const bh = b.sub ? 104 : 72;
      panel(-bw / 2, -bh / 2, bw, bh);
      outlinedText(ctx, b.text, 0, b.sub ? -20 : 0,
        '900 44px ' + FONT_DISPLAY, b.color || '#ffd23f');
      if (b.sub) {
        outlinedText(ctx, b.sub, 0, 30, '700 23px ' + FONT_BODY, '#ffffff');
      }
      ctx.restore();
      ctx.globalAlpha = 1;
    }
    // Countdown lights.
    if (hud.countdown) {
      const cd = hud.countdown;
      panel(VIEW_W / 2 - 170, 96, 340, 178);
      for (let i = 0; i < 3; i++) {
        const lit = cd.go || i < cd.lights;
        const cx = VIEW_W / 2 + (i - 1) * 84;
        if (lit) lanternGlow(cx, 152, 52, cd.go ? 'rgba(80,255,140,0.7)' : 'rgba(255,60,60,0.7)', 0.9);
        ctx.fillStyle = lit ? (cd.go ? '#3ddc68' : '#e63b2e') : '#33334d';
        ctx.beginPath();
        ctx.arc(cx, 152, 30, 0, 6.29);
        ctx.fill();
        ctx.strokeStyle = 'rgba(255,255,255,0.5)';
        ctx.lineWidth = 3;
        ctx.stroke();
      }
      outlinedText(ctx, cd.go ? 'GO!' : 'READY...', VIEW_W / 2, 228,
        '900 44px ' + FONT_DISPLAY, cd.go ? '#3ddc68' : '#ffffff');
    }
    if (hud.showHint) {
      ctx.fillStyle = 'rgba(10,12,38,0.66)';
      rr(ctx, VIEW_W / 2 - 330, 668, 660, 38, 19);
      ctx.fill();
      ctx.fillStyle = '#ffe9b8';
      ctx.font = '700 19px ' + FONT_BODY;
      ctx.textAlign = 'center';
      ctx.fillText('Arrows / WASD drive    SHIFT drift    SPACE item    P pause', VIEW_W / 2, 688);
    }
  }

  function drawMinimap(state) {
    const x = 22, y = 140, w = 216, h = 196;
    panel(x, y, w, h);
    ctx.fillStyle = 'rgba(255,233,184,0.9)';
    ctx.font = '900 16px ' + FONT_BODY;
    ctx.textAlign = 'left';
    ctx.fillText('LANTERN LOOP', x + 14, y + 24);
    const pad = 20;
    const mapX = (p) => x + pad + p.x * (w - pad * 2);
    const mapY = (p) => y + 36 + p.y * (h - 52);
    const pts = state.track.minimap;
    const traceLoop = () => {
      ctx.beginPath();
      pts.forEach((p, i) => {
        if (i === 0) ctx.moveTo(mapX(p), mapY(p));
        else ctx.lineTo(mapX(p), mapY(p));
      });
      ctx.closePath();
    };
    ctx.lineJoin = 'round';
    ctx.strokeStyle = 'rgba(6,8,28,0.9)';
    ctx.lineWidth = 9;
    traceLoop();
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255,210,63,0.95)';
    ctx.lineWidth = 5;
    traceLoop();
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,0.6)';
    ctx.lineWidth = 1.6;
    traceLoop();
    ctx.stroke();
    // Start marker.
    const start = minimapPoint(state.track, 0);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(mapX(start) - 4, mapY(start) - 4, 8, 8);
    // Kart dots; player ringed and pulsing.
    for (const kart of state.karts) {
      if (kart.isPlayer) continue;
      const p = minimapPoint(state.track, kart.dist);
      ctx.fillStyle = kart.body;
      ctx.beginPath();
      ctx.arc(mapX(p), mapY(p), 5.5, 0, 6.29);
      ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,0.6)';
      ctx.lineWidth = 1.4;
      ctx.stroke();
    }
    const pp = minimapPoint(state.track, state.player.dist);
    const pulse = 8 + 2.4 * Math.sin(state.time * 5);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(mapX(pp), mapY(pp), pulse, 0, 6.29);
    ctx.stroke();
    ctx.fillStyle = state.player.body;
    ctx.beginPath();
    ctx.arc(mapX(pp), mapY(pp), 7, 0, 6.29);
    ctx.fill();
  }

  function drawStandingsMini(state) {
    const rows = state.standingsList;
    if (!rows || state.finishPanel) return;
    const x = 1086, y = 140, w = 172, rowH = 27;
    panel(x, y, w, rows.length * rowH + 14);
    rows.forEach((row, i) => {
      const ry = y + 8 + i * rowH;
      if (row.isPlayer) {
        ctx.fillStyle = 'rgba(215,38,61,0.55)';
        rr(ctx, x + 6, ry, w - 12, rowH - 3, 8);
        ctx.fill();
      }
      ctx.fillStyle = row.body;
      ctx.beginPath();
      ctx.arc(x + 22, ry + rowH / 2 - 1, 7, 0, 6.29);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.font = '700 18px ' + FONT_BODY;
      ctx.textAlign = 'left';
      ctx.fillText((i + 1) + '  ' + row.name, x + 38, ry + rowH / 2);
    });
  }

  // ----------------------------------------------------------- overlays -
  function drawTitle(state) {
    ctx.fillStyle = 'rgba(8,8,32,0.42)';
    ctx.fillRect(0, 0, VIEW_W, VIEW_H);
    drawLantern(150, 120, 44, '#e63b2e');
    drawLantern(1130, 120, 44, '#ffb703');
    drawLantern(240, 84, 30, '#ff7eb6');
    drawLantern(1040, 84, 30, '#ff8c42');
    outlinedText(ctx, 'LANTERN LOOP', VIEW_W / 2, 138, '900 92px ' + FONT_DISPLAY, '#ffd23f');
    outlinedText(ctx, 'GRAND PRIX', VIEW_W / 2, 222, '900 92px ' + FONT_DISPLAY, '#ff5a4e');
    outlinedText(ctx, '8 karts  ·  3 laps  ·  one festival night', VIEW_W / 2, 282,
      '700 28px ' + FONT_BODY, '#ffffff');
    panel(VIEW_W / 2 - 330, 322, 660, 196);
    ctx.fillStyle = '#ffe9b8';
    ctx.font = '700 23px ' + FONT_BODY;
    ctx.textAlign = 'left';
    const lines = [
      ['Drive', 'Arrow keys or WASD'],
      ['Drift (release for boost)', 'SHIFT + steer'],
      ['Use item', 'SPACE'],
      ['Pause / Restart', 'P / R'],
    ];
    lines.forEach(([a, b], i) => {
      ctx.fillStyle = 'rgba(255,255,255,0.85)';
      ctx.fillText(a, VIEW_W / 2 - 290, 362 + i * 40);
      ctx.fillStyle = '#ffd23f';
      ctx.textAlign = 'right';
      ctx.fillText(b, VIEW_W / 2 + 290, 362 + i * 40);
      ctx.textAlign = 'left';
    });
    // Item legend.
    const keys = ['pepper', 'bubble', 'ink', 'star'];
    keys.forEach((key, i) => {
      const x = VIEW_W / 2 + (i - 1.5) * 170;
      drawItemIcon(key, x, 578, 62);
      ctx.fillStyle = '#ffffff';
      ctx.font = '700 18px ' + FONT_BODY;
      ctx.textAlign = 'center';
      ctx.fillText(ITEM_DEFS[key].name, x, 630);
    });
    if (Math.sin(state.time * 3.4) > -0.25) {
      outlinedText(ctx, 'PRESS ENTER TO RACE', VIEW_W / 2, 678,
        '900 34px ' + FONT_DISPLAY, '#3ddc68');
    }
  }

  function drawFinishPanel(state) {
    const fp = state.finishPanel;
    if (!fp) return;
    const placeText = ordinal(fp.place).toUpperCase() + ' PLACE!';
    ctx.font = '900 76px ' + FONT_DISPLAY;
    const headW = Math.max(ctx.measureText(placeText).width, 560) + 72;
    panel(VIEW_W / 2 - headW / 2, 52, headW, fp.place === 1 ? 152 : 112);
    outlinedText(ctx, placeText, VIEW_W / 2, 112, '900 76px ' + FONT_DISPLAY,
      fp.place === 1 ? '#ffd23f' : '#ffffff');
    if (fp.place === 1) {
      outlinedText(ctx, 'Festival champion of the Lantern Loop!', VIEW_W / 2, 172,
        '700 26px ' + FONT_BODY, '#ffe9b8');
    }
    const x = 830, y = 226, w = 420, rowH = 44;
    panel(x, y, w, fp.rows.length * rowH + 64);
    ctx.fillStyle = '#ffd23f';
    ctx.font = '900 26px ' + FONT_DISPLAY;
    ctx.textAlign = 'left';
    ctx.fillText('FINAL STANDINGS', x + 24, y + 36);
    fp.rows.forEach((row, i) => {
      const ry = y + 56 + i * rowH;
      if (row.isPlayer) {
        ctx.fillStyle = 'rgba(215,38,61,0.6)';
        rr(ctx, x + 10, ry, w - 20, rowH - 6, 10);
        ctx.fill();
      }
      outlinedText(ctx, String(i + 1), x + 40, ry + rowH / 2 - 3,
        '900 28px ' + FONT_DISPLAY, i === 0 ? '#ffd23f' : '#ffffff');
      ctx.fillStyle = row.body;
      ctx.beginPath();
      ctx.arc(x + 82, ry + rowH / 2 - 3, 11, 0, 6.29);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.font = '700 24px ' + FONT_BODY;
      ctx.textAlign = 'left';
      ctx.fillText(row.name + (row.isPlayer ? ' (You)' : ''), x + 106, ry + rowH / 2 - 2);
      ctx.textAlign = 'right';
      ctx.fillStyle = '#ffe9b8';
      ctx.fillText(row.timeText, x + w - 24, ry + rowH / 2 - 2);
    });
    outlinedText(ctx, 'Press R to race again', VIEW_W / 2, 682,
      '900 28px ' + FONT_DISPLAY, '#3ddc68');
  }

  function drawConfetti(state) {
    for (const c of state.confetti) {
      ctx.save();
      ctx.translate(c.x, c.y);
      ctx.rotate(c.rot);
      ctx.fillStyle = c.color;
      if (c.lantern) {
        ctx.beginPath();
        ctx.ellipse(0, 0, c.w * 0.62, c.w * 0.78, 0, 0, 6.29);
        ctx.fill();
        ctx.fillStyle = '#ffd23f';
        ctx.fillRect(-c.w * 0.3, -c.w * 0.92, c.w * 0.6, c.w * 0.18);
      } else {
        ctx.fillRect(-c.w / 2, -c.h / 2, c.w, c.h);
      }
      ctx.restore();
    }
  }

  function drawSpeedLines(state) {
    // Subtle streaks hugging the left/right edges, only while boosting
    // in a live race — never across the sky, never on grid or finish.
    if (!state.hud.boosting || state.phase !== 'racing') return;
    if (state.hud.speedFrac < 0.5) return;
    ctx.strokeStyle = 'rgba(255,240,200,0.16)';
    ctx.lineWidth = 2;
    ctx.lineCap = 'round';
    const rng = mulberry32(Math.floor(state.time * 24) + 5);
    for (let i = 0; i < 14; i++) {
      const left = i % 2 === 0;
      const y = 90 + rng() * 540;
      const len = 34 + rng() * 52;
      const x0 = left ? rng() * 90 : VIEW_W - rng() * 90;
      const drift = (y - VIEW_H / 2) * 0.06;
      ctx.beginPath();
      ctx.moveTo(x0, y);
      ctx.lineTo(x0 + (left ? -len : len), y + drift);
      ctx.stroke();
    }
  }

  // -------------------------------------------------------------- frame -
  function draw(state) {
    const { track, camera, player } = state;
    drawSky(state);
    const segments = track.segments;
    const N = segments.length;
    const baseSeg = track.segmentAt(camera.dist);
    const basePct = (((camera.dist % SEG_LEN) + SEG_LEN) % SEG_LEN) / SEG_LEN;
    const camY = camera.height + track.heightAt(camera.dist + 900);
    let maxY = VIEW_H;
    let x = 0;
    let dx = -(baseSeg.curve * basePct);
    const drawn = [];
    for (let n = 0; n < DRAW_DIST; n++) {
      const seg = segments[(baseSeg.index + n) % N];
      seg.looped = seg.index < baseSeg.index;
      seg.fog = Math.pow(n / DRAW_DIST, 2.1) * 0.88;
      seg.clip = maxY;
      // Place this segment's copy of the loop just ahead of the camera,
      // whatever absolute race distance the camera has reached.
      let rel = (((seg.index * SEG_LEN - camera.dist) % track.length) +
        track.length) % track.length;
      if (rel > track.length / 2) rel -= track.length;
      const worldZ = camera.dist + rel;
      const focus = camera.focusOffset !== undefined ? camera.focusOffset : player.offset;
      const camX = focus * ROAD_W - x;
      project(seg.p1, camX, camY, camera.dist, seg.y1, worldZ);
      project(seg.p2, camX, camY, camera.dist, seg.y2, worldZ + SEG_LEN);
      x += dx;
      dx += seg.curve;
      if (seg.p1.camZ <= CAM_DEPTH || seg.p2.y >= seg.p1.y || seg.p2.y >= maxY) {
        continue;
      }
      drawSegment(seg, track);
      drawn.push(seg);
      maxY = seg.p1.y;
    }
    // Bucket moving things by segment so they paint back-to-front with the
    // scenery. Relative distance filters out karts a lap away.
    const bySegment = new Map();
    const bucket = (dist, entry) => {
      const rel = dist - camera.dist;
      if (rel < 120 || rel > DRAW_DIST * SEG_LEN) return;
      const idx = track.segmentAt(dist).index;
      if (!bySegment.has(idx)) bySegment.set(idx, []);
      bySegment.get(idx).push(entry);
    };
    for (const kart of state.karts) {
      if (kart.isPlayer && camera.mode === 'chase') continue;
      bucket(kart.dist, { kind: 'kart', kart });
    }
    for (const hz of state.hazards) bucket(hz.dist, { kind: 'ink', hz });
    for (const p of state.particles) bucket(p.dist, { kind: 'particle', p });

    for (let i = drawn.length - 1; i >= 0; i--) {
      const seg = drawn[i];
      for (const sprite of seg.sprites) drawSprite(state, seg, sprite);
      if (seg.index === 0) drawGantry(state, seg);
      if (seg.itemBoxes) {
        for (const box of seg.itemBoxes) {
          if (box.active) drawItemBox(state, seg, box);
        }
      }
      const entries = bySegment.get(seg.index);
      if (entries) {
        entries.sort((a, b) => entryDist(b) - entryDist(a));
        for (const entry of entries) {
          if (entry.kind === 'ink') {
            drawInkPuddle(state, seg, entry.hz, pctInSegment(entry.hz.dist));
          } else if (entry.kind === 'particle') {
            drawParticle(state, seg, entry.p);
          } else {
            const kart = entry.kart;
            const at = placeOnSegment(seg, kart.offset, pctInSegment(kart.dist));
            let w = 575 * at.scale * (VIEW_W / 2);
            if (kart.isPlayer && camera.blend) {
              // Ease the player kart down to chase-cam size during the
              // grid-to-chase blend so there is no pop at the handover.
              w *= lerp(1, 0.78, camera.blend);
            }
            if (w < 8) continue;
            ctx.globalAlpha = Math.max(1 - seg.fog * 0.75, 0);
            withClip(at.clip, () => {
              const bounce = Math.abs(kart.speed) > 200
                ? Math.sin(state.time * 26 + kart.id * 3) * w * 0.008 : 0;
              drawKart(state, kart, at.x, at.y + bounce, w, {
                label: camera.mode !== 'chase' || !kart.isPlayer,
                labelSide: camera.mode === 'grid' && !kart.isPlayer
                  ? (kart.offset < 0 ? -1 : 1) : 0,
              });
            });
            ctx.globalAlpha = 1;
          }
        }
      }
    }
    // Player kart in chase view: fixed low-centre, leaning with steering.
    if (camera.mode === 'chase') {
      const speedFrac = state.hud.speedFrac;
      const w = 248 + speedFrac * 16;
      const bounce = Math.abs(player.speed) > 200
        ? Math.sin(state.time * 30) * 2.2 * speedFrac : 0;
      const px = VIEW_W / 2 + clamp(player.steerLean, -1, 1) * 26;
      drawKart(state, player, px, VIEW_H - 10 + bounce, w, { label: false });
    }
    drawSpeedLines(state);
    drawConfetti(state);
    if (state.phase === 'title') {
      drawTitle(state);
    } else {
      drawHUD(state);
      drawFinishPanel(state);
      if (state.phase === 'paused') {
        ctx.fillStyle = 'rgba(8,8,32,0.55)';
        ctx.fillRect(0, 0, VIEW_W, VIEW_H);
        outlinedText(ctx, 'PAUSED', VIEW_W / 2, 320, '900 72px ' + FONT_DISPLAY, '#ffd23f');
        outlinedText(ctx, 'Press P to resume · R to restart', VIEW_W / 2, 392,
          '700 28px ' + FONT_BODY, '#ffffff');
      }
    }
    // Soft vignette to seat the scene.
    const vg = ctx.createRadialGradient(VIEW_W / 2, VIEW_H / 2, 420, VIEW_W / 2, VIEW_H / 2, 860);
    vg.addColorStop(0, 'rgba(0,0,0,0)');
    vg.addColorStop(1, 'rgba(4,4,20,0.42)');
    ctx.fillStyle = vg;
    ctx.fillRect(0, 0, VIEW_W, VIEW_H);
  }

  function entryDist(entry) {
    if (entry.kind === 'kart') return entry.kart.dist;
    if (entry.kind === 'ink') return entry.hz.dist;
    return entry.p.dist;
  }

  function pctInSegment(dist) {
    return (((dist % SEG_LEN) + SEG_LEN) % SEG_LEN) / SEG_LEN;
  }

  function drawParticle(state, seg, p) {
    const at = placeOnSegment(seg, p.offset, pctInSegment(p.dist));
    const unit = at.scale * (VIEW_H / 2);
    const size = p.size * unit;
    if (size < 1.5) return;
    const lifeFrac = clamp(p.life / p.maxLife, 0, 1);
    ctx.globalAlpha = lifeFrac * (p.type === 'smoke' ? 0.4 : 0.9);
    ctx.fillStyle = p.color;
    withClip(at.clip, () => {
      ctx.beginPath();
      ctx.arc(at.x, at.y - p.y * unit, size * (p.type === 'smoke' ? (1.6 - lifeFrac) : 1), 0, 6.29);
      ctx.fill();
    });
    ctx.globalAlpha = 1;
  }

  return { draw, drawItemIcon };
}
