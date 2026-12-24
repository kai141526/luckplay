// V10.8 OFFLINE PROCEDURAL WEBAUDIO FOR THE 5-STEP THEATER (master bus + compressor · foil charge/shatter · 3-beat pulses · 4 DISTINCT TIER CHORDS · odometer ticks)
window.PV_AUDIO_FX = (function () {
  'use strict';
  const D = window.PV_DATA;
  const SOUND_ON_SVG = '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M19.1 5a9.8 9.8 0 0 1 0 14"/></svg>';
  const SOUND_MUTE_SVG = '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="22" y1="9" x2="16" y2="15"/><line x1="16" y1="9" x2="22" y2="15"/></svg>';
  if (D && D.ICONS) { D.ICONS.sound = SOUND_ON_SVG; D.ICONS.mute = SOUND_MUTE_SVG; }

  function createVoices(c, random) {
    const rnd = (a, b) => a + random() * (b - a);
    const comp = c.createDynamicsCompressor();
    comp.threshold.value = -16; comp.knee.value = 12; comp.ratio.value = 4;
    comp.attack.value = 0.004; comp.release.value = 0.22; comp.connect(c.destination);
    let bus, room, pink, lastTick = 0;
    function newBus() { room = null; bus = c.createGain(); bus.gain.value = 0.9; bus.connect(comp); }
    newBus();
    const noise = c.createBuffer(1, c.sampleRate, c.sampleRate), ch = noise.getChannelData(0);
    for (let i = 0; i < ch.length; i++) ch[i] = rnd(-1, 1);
    function env(g, t0, peak, a, d) {
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t0 + a);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + a + d);
    }
    // Oscillator voice: optional glide (to), lowpass sweep (lp -> lpTo), detune & soft attack (a)
    function tone(f, dur, type, peak, delay, o) {
      o = o || {};
      const a = o.a || 0.012, t0 = c.currentTime + (delay || 0), osc = c.createOscillator(), g = c.createGain();
      osc.type = type || 'sine';
      osc.frequency.setValueAtTime(f, t0);
      if (o.to) osc.frequency.exponentialRampToValueAtTime(o.to, t0 + (o.glide || dur));
      if (o.detune) osc.detune.value = o.detune;
      let node = osc;
      if (o.lp) {
        const lp = c.createBiquadFilter();
        lp.type = 'lowpass'; lp.Q.value = o.q || 0.9;
        lp.frequency.setValueAtTime(o.lp, t0);
        if (o.lpTo) lp.frequency.exponentialRampToValueAtTime(o.lpTo, t0 + a + dur * 0.7);
        osc.connect(lp); node = lp;
      }
      node.connect(g); g.connect(o.out || bus);
      env(g, t0, peak || 0.08, a, dur);
      osc.start(t0); osc.stop(t0 + a + dur + 0.05);
    }
    // Filtered noise voice (foil hiss, crackle, thunder, whoosh)
    function hiss(dur, peak, delay, o) {
      o = o || {};
      const t0 = c.currentTime + (delay || 0), src = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
      src.buffer = noise; src.loop = true;
      f.type = o.type || 'bandpass'; f.Q.value = o.q || 1;
      f.frequency.setValueAtTime(o.f || 1800, t0);
      if (o.fTo) f.frequency.exponentialRampToValueAtTime(o.fTo, t0 + dur);
      src.connect(f); f.connect(g);
      if (o.pan != null) {
        const pan = c.createStereoPanner(); pan.pan.value = o.pan; g.connect(pan); pan.connect(o.out || bus);
      } else g.connect(o.out || bus);
      env(g, t0, peak, o.a || 0.008, dur);
      src.start(t0, random() * 0.5); src.stop(t0 + (o.a || 0.008) + dur + 0.06);
    }

    // Hard-cut every pending/scheduled voice (exit, skip, mute) by swapping the master bus
    function fadeOut() {
      const old = bus, t = c.currentTime;
      try {
        old.gain.cancelScheduledValues(t);
        old.gain.setValueAtTime(old.gain.value, t);
        old.gain.linearRampToValueAtTime(0, t + 0.035);
      } catch (_) { /* noop */ }
      setTimeout(function () { try { old.disconnect(); } catch (_) { /* noop */ } }, 220);
      newBus();
    }
    // STEP 1 · 24K golden charge (rising saw through opening filter + foil hiss swell)
    function playFoilCharge(sec) {
      const s = Math.max(0.15, sec || 2.1);
      tone(110, s * 0.22, 'sawtooth', 0.09, 0, { to: 480, glide: s, lp: 320, lpTo: 2600, a: s * 0.78 });
      tone(220, s * 0.28, 'sine', 0.055, 0, { to: 880, glide: s, a: s * 0.72 });
      hiss(s * 0.25, 0.075, 0, { f: 500, fTo: 5200, a: s * 0.75 });
    }
    // STEP 2 · black-gold foil shatter (transient crack + sub thump + glass tinkles)
    function playShatter() {
      hiss(0.42, 0.24, 0, { type: 'highpass', f: 1600, q: 0.5, a: 0.003 });
      tone(72, 0.36, 'sine', 0.24, 0, { to: 36, glide: 0.3 });
      for (let i = 0; i < 7; i++) tone(rnd(2600, 5400), 0.16, 'sine', 0.03, 0.02 + i * 0.028 + rnd(0, 0.02));
      tone(1567.98, 0.5, 'triangle', 0.045, 0.05);
    }
    // STEP 3 · slab rise whoosh + heartbeat beats
    function playRise() { hiss(0.5, 0.05, 0, { f: 280, fTo: 1500, q: 0.8, a: 0.22 }); }
    function playBeat(n) {
      const up = (n || 1) - 1;
      tone(98 * Math.pow(1.12, up), 0.22, 'sine', 0.17, 0, { to: 58 });
      if (n === 2) tone(88, 0.18, 'sine', 0.13, 0.16, { to: 54 });
      tone(784 * Math.pow(1.19, up), 0.07, 'triangle', 0.035, 0.01);
    }
    // BEAT 3 · four unmistakably different tier signatures
    function playTierChord(tier) {
      if (tier === 'chase') { // triumphant C major-9th brass fanfare + gilded bells + sub
        [261.63, 329.63, 392.0, 493.88, 587.33].forEach(function (f, i) {
          tone(f, 1.6, 'sawtooth', 0.042, i * 0.07, { lp: 900, lpTo: 4200, a: 0.05, detune: i % 2 ? 6 : -6 });
          tone(f * 2, 1.1, 'triangle', 0.02, i * 0.07 + 0.02);
        });
        [1046.5, 1318.5, 1568.0, 1975.5, 2349.3].forEach(function (f, i) { tone(f, 1.3, 'sine', 0.028, 0.38 + i * 0.065); });
        tone(65.41, 1.5, 'sine', 0.2, 0);
        hiss(1.1, 0.03, 0.2, { type: 'highpass', f: 6000, a: 0.3 });
      } else if (tier === 'epic') { // deep bass impact + crimson minor synth swell
        tone(125, 0.9, 'sine', 0.34, 0, { to: 34, glide: 0.5 });
        hiss(0.38, 0.17, 0, { type: 'lowpass', f: 1100, fTo: 110 });
        [138.59, 207.65, 277.18, 329.63, 415.3].forEach(function (f, i) {
          tone(f, 1.05, 'sawtooth', 0.036, 0.04, { lp: 380, lpTo: 4200, a: 0.42, detune: i % 2 ? 9 : -9 });
        });
      } else if (tier === 'rare') { // electric crackle + rolling thunder + cobalt synth chord
        for (let i = 0; i < 14; i++) hiss(0.028, rnd(0.08, 0.2), i * 0.034 + rnd(0, 0.018), { type: 'highpass', f: 3200 });
        hiss(1.0, 0.13, 0.05, { type: 'lowpass', f: 320, fTo: 70, a: 0.03 });
        [110.0, 164.81, 246.94, 277.18, 329.63].forEach(function (f, i) {
          tone(f, 1.0, 'sawtooth', 0.032, 0.06, { lp: 650, lpTo: 2800, a: 0.05, detune: i % 2 ? 7 : -7 });
        });
      } else { // calm glass chime
        [1318.5, 1975.5, 2637.0].forEach(function (f, i) { tone(f, 1.4, 'sine', 0.05 - i * 0.012, i * 0.05); });
        tone(659.25, 1.0, 'triangle', 0.028, 0);
      }
    }
    // STEP 4 · flip whoosh + odometer ticks · STEP 5 · dock & confirm
    function playFlip() { hiss(0.3, 0.09, 0, { f: 900, fTo: 3800, q: 1.2, a: 0.13 }); }
    function playValueTick(p, final, tier) {
      if (!final) return tone(950 + (p || 0) * 1400, 0.022, 'square', 0.016, 0, { lp: 3200 });
      const count = { base: 1, rare: 2, epic: 3, chase: 4 }[tier] || 1;
      [1046.5, 1318.51, 1567.98, 2093].slice(0, count).forEach((f, i) => {
        tone(f, 0.36 + 0.08 * i, 'sine', 0.075, i * 0.042);
        tone(f * 2, 0.14, 'triangle', 0.02, i * 0.042);
      });
    }
    function playDockUnlock() { tone(880, 0.05, 'sine', 0.025); }
    function playConfirm() { tone(1318.5, 0.08, 'square', 0.028, 0, { lp: 4200 }); tone(1975.5, 0.32, 'sine', 0.05, 0.06); }
    function playBalanceCredit() { tone(1046.5, 0.14, 'sine', 0.036, 0); tone(1567.98, 0.24, 'sine', 0.044, 0.055); }

    // Legacy V10.7 voices kept so older stage surfaces keep working
    function playWheelTick(progress) {
      const now = performance.now();
      if (now - lastTick < 26) return;
      lastTick = now;
      const f = 640 + Math.max(0, Math.min(1, progress || 0)) * 440;
      tone(f, 0.022, 'triangle', 0.08, 0, { to: f * 0.46, glide: 0.022, a: 0.002 });
    }
    function playFoilRip() { hiss(0.32, 0.18, 0, { f: 1600, fTo: 4900, q: 1.5, a: 0.02 }); tone(1318.5, 0.16, 'sine', 0.05, 0.05); }
    function playSuspensePulse(tier) { playBeat(tier === 'chase' ? 3 : 1); }
    function playBoxUnseal(idx) { const d = Math.min(0.6, (idx || 0) * 0.12); tone(980, 0.06, 'triangle', 0.08, d); tone(1480, 0.15, 'sine', 0.06, d + 0.04); }


    function roomSend() {
      if (room) return room;
      room = c.createConvolver();
      const wet = c.createGain();
      const impulse = c.createBuffer(2, Math.ceil(c.sampleRate * 0.44), c.sampleRate);
      for (let side = 0; side < 2; side++) {
        const samples = impulse.getChannelData(side);
        for (let i = 0; i < samples.length; i++) samples[i] = rnd(-1, 1) * Math.exp(-7 * i / samples.length);
      }
      room.buffer = impulse; wet.gain.value = 0.34; room.connect(wet); wet.connect(bus);
      return room;
    }
    function glacierNoise() {
      if (pink) return pink;
      pink = c.createBuffer(1, ch.length, c.sampleRate);
      const out = pink.getChannelData(0);
      let low=0, mid=0, high=0;
      for (let i=0; i<out.length; i++) {
        low=.99765*low+.099046*ch[i]; mid=.963*mid+.2965164*ch[i]; high=.57*high+1.0526913*ch[i];
        out[i]=.20*(low+mid+high+.1848*ch[i]);
      }
      return pink;
    }
    // One continuous bed from rarity to the decision, with a five-second release.
    // Offset lets an unmuted listener rejoin the current part of the ceremony.
    function playTierAmbient(tier, rate=1, offset=0) {
      const film=window.PV_UNBOX_TIMELINE.timing(tier), now=c.currentTime;
      const decision=(film.length-film.beat3)*rate, flip=(film.flipAt-film.beat3)*rate;
      const remaining=decision+5-offset;
      if (remaining<=.04) return;
      const end=now+remaining, bed=c.createGain();
      const sustain=Math.max(0,decision-offset), level=Math.exp(-Math.max(0,offset-decision)*1.4);
      const attack=Math.min(offset > 0 ? .08 : .62,remaining*.32);
      bed.gain.setValueAtTime(0,now); bed.gain.linearRampToValueAtTime(level,now+attack);
      bed.gain.setValueAtTime(level,now+Math.max(attack,sustain));
      bed.gain.exponentialRampToValueAtTime(.0001,end); bed.connect(bus);
      function modulate(param, hz, depth) {
        const lfo=c.createOscillator(), amount=c.createGain();
        lfo.frequency.value=hz; amount.gain.value=depth; lfo.connect(amount); amount.connect(param);
        lfo.start(now); lfo.stop(end);
      }
      function filter(type, hz, q) {
        const f=c.createBiquadFilter(); f.type=type; f.frequency.value=hz; f.Q.value=q; return f;
      }
      function layer(wave, hz, volume, pan, filters=[]) {
        const sound=wave==='noise' || wave==='pink' ? c.createBufferSource() : c.createOscillator();
        if ('buffer' in sound) { sound.buffer=wave==='pink'?glacierNoise():noise; sound.loop=true; }
        else { sound.type=wave; sound.frequency.value=hz; }
        const amp=c.createGain(), stereo=c.createStereoPanner();
        amp.gain.value=volume; stereo.pan.value=pan;
        let tail=sound;
        for (const f of filters) { tail.connect(f); tail=f; }
        tail.connect(amp); amp.connect(stereo); stereo.connect(bed);
        sound.start(now); sound.stop(end); return amp.gain;
      }
      if (tier==='base') {
        const breeze=filter('bandpass',550,.85);
        modulate(breeze.frequency,.16,230); layer('pink',0,.13,-.18,[breeze]);
        [329.63,493.88].forEach((f,i)=>modulate(layer('sine',f,.019,i ? .42 : -.42),.20+i*.03,.006));
      } else if (tier==='rare') {
        const thunder=filter('lowpass',77.5,.8);
        modulate(thunder.frequency,.29,32.5); layer('noise',0,.72,-.09,[thunder]);
        [110,164.81,246.94].forEach((f,i)=>layer('triangle',f,.030,(i-1)*.46,[filter('lowpass',620,.7)]));
        for (let d=.38; d<remaining-.12; d+=rnd(.48,1.14))
          hiss(.032,.061,d,{f:rnd(3500,6000),q:2.1,pan:rnd(-.9,.9),out:bed});
      } else if (tier==='epic') {
        const plasma=filter('lowpass',390,1.3); modulate(plasma.frequency,.19,220);
        modulate(layer('sawtooth',69,.088,-.32,[plasma]),.68,.024);
        modulate(layer('sine',138.6,.057,.36),.68,.019);
        modulate(layer('sine',34.5,.051,0),1.36,.032);
        for (let d=.23; d<remaining-1; d+=1.23)
          tone(554.4,1.2,'triangle',.037,d,{to:1108.8,a:.48,out:bed});
      } else {
        const send=c.createGain(); send.gain.value=.55; bed.connect(send); send.connect(roomSend());
        [130.81,196,246.94,293.66,329.63].forEach((f,i)=>{
          const pan=(i-2)*.37;
          layer('triangle',f,.046,pan);
          for (const vowel of [670,1220])
            layer('sawtooth',f*1.002,.073,-pan,[filter('bandpass',vowel+i*12,3.4)]);
        });
        if (offset<flip) {
          const crowd=layer('noise',0,.08,-.12,[filter('bandpass',710,.78)]);
          crowd.setValueAtTime(.08,now); crowd.linearRampToValueAtTime(.23,now+flip-offset);
          crowd.exponentialRampToValueAtTime(.0001,now+flip-offset+.34);
        }
        for (let i=0; i<6; i++) {
          const d=.28+1.37*i-offset;
          if (d>=0 && d<remaining) tone([1568,1975.53,2349.32][i%3],1.1,'sine',.028,d,{a:.025,out:bed});
        }
      }
    }
    function applause() {
      const start = c.currentTime, room = roomSend();
      const times = [];
      for (let i = 0; i < 140; i++) {
        const jitter = random();
        const offset = i < 32 ? 0.1 + (i + jitter) * 0.35 / 32 :
          i < 118 ? 0.45 + (i - 32 + jitter) * 2.15 / 86 : 2.6 + (i - 118 + jitter) * 1.6 / 22;
        const time = start + offset;
        const swell = Math.max(0.14, Math.min(1, 0.6 + (offset - 0.1) / 0.13, (4.2 - offset) / 1.45));
        const level = swell * rnd(0.62, 1.15), width = rnd(0.022, 0.038);
        const src = c.createBufferSource(), filter = c.createBiquadFilter(), gain = c.createGain(), pan = c.createStereoPanner();
        src.buffer = noise; filter.type = 'bandpass'; filter.frequency.value = rnd(950, 2300); filter.Q.value = rnd(0.6, 1.3);
        pan.pan.value = rnd(-0.85, 0.85);
        gain.gain.setValueAtTime(0.0001, time);
        gain.gain.linearRampToValueAtTime(level, time + 0.002);
        gain.gain.exponentialRampToValueAtTime(level * 0.09, time + 0.009);
        gain.gain.linearRampToValueAtTime(level * 0.78, time + 0.013);
        gain.gain.exponentialRampToValueAtTime(0.0001, time + width);
        src.connect(filter); filter.connect(gain); gain.connect(pan); pan.connect(bus); pan.connect(room);
        src.start(time, rnd(0, 0.8)); src.stop(time + width);
        times.push(offset);
      }
      // Overlapping vowel resonances give the claps a distant crowd behind them.
      [155, 196, 246, 294].forEach((pitch, i) => {
        const src = c.createOscillator(), voice = c.createGain(), at = start + 0.12 + i * 0.14;
        src.type = 'sawtooth'; src.frequency.setValueAtTime(pitch, at);
        src.frequency.linearRampToValueAtTime(pitch * 1.38, at + 0.85);
        src.frequency.linearRampToValueAtTime(pitch * 1.12, at + 2.8);
        [590, 1060].forEach(f => {
          const formant = c.createBiquadFilter();
          formant.type = 'bandpass'; formant.frequency.value = f + i * 42; formant.Q.value = 4;
          src.connect(formant); formant.connect(voice);
        });
        env(voice, at, 0.075, 0.42, 2.7); voice.connect(room); voice.connect(bus);
        src.start(at); src.stop(at + 3.34);
      });
      return times;
    }
    function playTierReveal(tier) {
      if (tier === 'chase') {
        [130.81, 196, 261.63, 329.63, 392, 523.25].forEach((f, i) => {
          tone(f, 1.85, 'sawtooth', 0.15, i * 0.022, { lp: 780, lpTo: 2800, a: 0.08, detune: i % 2 ? 4 : -4 });
          tone(f * 2, 1.45, 'triangle', 0.08, i * 0.022);
        });
        [523.25, 659.25, 783.99, 1046.5, 1318.51, 1567.98, 2093, 2637].forEach((f, i) =>
          tone(f, 0.92, 'sine', 0.10, i * 0.065));
        tone(65.41, 1.45, 'sine', 0.58);
        return applause();
      }
      if (tier === 'epic') {
        tone(98, 1.05, 'sine', 0.30, 0, { to: 49, glide: 0.5, a: 0.04 });
        [196, 233.08, 293.66, 392, 466.16].forEach((f, i) => {
          const major = i === 1 || i === 4 ? f * 2 ** (1 / 12) : f;
          tone(f, 1.35, 'sawtooth', 0.072, i * 0.018, { to: major, glide: 0.68, lp: 580, lpTo: 2950, a: 0.26 });
        });
        [783.99, 987.77, 1174.66, 1567.98].forEach((f, i) => tone(f, 0.85, 'sine', 0.055, 0.9 + i * 0.1));
      } else {
        const rare = tier === 'rare', notes = rare ? [392, 493.88, 587.33] : [1046.5, 1568];
        notes.forEach((f, i) => tone(f, rare ? 1.15 : 0.85, 'triangle', 0.075, i * 0.045, { lp: 2300, lpTo: 4700 }));
        if (rare) hiss(0.42, 0.018, 0.15, { type: 'highpass', f: 4200, fTo: 6900, a: 0.08 });
      }
      return [];
    }
    return { fadeOut, playFoilCharge, playShatter, playRise, playBeat, playTierChord, playTierAmbient, playFlip, playValueTick, playDockUnlock, playConfirm, playBalanceCredit, playWheelTick, playFoilRip, playSuspensePulse, playBoxUnseal, playTierReveal };
  }

  let enabled = true, live, context;
  function sound(name, args) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!enabled || !AC || navigator.userActivation?.hasBeenActive === false) return;
    if (!live) {
      try { context = new AC(); live = createVoices(context, Math.random); }
      catch (_) { return; } // Browsers without an available audio device can still run the theater.
    }
    if (context.state === 'suspended') context.resume().catch(() => {});
    return live[name](...args);
  }
  function fadeOut() { if (live) live.fadeOut(); }
  function setEnabled(flag) {
    enabled = !!flag;
    if (!enabled) fadeOut(); else sound('playDockUnlock', []);
  }
  const measuredTiers = new Map();
  async function renderTierAudioStats(tier) {
    const AC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    const film=window.PV_UNBOX_TIMELINE.timing(tier), revealOffset=film.flipAt-film.beat3;
    const c = new AC(2, 44100 * Math.ceil(film.length-film.beat3+5.5), 44100);
    let seed = 0x504156;
    const voices = createVoices(c, () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296));
    voices.playBeat(3); voices.playTierChord(tier); voices.playTierAmbient(tier);
    const pause=c.suspend(revealOffset), rendering=c.startRendering();
    await pause;
    voices.playFlip(); const bursts=voices.playTierReveal(tier);
    await c.resume();
    const buffer = await rendering, windowSize = 4410, rmsCurve = [];
    let peak = 0, last = 0, clippedSamples=0, energy=0;
    for (let i = 0; i < buffer.length; i += windowSize) {
      let sum = 0;
      for (let channel = 0; channel < 2; channel++) {
        const pcm = buffer.getChannelData(channel);
        for (let j = i; j < i + windowSize; j++) {
          const amp = Math.abs(pcm[j]);
          sum += amp * amp; peak = Math.max(peak, amp);
          if (amp>=1) clippedSamples++;
          if (amp > 0.0001) last = Math.max(last, j);
        }
      }
      rmsCurve.push(Number(Math.sqrt(sum / (2 * windowSize)).toFixed(5)));
      energy+=sum;
    }
    console.assert(peak > 0 && peak < .92 && !clippedSamples && (tier !== 'chase' || bursts.length === 140),
      'Tier reveal must be audible with headroom and Chase must include a crowd', tier, peak, bursts.length);
    const rms=Math.sqrt(energy/(2*buffer.length));
    measuredTiers.set(tier,{peak,rms});
    const levels=['base','rare','epic','chase'].map(t=>measuredTiers.get(t)).filter(Boolean);
    console.assert(levels.every((v,i)=>!i || (levels[i-1].peak<v.peak && levels[i-1].rms<v.rms)),
      'Tier mixes must increase in both peak and RMS', levels);
    return { tier, peak: Number(peak.toFixed(5)), duration: (last + 1) / c.sampleRate, rmsWindowSeconds: 0.1, rmsCurve,
      revealOffset, clippedSamples, rms,
      clapCount: bursts.length, clapTimes: bursts, clapsPerSecond: bursts.length / 4.1 };
  }
  const cues = {};
  for (const name of ['playFoilCharge', 'playShatter', 'playRise', 'playBeat', 'playTierChord', 'playTierAmbient', 'playFlip', 'playValueTick', 'playDockUnlock', 'playConfirm', 'playBalanceCredit', 'playWheelTick', 'playFoilRip', 'playSuspensePulse', 'playBoxUnseal', 'playTierReveal']) cues[name] = (...args) => sound(name, args);
  const C = () => window.PV_CEREMONY;
  return { ...cues, SOUND_ON_SVG, SOUND_MUTE_SVG, isEnabled: () => enabled, setEnabled, fadeOut, stopAll: fadeOut,
    renderTierAudioStats, playRevealChord: cues.playTierChord,
    bindSkipKey: function () {}, unbindSkipKey: function () {}, launchConfetti: function () {},
    runPackRipStage: function (c, p, s, w, cb) { if (C() && C().runPackRipStage) C().runPackRipStage(c, p, s, w, cb); else if (cb) cb(); }
  };
})();
