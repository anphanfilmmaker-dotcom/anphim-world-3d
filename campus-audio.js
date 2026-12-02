/**
 * campus-audio.js
 * Lightweight procedural Web Audio soundscape inspired by Earshot:
 * - Crisp glass-marimba UI clicks, pitched floor-switch chimes, cozy cutaway swells
 * - Optional gentle riverside breeze & water ambient bed
 * - Zero external audio assets; unlocks safely on first user gesture.
 */
const SOUND_KEY = 'anphim.campus.soundOn';

export function createCampusAudio() {
  let ctx = null;
  let master = null;
  let ambientGain = null;
  let ambientRunning = false;
  let enabled = (() => {
    try {
      const saved = localStorage.getItem(SOUND_KEY);
      return saved === null ? true : saved === '1';
    } catch { return true; }
  })();

  function ensureContext() {
    if (!enabled) return null;
    if (typeof window === 'undefined') return null;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    if (!ctx) {
      ctx = new AC();
      master = ctx.createGain();
      master.gain.value = 0.28;
      master.connect(ctx.destination);
    }
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    return ctx;
  }

  function startAmbient() {
    if (!enabled || ambientRunning) return;
    const c = ensureContext();
    if (!c) return;
    try {
      // Soft procedural river-and-breeze pink noise filtered smoothly
      const len = c.sampleRate * 3;
      const buf = c.createBuffer(1, len, c.sampleRate);
      const data = buf.getChannelData(0);
      let b0 = 0, b1 = 0, b2 = 0;
      for (let i = 0; i < len; i++) {
        const white = Math.random() * 2 - 1;
        b0 = 0.997 * b0 + white * 0.029;
        b1 = 0.985 * b1 + white * 0.032;
        b2 = 0.950 * b2 + white * 0.048;
        data[i] = (b0 + b1 + b2 + white * 0.015) * 0.45;
      }
      const src = c.createBufferSource();
      src.buffer = buf;
      src.loop = true;

      const filter = c.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = 460;
      filter.Q.value = 0.7;

      const lfo = c.createOscillator();
      lfo.frequency.value = 0.14;
      const lfoGain = c.createGain();
      lfoGain.gain.value = 140;
      lfo.connect(lfoGain);
      lfoGain.connect(filter.frequency);

      ambientGain = c.createGain();
      ambientGain.gain.setValueAtTime(0.0001, c.currentTime);
      ambientGain.gain.exponentialRampToValueAtTime(0.07, c.currentTime + 1.2);

      src.connect(filter);
      filter.connect(ambientGain);
      ambientGain.connect(master);
      src.start();
      lfo.start();
      ambientRunning = true;
    } catch { /* ignore audio restrictions */ }
  }

  function tone(freq, dur = 0.10, type = 'sine', vol = 0.30, delay = 0, slideTo = null) {
    const c = ensureContext();
    if (!c) return;
    const t0 = c.currentTime + delay;
    const osc = c.createOscillator();
    const g = c.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(vol, t0 + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g);
    g.connect(master);
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);
  }

  // Unlock smoothly on first pointer interaction
  if (typeof window !== 'undefined') {
    const unlock = () => {
      if (enabled) {
        ensureContext();
        startAmbient();
      }
      window.removeEventListener('pointerdown', unlock);
    };
    window.addEventListener('pointerdown', unlock, {passive: true});
  }

  return {
    get enabled() { return enabled; },
    setEnabled(next) {
      enabled = !!next;
      try { localStorage.setItem(SOUND_KEY, enabled ? '1' : '0'); } catch {}
      if (master && ctx) {
        master.gain.setTargetAtTime(enabled ? 0.28 : 0.0001, ctx.currentTime, 0.08);
      }
      if (enabled) {
        ensureContext();
        startAmbient();
        this.playClick();
      }
      return enabled;
    },
    toggle() { return this.setEnabled(!enabled); },
    playClick() {
      tone(680, 0.055, 'triangle', 0.22, 0, 520);
    },
    playFloor(index = 0) {
      const notes = [523.25, 587.33, 659.25, 783.99];
      const f = notes[Math.max(0, Math.min(notes.length - 1, index))];
      tone(f, 0.14, 'sine', 0.26, 0, f * 1.015);
      tone(f * 2, 0.09, 'triangle', 0.08, 0.015);
    },
    playCutaway(open = true) {
      if (open) {
        tone(392.0, 0.16, 'sine', 0.18, 0);
        tone(523.25, 0.18, 'sine', 0.20, 0.05);
        tone(659.25, 0.24, 'triangle', 0.16, 0.10);
      } else {
        tone(523.25, 0.14, 'sine', 0.16, 0, 392.0);
        tone(392.0, 0.18, 'sine', 0.14, 0.05, 329.63);
      }
    },
    playChime() {
      tone(587.33, 0.16, 'sine', 0.20, 0);
      tone(880.0, 0.26, 'sine', 0.18, 0.07);
    }
  };
}
