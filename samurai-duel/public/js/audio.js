// Tiny synthesized sound kit (no asset files needed).
let ctx = null, master = null, noiseBuf = null;

export function initAudio() {
  if (ctx) { ctx.resume(); return; }
  ctx = new (window.AudioContext || window.webkitAudioContext)();
  master = ctx.createGain();
  master.gain.value = 0.5;
  master.connect(ctx.destination);
  noiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
  const d = noiseBuf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
}

function noise(dur, { type = 'bandpass', f0 = 1000, f1 = 1000, q = 1, gain = 0.5, attack = 0.005 } = {}) {
  if (!ctx) return;
  const t = ctx.currentTime;
  const src = ctx.createBufferSource(); src.buffer = noiseBuf;
  const filt = ctx.createBiquadFilter(); filt.type = type; filt.Q.value = q;
  filt.frequency.setValueAtTime(f0, t); filt.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(gain, t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  src.connect(filt).connect(g).connect(master);
  src.start(t, Math.random() * 0.5); src.stop(t + dur + 0.05);
}

function tone(freq, dur, { type = 'sine', gain = 0.3, f1 = null, delay = 0 } = {}) {
  if (!ctx) return;
  const t = ctx.currentTime + delay;
  const o = ctx.createOscillator(); o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (f1) o.frequency.exponentialRampToValueAtTime(f1, t + dur);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(gain, t + 0.005);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(master);
  o.start(t); o.stop(t + dur + 0.05);
}

export const sfx = {
  swish(speed = 0.5) { noise(0.12 + (1 - speed) * 0.15, { f0: 500, f1: 3500 + speed * 3000, q: 2, gain: 0.25 + speed * 0.3 }); },
  clang() {
    for (const f of [1250, 1870, 2630, 3950]) tone(f * (0.97 + Math.random() * 0.06), 0.6, { type: 'triangle', gain: 0.12 });
    noise(0.08, { type: 'highpass', f0: 3000, f1: 3000, gain: 0.5 });
  },
  slice(power = 1) {
    noise(0.18, { f0: 2500, f1: 400, q: 0.8, gain: 0.5 });
    tone(140, 0.18, { type: 'sine', gain: 0.4 * Math.min(1.5, power), f1: 50 });
  },
  sever() {
    noise(0.3, { f0: 4000, f1: 300, q: 0.7, gain: 0.6 });
    tone(90, 0.35, { type: 'square', gain: 0.15, f1: 35 });
    noise(0.5, { type: 'lowpass', f0: 800, f1: 200, gain: 0.35, attack: 0.05 }); // wet spray
  },
  jab() { noise(0.08, { f0: 900, f1: 2200, q: 1.5, gain: 0.2 }); },
  punch(power = 1) {
    tone(110, 0.14, { gain: 0.45 * Math.min(1.5, power), f1: 45 });
    noise(0.09, { type: 'lowpass', f0: 1400, f1: 200, gain: 0.5 });
    if (power > 2) noise(0.05, { type: 'highpass', f0: 2500, f1: 1800, gain: 0.35 }); // crack
  },
  creak() { tone(180, 0.5, { type: 'sawtooth', gain: 0.03, f1: 240 }); },
  twang() {
    tone(330, 0.25, { type: 'triangle', gain: 0.25, f1: 160 });
    noise(0.25, { f0: 2000, f1: 600, q: 3, gain: 0.15 });
  },
  thud() { tone(70, 0.3, { gain: 0.5, f1: 35 }); noise(0.12, { type: 'lowpass', f0: 500, f1: 100, gain: 0.4 }); },
  whiff() { noise(0.22, { f0: 300, f1: 1500, q: 1, gain: 0.15 }); },
  step() { noise(0.15, { f0: 600, f1: 200, gain: 0.15 }); },
  // cheerful pentatonic jingle
  jingle(win = true) {
    const notes = win ? [523, 587, 659, 784, 880, 1047] : [659, 587, 523, 440, 392];
    notes.forEach((f, i) => tone(f, 0.35, { type: 'triangle', gain: 0.18, delay: i * 0.11 }));
  },
  gong() { tone(110, 2.2, { type: 'sine', gain: 0.4, f1: 100 }); tone(220, 1.6, { type: 'triangle', gain: 0.1 }); tone(331, 1.2, { gain: 0.08 }); },
};
