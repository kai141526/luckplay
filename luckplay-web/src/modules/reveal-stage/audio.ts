// Lightweight Web Audio API four-tier sound synthesizer (Base / Rare / Epic / Grail)
// Zero external audio asset failures, respects user gesture unlock & persisted mute preference.

const MUTE_STORAGE_KEY = 'luckplay_reveal_muted';

let audioCtx: AudioContext | null = null;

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
}

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined' || isAudioMuted()) return null;
  const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  if (!audioCtx) {
    audioCtx = new Ctx();
  }
  if (audioCtx.state === 'suspended') {
    void audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

export function playTearSound(): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  try {
    const now = ctx.currentTime;
    const duration = 0.24;
    const bufferSize = Math.floor(ctx.sampleRate * duration);
    const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      const env = Math.sin((i / bufferSize) * Math.PI);
      data[i] = (Math.random() * 2 - 1) * env * 0.22;
    }
    const noise = ctx.createBufferSource();
    noise.buffer = buffer;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(1400, now);
    filter.frequency.exponentialRampToValueAtTime(3400, now + duration);
    filter.Q.value = 1.4;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.28, now + 0.04);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);

    noise.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    noise.start(now);
  } catch {
    // ignore Web Audio failure in headless/restricted environments
  }
}

const TIER_CHORDS: Record<0 | 1 | 2 | 3, number[]> = {
  0: [392.0, 493.88],                     // Base: clean G4-B4 chime
  1: [440.0, 554.37, 659.25],             // Rare: bright A major triad
  2: [523.25, 659.25, 783.99, 987.77],    // Epic: Cmaj7 shimmer
  3: [523.25, 659.25, 783.99, 1046.5, 1318.51], // Grail: grand heroic fanfare
};

export function playTierRevealSound(tierRank: 0 | 1 | 2 | 3): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  try {
    const now = ctx.currentTime;
    const notes = TIER_CHORDS[tierRank] ?? TIER_CHORDS[0];
    const spread = tierRank === 3 ? 0.085 : 0.055;
    const tail = tierRank === 3 ? 0.95 : tierRank === 2 ? 0.65 : 0.42;

    notes.forEach((freq, idx) => {
      const start = now + idx * spread;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = tierRank >= 2 ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(freq, start);

      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.linearRampToValueAtTime(tierRank === 3 ? 0.16 : 0.12, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + tail);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + tail + 0.05);
    });
  } catch {
    // ignore Web Audio failure
  }
}
