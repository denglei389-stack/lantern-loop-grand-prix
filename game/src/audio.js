// audio.js — procedural WebAudio sound, no audio files.
// A little two-oscillator engine whose pitch follows speed, plus short
// synthesized stingers: countdown beeps, pickup chime, boost whoosh,
// spin-out wobble, lap jingle and the finish fanfare. The context only
// starts after the first key press or click, as browsers require.

export function createAudio() {
  let ctx = null;
  let engineOsc = null;
  let engineOsc2 = null;
  let engineGain = null;
  let engineFilter = null;
  let muted = false;

  function ensureStarted() {
    if (ctx) {
      if (ctx.state === 'suspended') ctx.resume();
      return true;
    }
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return false;
      ctx = new AC();
      engineFilter = ctx.createBiquadFilter();
      engineFilter.type = 'lowpass';
      engineFilter.frequency.value = 700;
      engineGain = ctx.createGain();
      engineGain.gain.value = 0;
      engineOsc = ctx.createOscillator();
      engineOsc.type = 'sawtooth';
      engineOsc.frequency.value = 70;
      engineOsc2 = ctx.createOscillator();
      engineOsc2.type = 'square';
      engineOsc2.frequency.value = 35;
      const g2 = ctx.createGain();
      g2.gain.value = 0.55;
      engineOsc.connect(engineFilter);
      engineOsc2.connect(g2);
      g2.connect(engineFilter);
      engineFilter.connect(engineGain);
      engineGain.connect(ctx.destination);
      engineOsc.start();
      engineOsc2.start();
      return true;
    } catch (err) {
      return false;
    }
  }

  // Engine hum: pitch and brightness track the speed fraction; boost adds
  // a snarl on top. Called every frame, cheap parameter ramps only.
  function engine(speedFrac, boosting, active) {
    if (!ctx || !engineOsc) return;
    const t = ctx.currentTime;
    const base = 62 + speedFrac * 235 + (boosting ? 46 : 0);
    engineOsc.frequency.setTargetAtTime(base, t, 0.05);
    engineOsc2.frequency.setTargetAtTime(base * 0.5 + 3, t, 0.05);
    engineFilter.frequency.setTargetAtTime(520 + speedFrac * 1500, t, 0.08);
    const vol = muted || !active ? 0 : 0.028 + speedFrac * 0.05;
    engineGain.gain.setTargetAtTime(vol, t, 0.09);
  }

  function tone(freq, dur, type, vol, when, slideTo) {
    if (!ctx || muted) return;
    const t0 = ctx.currentTime + (when || 0);
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type || 'sine';
    osc.frequency.setValueAtTime(freq, t0);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
    gain.gain.setValueAtTime(0, t0);
    gain.gain.linearRampToValueAtTime(vol || 0.12, t0 + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(t0);
    osc.stop(t0 + dur + 0.05);
  }

  function noiseBurst(dur, vol, filterFrom, filterTo) {
    if (!ctx || muted) return;
    const t0 = ctx.currentTime;
    const len = Math.floor(ctx.sampleRate * dur);
    const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(filterFrom, t0);
    filter.frequency.exponentialRampToValueAtTime(filterTo, t0 + dur);
    const gain = ctx.createGain();
    gain.gain.value = vol;
    src.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    src.start(t0);
  }

  return {
    ensureStarted,
    engine,
    toggleMute() { muted = !muted; return muted; },
    isMuted() { return muted; },
    countdownBeep(final) {
      tone(final ? 880 : 440, final ? 0.55 : 0.22, 'square', 0.1);
      if (final) tone(1320, 0.55, 'sine', 0.08, 0.02);
    },
    pickup() {
      tone(784, 0.12, 'sine', 0.12);
      tone(1175, 0.2, 'sine', 0.12, 0.07);
    },
    boost() {
      noiseBurst(0.55, 0.16, 500, 2600);
      tone(220, 0.5, 'sawtooth', 0.05, 0, 660);
    },
    pad() {
      noiseBurst(0.35, 0.12, 700, 3000);
      tone(523, 0.3, 'triangle', 0.09, 0, 1046);
    },
    shield() {
      tone(1046, 0.35, 'sine', 0.1, 0, 1568);
    },
    inkDrop() {
      tone(392, 0.25, 'sine', 0.1, 0, 147);
    },
    spin() {
      tone(660, 0.7, 'triangle', 0.13, 0, 110);
      noiseBurst(0.4, 0.08, 1800, 300);
    },
    bump() {
      tone(98, 0.18, 'sine', 0.18, 0, 55);
      noiseBurst(0.12, 0.1, 400, 120);
    },
    driftBoost(superBoost) {
      noiseBurst(0.45, 0.14, 600, superBoost ? 3400 : 2400);
      tone(superBoost ? 659 : 523, 0.35, 'triangle', 0.09, 0, superBoost ? 1318 : 880);
    },
    lapJingle(finalLap) {
      const notes = finalLap ? [523, 659, 784, 1046] : [523, 784, 1046];
      notes.forEach((f, i) => tone(f, 0.28, 'triangle', 0.11, i * 0.11));
    },
    fanfare() {
      const notes = [523, 659, 784, 1046, 784, 1046, 1318];
      notes.forEach((f, i) => tone(f, 0.42, 'triangle', 0.12, i * 0.16));
      tone(262, 1.4, 'sine', 0.07, 0.9);
    },
    uiClick() {
      tone(660, 0.09, 'sine', 0.08);
    },
  };
}
