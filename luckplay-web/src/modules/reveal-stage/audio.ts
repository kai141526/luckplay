// Offline procedural Web Audio API cinema engine for the 5-step unboxing theater
// Master dynamics compressor + swappable bus (instant fadeOut on skip/exit/mute)
// Covers: foil charge -> shatter -> slab rise -> 3-beat heartbeat -> 4 distinct tier chords & ambient beds -> flip -> tier reveal fanfare (+ Chase 140-clap crowd applause) -> FMV odometer ticks -> settle confirm.

import { getTierTiming, type UnboxRarityTier, type UnboxTierKey } from '../../shared/renderKit';

const MUTE_STORAGE_KEY = 'luckplay_reveal_muted';

interface ToneOptions {
  to?: number;
  glide?: number;
  detune?: number;
  lp?: number;
  lpTo?: number;
  q?: number;
  a?: number;
  out?: AudioNode;
}

interface HissOptions {
  type?: BiquadFilterType;
  f?: number;
  fTo?: number;
  q?: number;
  a?: number;
  pan?: number;
  out?: AudioNode;
}

interface AudioVoices {
  fadeOut(): void;
  playFoilCharge(sec?: number): void;
  playShatter(): void;
  playRise(): void;
  playBeat(n?: number): void;
  playTierChord(tier: UnboxTierKey): void;
  playTierAmbient(tier: UnboxTierKey, rate?: number, offset?: number): void;
  playFlip(): void;
  playTierReveal(tier: UnboxTierKey): void;
  playValueTick(p: number, final: boolean, tier: UnboxTierKey): void;
  playDockUnlock(): void;
  playConfirm(): void;
}

let audioCtx: AudioContext | null = null;
let liveVoices: AudioVoices | null = null;

export function isAudioMuted(): boolean {
  try {
    return localStorage.getItem(MUTE_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function setAudioMuted(muted: boolean): void {
  try {
    localStorage.setItem(MUTE_STORAGE_KEY, muted ? '1' : '0');
  } catch {
    // ignore storage errors
  }
  if (muted) {
    fadeOutAudio();
  } else {
    unlockAudio();
    playDockUnlock();
  }
}

function createVoices(c: AudioContext): AudioVoices {
  const rnd = (a: number, b: number) => a + Math.random() * (b - a);

  const comp = c.createDynamicsCompressor();
  comp.threshold.value = -16;
  comp.knee.value = 12;
  comp.ratio.value = 4;
  comp.attack.value = 0.004;
  comp.release.value = 0.22;
  comp.connect(c.destination);

  let bus: GainNode = c.createGain();
  let room: ConvolverNode | null = null;
  let pink: AudioBuffer | null = null;

  function newBus(): void {
    room = null;
    bus = c.createGain();
    bus.gain.value = 0.9;
    bus.connect(comp);
  }
  newBus();

  const noise = c.createBuffer(1, c.sampleRate, c.sampleRate);
  const ch = noise.getChannelData(0);
  for (let i = 0; i < ch.length; i++) ch[i] = rnd(-1, 1);

  function env(g: GainNode, t0: number, peak: number, a: number, d: number): void {
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t0 + a);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + a + d);
  }

  function tone(
    f: number,
    dur: number,
    type: OscillatorType = 'sine',
    peak = 0.08,
    delay = 0,
    o: ToneOptions = {},
  ): void {
    const a = o.a ?? 0.012;
    const t0 = c.currentTime + delay;
    const osc = c.createOscillator();
    const g = c.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(f, t0);
    if (o.to) osc.frequency.exponentialRampToValueAtTime(o.to, t0 + (o.glide ?? dur));
    if (o.detune) osc.detune.value = o.detune;

    let node: AudioNode = osc;
    if (o.lp) {
      const lp = c.createBiquadFilter();
      lp.type = 'lowpass';
      lp.Q.value = o.q ?? 0.9;
      lp.frequency.setValueAtTime(o.lp, t0);
      if (o.lpTo) lp.frequency.exponentialRampToValueAtTime(o.lpTo, t0 + a + dur * 0.7);
      osc.connect(lp);
      node = lp;
    }
    node.connect(g);
    g.connect(o.out ?? bus);
    env(g, t0, peak, a, dur);
    osc.start(t0);
    osc.stop(t0 + a + dur + 0.05);
  }

  function hiss(dur: number, peak: number, delay = 0, o: HissOptions = {}): void {
    const t0 = c.currentTime + delay;
    const src = c.createBufferSource();
    const flt = c.createBiquadFilter();
    const g = c.createGain();
    src.buffer = noise;
    src.loop = true;
    flt.type = o.type ?? 'bandpass';
    flt.Q.value = o.q ?? 1;
    flt.frequency.setValueAtTime(o.f ?? 1800, t0);
    if (o.fTo) flt.frequency.exponentialRampToValueAtTime(o.fTo, t0 + dur);
    src.connect(flt);
    flt.connect(g);
    if (o.pan != null && typeof c.createStereoPanner === 'function') {
      const pan = c.createStereoPanner();
      pan.pan.value = o.pan;
      g.connect(pan);
      pan.connect(o.out ?? bus);
    } else {
      g.connect(o.out ?? bus);
    }
    env(g, t0, peak, o.a ?? 0.008, dur);
    src.start(t0, Math.random() * 0.5);
    src.stop(t0 + (o.a ?? 0.008) + dur + 0.06);
  }

  function roomSend(): ConvolverNode {
    if (room) return room;
    room = c.createConvolver();
    const wet = c.createGain();
    const impulse = c.createBuffer(2, Math.ceil(c.sampleRate * 0.44), c.sampleRate);
    for (let side = 0; side < 2; side++) {
      const samples = impulse.getChannelData(side);
      for (let i = 0; i < samples.length; i++) {
        samples[i] = rnd(-1, 1) * Math.exp((-7 * i) / samples.length);
      }
    }
    room.buffer = impulse;
    wet.gain.value = 0.34;
    room.connect(wet);
    wet.connect(bus);
    return room;
  }

  function glacierNoise(): AudioBuffer {
    if (pink) return pink;
    pink = c.createBuffer(1, ch.length, c.sampleRate);
    const out = pink.getChannelData(0);
    let low = 0;
    let mid = 0;
    let high = 0;
    for (let i = 0; i < out.length; i++) {
      low = 0.99765 * low + 0.099046 * ch[i];
      mid = 0.963 * mid + 0.2965164 * ch[i];
      high = 0.57 * high + 1.0526913 * ch[i];
      out[i] = 0.2 * (low + mid + high + 0.1848 * ch[i]);
    }
    return pink;
  }

  function fadeOut(): void {
    const old = bus;
    const t = c.currentTime;
    try {
      old.gain.cancelScheduledValues(t);
      old.gain.setValueAtTime(old.gain.value, t);
      old.gain.linearRampToValueAtTime(0, t + 0.035);
    } catch {
      // ignore
    }
    window.setTimeout(() => {
      try {
        old.disconnect();
      } catch {
        // ignore
      }
    }, 220);
    newBus();
  }

  function playFoilCharge(sec = 2.1): void {
    const s = Math.max(0.15, sec);
    tone(110, s * 0.22, 'sawtooth', 0.09, 0, { to: 480, glide: s, lp: 320, lpTo: 2600, a: s * 0.78 });
    tone(220, s * 0.28, 'sine', 0.055, 0, { to: 880, glide: s, a: s * 0.72 });
    hiss(s * 0.25, 0.075, 0, { f: 500, fTo: 5200, a: s * 0.75 });
  }

  function playShatter(): void {
    hiss(0.42, 0.24, 0, { type: 'highpass', f: 1600, q: 0.5, a: 0.003 });
    tone(72, 0.36, 'sine', 0.24, 0, { to: 36, glide: 0.3 });
    for (let i = 0; i < 7; i++) {
      tone(rnd(2600, 5400), 0.16, 'sine', 0.03, 0.02 + i * 0.028 + rnd(0, 0.02));
    }
    tone(1567.98, 0.5, 'triangle', 0.045, 0.05);
  }

  function playRise(): void {
    hiss(0.5, 0.05, 0, { f: 280, fTo: 1500, q: 0.8, a: 0.22 });
  }

  function playBeat(n = 1): void {
    const up = Math.max(0, n - 1);
    tone(98 * Math.pow(1.12, up), 0.22, 'sine', 0.17, 0, { to: 58 });
    if (n === 2) tone(88, 0.18, 'sine', 0.13, 0.16, { to: 54 });
    tone(784 * Math.pow(1.19, up), 0.07, 'triangle', 0.035, 0.01);
  }

  function playTierChord(tier: UnboxTierKey): void {
    if (tier === 'chase') {
      [261.63, 329.63, 392.0, 493.88, 587.33].forEach((f, i) => {
        tone(f, 1.6, 'sawtooth', 0.042, i * 0.07, { lp: 900, lpTo: 4200, a: 0.05, detune: i % 2 ? 6 : -6 });
        tone(f * 2, 1.1, 'triangle', 0.02, i * 0.07 + 0.02);
      });
      [1046.5, 1318.5, 1568.0, 1975.5, 2349.3].forEach((f, i) => {
        tone(f, 1.3, 'sine', 0.028, 0.38 + i * 0.065);
      });
      tone(65.41, 1.5, 'sine', 0.2, 0);
      hiss(1.1, 0.03, 0.2, { type: 'highpass', f: 6000, a: 0.3 });
    } else if (tier === 'epic') {
      tone(125, 0.9, 'sine', 0.34, 0, { to: 34, glide: 0.5 });
      hiss(0.38, 0.17, 0, { type: 'lowpass', f: 1100, fTo: 110 });
      [138.59, 207.65, 277.18, 329.63, 415.3].forEach((f, i) => {
        tone(f, 1.05, 'sawtooth', 0.036, 0.04, { lp: 380, lpTo: 4200, a: 0.42, detune: i % 2 ? 9 : -9 });
      });
    } else if (tier === 'rare') {
      for (let i = 0; i < 14; i++) {
        hiss(0.028, rnd(0.08, 0.2), i * 0.034 + rnd(0, 0.018), { type: 'highpass', f: 3200 });
      }
      hiss(1.0, 0.13, 0.05, { type: 'lowpass', f: 320, fTo: 70, a: 0.03 });
      [110.0, 164.81, 246.94, 277.18, 329.63].forEach((f, i) => {
        tone(f, 1.0, 'sawtooth', 0.032, 0.06, { lp: 650, lpTo: 2800, a: 0.05, detune: i % 2 ? 7 : -7 });
      });
    } else {
      [1318.5, 1975.5, 2637.0].forEach((f, i) => {
        tone(f, 1.4, 'sine', 0.05 - i * 0.012, i * 0.05);
      });
      tone(659.25, 1.0, 'triangle', 0.028, 0);
    }
  }

  function playTierAmbient(tier: UnboxTierKey, rate = 1, offset = 0): void {
    const film = getTierTiming(tier);
    const now = c.currentTime;
    const decision = (film.length - film.beat3) * rate;
    const flip = (film.flipAt - film.beat3) * rate;
    const remaining = decision + 5 - offset;
    if (remaining <= 0.04) return;

    const end = now + remaining;
    const bed = c.createGain();
    const sustain = Math.max(0, decision - offset);
    const level = Math.exp(-Math.max(0, offset - decision) * 1.4);
    const attack = Math.min(offset > 0 ? 0.08 : 0.62, remaining * 0.32);
    bed.gain.setValueAtTime(0, now);
    bed.gain.linearRampToValueAtTime(level, now + attack);
    bed.gain.setValueAtTime(level, now + Math.max(attack, sustain));
    bed.gain.exponentialRampToValueAtTime(0.0001, end);
    bed.connect(bus);

    const modulate = (param: AudioParam, hz: number, depth: number) => {
      const lfo = c.createOscillator();
      const amount = c.createGain();
      lfo.frequency.value = hz;
      amount.gain.value = depth;
      lfo.connect(amount);
      amount.connect(param);
      lfo.start(now);
      lfo.stop(end);
    };

    const filter = (type: BiquadFilterType, hz: number, q: number) => {
      const f = c.createBiquadFilter();
      f.type = type;
      f.frequency.value = hz;
      f.Q.value = q;
      return f;
    };

    const layer = (
      wave: OscillatorType | 'noise' | 'pink',
      hz: number,
      volume: number,
      pan: number,
      filters: BiquadFilterNode[] = [],
    ): AudioParam => {
      let sound: AudioBufferSourceNode | OscillatorNode;
      if (wave === 'noise' || wave === 'pink') {
        const src = c.createBufferSource();
        src.buffer = wave === 'pink' ? glacierNoise() : noise;
        src.loop = true;
        sound = src;
      } else {
        const osc = c.createOscillator();
        osc.type = wave;
        osc.frequency.value = hz;
        sound = osc;
      }
      const amp = c.createGain();
      amp.gain.value = volume;
      let tail: AudioNode = sound;
      for (const f of filters) {
        tail.connect(f);
        tail = f;
      }
      tail.connect(amp);
      if (typeof c.createStereoPanner === 'function') {
        const stereo = c.createStereoPanner();
        stereo.pan.value = pan;
        amp.connect(stereo);
        stereo.connect(bed);
      } else {
        amp.connect(bed);
      }
      sound.start(now);
      sound.stop(end);
      return amp.gain;
    };

    if (tier === 'base') {
      const breeze = filter('bandpass', 550, 0.85);
      modulate(breeze.frequency, 0.16, 230);
      layer('pink', 0, 0.13, -0.18, [breeze]);
      [329.63, 493.88].forEach((f, i) => modulate(layer('sine', f, 0.019, i ? 0.42 : -0.42), 0.2 + i * 0.03, 0.006));
    } else if (tier === 'rare') {
      const thunder = filter('lowpass', 77.5, 0.8);
      modulate(thunder.frequency, 0.29, 32.5);
      layer('noise', 0, 0.72, -0.09, [thunder]);
      [110, 164.81, 246.94].forEach((f, i) => layer('triangle', f, 0.03, (i - 1) * 0.46, [filter('lowpass', 620, 0.7)]));
      for (let d = 0.38; d < remaining - 0.12; d += rnd(0.48, 1.14)) {
        hiss(0.032, 0.061, d, { f: rnd(3500, 6000), q: 2.1, pan: rnd(-0.9, 0.9), out: bed });
      }
    } else if (tier === 'epic') {
      const plasma = filter('lowpass', 390, 1.3);
      modulate(plasma.frequency, 0.19, 220);
      modulate(layer('sawtooth', 69, 0.088, -0.32, [plasma]), 0.68, 0.024);
      modulate(layer('sine', 138.6, 0.057, 0.36), 0.68, 0.019);
      modulate(layer('sine', 34.5, 0.051, 0), 1.36, 0.032);
      for (let d = 0.23; d < remaining - 1; d += 1.23) {
        tone(554.4, 1.2, 'triangle', 0.037, d, { to: 1108.8, a: 0.48, out: bed });
      }
    } else {
      const send = c.createGain();
      send.gain.value = 0.55;
      bed.connect(send);
      send.connect(roomSend());
      [130.81, 196, 246.94, 293.66, 329.63].forEach((f, i) => {
        const pan = (i - 2) * 0.37;
        layer('triangle', f, 0.046, pan);
        for (const vowel of [670, 1220]) {
          layer('sawtooth', f * 1.002, 0.073, -pan, [filter('bandpass', vowel + i * 12, 3.4)]);
        }
      });
      if (offset < flip) {
        const crowd = layer('noise', 0, 0.08, -0.12, [filter('bandpass', 710, 0.78)]);
        crowd.setValueAtTime(0.08, now);
        crowd.linearRampToValueAtTime(0.23, now + flip - offset);
        crowd.exponentialRampToValueAtTime(0.0001, now + flip - offset + 0.34);
      }
      for (let i = 0; i < 6; i++) {
        const d = 0.28 + 1.37 * i - offset;
        if (d >= 0 && d < remaining) {
          tone([1568, 1975.53, 2349.32][i % 3], 1.1, 'sine', 0.028, d, { a: 0.025, out: bed });
        }
      }
    }
  }

  function applause(): void {
    const start = c.currentTime;
    const rev = roomSend();
    for (let i = 0; i < 140; i++) {
      const jitter = Math.random();
      const offset =
        i < 32
          ? 0.1 + ((i + jitter) * 0.35) / 32
          : i < 118
            ? 0.45 + ((i - 32 + jitter) * 2.15) / 86
            : 2.6 + ((i - 118 + jitter) * 1.6) / 22;
      const time = start + offset;
      const swell = Math.max(0.14, Math.min(1, 0.6 + (offset - 0.1) / 0.13, (4.2 - offset) / 1.45));
      const level = swell * rnd(0.62, 1.15);
      const width = rnd(0.022, 0.038);
      const src = c.createBufferSource();
      const flt = c.createBiquadFilter();
      const gain = c.createGain();
      src.buffer = noise;
      flt.type = 'bandpass';
      flt.frequency.value = rnd(950, 2300);
      flt.Q.value = rnd(0.6, 1.3);
      gain.gain.setValueAtTime(0.0001, time);
      gain.gain.linearRampToValueAtTime(level, time + 0.002);
      gain.gain.exponentialRampToValueAtTime(level * 0.09, time + 0.009);
      gain.gain.linearRampToValueAtTime(level * 0.78, time + 0.013);
      gain.gain.exponentialRampToValueAtTime(0.0001, time + width);
      src.connect(flt);
      flt.connect(gain);
      if (typeof c.createStereoPanner === 'function') {
        const pan = c.createStereoPanner();
        pan.pan.value = rnd(-0.85, 0.85);
        gain.connect(pan);
        pan.connect(bus);
        pan.connect(rev);
      } else {
        gain.connect(bus);
        gain.connect(rev);
      }
      src.start(time, rnd(0, 0.8));
      src.stop(time + width);
    }
    [155, 196, 246, 294].forEach((pitch, i) => {
      const src = c.createOscillator();
      const voice = c.createGain();
      const at = start + 0.12 + i * 0.14;
      src.type = 'sawtooth';
      src.frequency.setValueAtTime(pitch, at);
      src.frequency.linearRampToValueAtTime(pitch * 1.38, at + 0.85);
      src.frequency.linearRampToValueAtTime(pitch * 1.12, at + 2.8);
      [590, 1060].forEach((f) => {
        const formant = c.createBiquadFilter();
        formant.type = 'bandpass';
        formant.frequency.value = f + i * 42;
        formant.Q.value = 4;
        src.connect(formant);
        formant.connect(voice);
      });
      env(voice, at, 0.075, 0.42, 2.7);
      voice.connect(rev);
      voice.connect(bus);
      src.start(at);
      src.stop(at + 3.34);
    });
  }

  function playFlip(): void {
    hiss(0.3, 0.09, 0, { f: 900, fTo: 3800, q: 1.2, a: 0.13 });
  }

  function playTierReveal(tier: UnboxTierKey): void {
    if (tier === 'chase') {
      [130.81, 196, 261.63, 329.63, 392, 523.25].forEach((f, i) => {
        tone(f, 1.85, 'sawtooth', 0.15, i * 0.022, { lp: 780, lpTo: 2800, a: 0.08, detune: i % 2 ? 4 : -4 });
        tone(f * 2, 1.45, 'triangle', 0.08, i * 0.022);
      });
      [523.25, 659.25, 783.99, 1046.5, 1318.51, 1567.98, 2093, 2637].forEach((f, i) => {
        tone(f, 0.92, 'sine', 0.1, i * 0.065);
      });
      tone(65.41, 1.45, 'sine', 0.58);
      applause();
      return;
    }
    if (tier === 'epic') {
      tone(98, 1.05, 'sine', 0.3, 0, { to: 49, glide: 0.5, a: 0.04 });
      [196, 233.08, 293.66, 392, 466.16].forEach((f, i) => {
        const major = i === 1 || i === 4 ? f * Math.pow(2, 1 / 12) : f;
        tone(f, 1.35, 'sawtooth', 0.072, i * 0.018, { to: major, glide: 0.68, lp: 580, lpTo: 2950, a: 0.26 });
      });
      [783.99, 987.77, 1174.66, 1567.98].forEach((f, i) => {
        tone(f, 0.85, 'sine', 0.055, 0.9 + i * 0.1);
      });
      return;
    }
    const rare = tier === 'rare';
    const notes = rare ? [392, 493.88, 587.33] : [1046.5, 1568];
    notes.forEach((f, i) => {
      tone(f, rare ? 1.15 : 0.85, 'triangle', 0.075, i * 0.045, { lp: 2300, lpTo: 4700 });
    });
    if (rare) hiss(0.42, 0.018, 0.15, { type: 'highpass', f: 4200, fTo: 6900, a: 0.08 });
  }

  function playValueTick(p: number, final: boolean, tier: UnboxTierKey): void {
    if (!final) {
      tone(950 + (p || 0) * 1400, 0.022, 'square', 0.016, 0, { lp: 3200 });
      return;
    }
    const countMap: Record<UnboxTierKey, number> = { base: 1, rare: 2, epic: 3, chase: 4 };
    const count = countMap[tier] ?? 1;
    [1046.5, 1318.51, 1567.98, 2093].slice(0, count).forEach((f, i) => {
      tone(f, 0.36 + 0.08 * i, 'sine', 0.075, i * 0.042);
      tone(f * 2, 0.14, 'triangle', 0.02, i * 0.042);
    });
  }

  function playDockUnlock(): void {
    tone(880, 0.05, 'sine', 0.025);
  }

  function playConfirm(): void {
    tone(1318.5, 0.08, 'square', 0.028, 0, { lp: 4200 });
    tone(1975.5, 0.32, 'sine', 0.05, 0.06);
  }

  return {
    fadeOut,
    playFoilCharge,
    playShatter,
    playRise,
    playBeat,
    playTierChord,
    playTierAmbient,
    playFlip,
    playTierReveal,
    playValueTick,
    playDockUnlock,
    playConfirm,
  };
}

function ensureVoices(): AudioVoices | null {
  if (typeof window === 'undefined' || isAudioMuted()) return null;
  const Ctx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  if (!audioCtx) {
    try {
      audioCtx = new Ctx();
      liveVoices = createVoices(audioCtx);
    } catch {
      return null;
    }
  }
  if (audioCtx.state === 'suspended') {
    void audioCtx.resume().catch(() => {});
  }
  return liveVoices;
}

/**
 * Call synchronously inside user click handlers (e.g. Open Pack / Free Demo)
 * so the browser unlocks AudioContext BEFORE async API calls resolve.
 */
export function unlockAudio(): void {
  if (typeof window === 'undefined' || isAudioMuted()) return;
  ensureVoices();
}

export function fadeOutAudio(): void {
  try {
    liveVoices?.fadeOut();
  } catch {
    // ignore
  }
}

export function playFoilCharge(sec = 2.45): void {
  try {
    ensureVoices()?.playFoilCharge(sec);
  } catch {
    // ignore
  }
}

export function playShatter(): void {
  try {
    ensureVoices()?.playShatter();
  } catch {
    // ignore
  }
}

export function playRise(): void {
  try {
    ensureVoices()?.playRise();
  } catch {
    // ignore
  }
}

export function playBeat(n: 1 | 2 | 3): void {
  try {
    ensureVoices()?.playBeat(n);
  } catch {
    // ignore
  }
}

export function playTierChord(tier: UnboxTierKey): void {
  try {
    ensureVoices()?.playTierChord(tier);
  } catch {
    // ignore
  }
}

export function playTierAmbient(tier: UnboxTierKey, rate = 1, offset = 0): void {
  try {
    ensureVoices()?.playTierAmbient(tier, rate, offset);
  } catch {
    // ignore
  }
}

export function playFlip(): void {
  try {
    ensureVoices()?.playFlip();
  } catch {
    // ignore
  }
}

export function playTierReveal(tier: UnboxTierKey): void {
  try {
    ensureVoices()?.playTierReveal(tier);
  } catch {
    // ignore
  }
}

export function playValueTick(p: number, final: boolean, tier: UnboxTierKey): void {
  try {
    ensureVoices()?.playValueTick(p, final, tier);
  } catch {
    // ignore
  }
}

export function playDockUnlock(): void {
  try {
    ensureVoices()?.playDockUnlock();
  } catch {
    // ignore
  }
}

export function playConfirm(): void {
  try {
    ensureVoices()?.playConfirm();
  } catch {
    // ignore
  }
}

// Legacy aliases kept for backwards compatibility
export function playTearSound(): void {
  playFoilCharge(2.1);
}

export function playTierRevealSound(tierRank: UnboxRarityTier): void {
  const map: Record<UnboxRarityTier, UnboxTierKey> = {
    0: 'base',
    1: 'rare',
    2: 'epic',
    3: 'chase',
  };
  playTierReveal(map[tierRank] ?? 'base');
}
