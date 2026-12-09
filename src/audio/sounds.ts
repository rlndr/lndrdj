/**
 * The built-in synth sound library. Every sound is built from oscillators and
 * noise at trigger time, so there are no sample files to download.
 *
 * Each sound reads its parameters through a `Vary` (see vary.ts), which gives
 * every sound an endless, repeatable set of numbered variations.
 *
 * Sounds take a BaseAudioContext so the same code can later render offline
 * (OfflineAudioContext) for WAV export.
 */
import { type Vary, createVary } from './vary';

export type Category = 'Drums' | 'Bass' | 'FX';

export interface VoiceHandle {
  /** Quickly silence the voice at `time` (used for open-hat choke). */
  choke?: (time: number) => void;
}

type PlayFn = (ctx: BaseAudioContext, out: AudioNode, t: number, vel: number, v: Vary) => VoiceHandle;

export interface SoundDef {
  name: string;
  category: Category;
  /** Extra search words. */
  tags: string;
  /** Hi-hat choke group: any hat silences a ringing open hat. */
  hat?: 'closed' | 'open';
  play: PlayFn;
}

const SILENT = 0.0001; // exponential ramps can't target 0

// ---------- building blocks ----------

const noiseCache = new WeakMap<BaseAudioContext, AudioBuffer>();

function noiseBuffer(ctx: BaseAudioContext): AudioBuffer {
  let buf = noiseCache.get(ctx);
  if (!buf) {
    buf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    noiseCache.set(ctx, buf);
  }
  return buf;
}

function noise(ctx: BaseAudioContext, t: number, dur: number): AudioBufferSourceNode {
  const src = ctx.createBufferSource();
  src.buffer = noiseBuffer(ctx);
  src.loop = true;
  // Random start offset so repeated hits don't sound identical.
  src.start(t, Math.random() * 1.5);
  src.stop(t + dur);
  return src;
}

function osc(ctx: BaseAudioContext, type: OscillatorType, freq: number, t: number, end: number): OscillatorNode {
  const o = ctx.createOscillator();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  o.start(t);
  o.stop(end + 0.05);
  return o;
}

/** Click-free attack, exponential decay. Returns the time the envelope finishes. */
function envelope(p: AudioParam, t: number, peak: number, attack: number, decay: number): number {
  p.setValueAtTime(0, t);
  p.linearRampToValueAtTime(peak, t + attack);
  p.exponentialRampToValueAtTime(SILENT, t + attack + decay);
  return t + attack + decay;
}

function gain(ctx: BaseAudioContext, value = 1): GainNode {
  const g = ctx.createGain();
  g.gain.value = value;
  return g;
}

function filter(ctx: BaseAudioContext, type: BiquadFilterType, freq: number, q = 1): BiquadFilterNode {
  const f = ctx.createBiquadFilter();
  f.type = type;
  f.frequency.value = freq;
  f.Q.value = q;
  return f;
}

/** Envelope-shaped gain node feeding `out`. */
function amp(ctx: BaseAudioContext, out: AudioNode, t: number, peak: number, attack: number, decay: number): [GainNode, number] {
  const g = gain(ctx, 0);
  const end = envelope(g.gain, t, peak, attack, decay);
  g.connect(out);
  return [g, end];
}

const curves = new Map<string, Float32Array<ArrayBuffer>>();
function cachedCurve(key: string, fn: (x: number) => number): Float32Array<ArrayBuffer> {
  let curve = curves.get(key);
  if (!curve) {
    curve = new Float32Array(1024);
    for (let i = 0; i < curve.length; i++) curve[i] = fn((i / (curve.length - 1)) * 2 - 1);
    curves.set(key, curve);
  }
  return curve;
}

/** Soft-clipping distortion. */
function drive(ctx: BaseAudioContext, amount: number): WaveShaperNode {
  const a = Math.max(0.5, Math.round(amount * 4) / 4);
  const s = ctx.createWaveShaper();
  s.curve = cachedCurve(`drive:${a}`, (x) => Math.tanh(a * x) / Math.tanh(a));
  return s;
}

/** Bit-crusher: quantizes the waveform to a few levels. */
function crush(ctx: BaseAudioContext, levels: number): WaveShaperNode {
  const n = Math.max(2, Math.round(levels));
  const s = ctx.createWaveShaper();
  s.curve = cachedCurve(`crush:${n}`, (x) => Math.round(x * n) / n);
  return s;
}

/** Wraps the output in a gain node that can be faded out quickly (choke). */
function chokeable(ctx: BaseAudioContext, out: AudioNode): { node: GainNode; handle: VoiceHandle } {
  const node = gain(ctx);
  node.connect(out);
  return {
    node,
    handle: {
      choke(time) {
        node.gain.setValueAtTime(1, time);
        node.gain.setTargetAtTime(0, time, 0.008);
      },
    },
  };
}

/** Musical note frequencies for basses (F1 is the drum & bass favourite). */
const NOTES = { E1: 41.2, F1: 43.65, G1: 49.0, A1: 55.0, Bb1: 58.27, C2: 65.41, D2: 73.42 };
const BASS_NOTES = Object.values(NOTES);

// ---------- drums ----------

function kick(d: { f0: number; f1: number; sweep: number; decay: number; drive: number; click: number }): PlayFn {
  return (ctx, out, t, vel, v) => {
    const f0 = v.around(d.f0, 0.3);
    const f1 = v.around(d.f1, 0.2);
    const decay = v.around(d.decay, 0.35);
    const o = osc(ctx, 'sine', f0, t, t + decay + 0.01);
    o.frequency.exponentialRampToValueAtTime(f1 * 1.15, t + v.around(d.sweep, 0.4));
    o.frequency.exponentialRampToValueAtTime(f1, t + decay);
    const [a] = amp(ctx, out, t, vel, 0.002, decay);
    o.connect(drive(ctx, v.around(d.drive, 0.5))).connect(a);

    // Short noise click for the beater attack.
    const [c] = amp(ctx, out, t, vel * v.around(d.click, 0.6), 0.001, 0.008);
    noise(ctx, t, 0.02).connect(filter(ctx, 'highpass', 2500)).connect(c);
    return {};
  };
}

function snare(d: { tone: number; noiseDecay: number; hp: number; toneDecay: number; noise: number; body: number }): PlayFn {
  return (ctx, out, t, vel, v) => {
    const [na] = amp(ctx, out, t, vel * d.noise, 0.001, v.around(d.noiseDecay, 0.4));
    noise(ctx, t, 0.4).connect(filter(ctx, 'highpass', v.around(d.hp, 0.4))).connect(na);

    const tone = v.around(d.tone, 0.25);
    const toneDecay = v.around(d.toneDecay, 0.4);
    const [ba, end] = amp(ctx, out, t, vel * d.body, 0.001, toneDecay);
    const body = osc(ctx, 'triangle', tone, t, end);
    body.frequency.exponentialRampToValueAtTime(tone * 0.75, t + 0.06);
    body.connect(ba);
    return {};
  };
}

const clap: PlayFn = (ctx, out, t, vel, v) => {
  const bursts = v.int(3, 2, 5);
  const gap = v.around(0.011, 0.3);
  const g = gain(ctx, 0);
  const p = g.gain;
  // A few quick bursts (several hands) followed by a reverb-ish tail.
  for (let i = 0; i < bursts; i++) {
    const bt = t + i * gap;
    p.setValueAtTime(0, bt);
    p.linearRampToValueAtTime(vel, bt + 0.001);
    p.exponentialRampToValueAtTime(vel * 0.1, bt + gap * 0.9);
  }
  const tail = t + bursts * gap;
  p.setValueAtTime(0, tail);
  p.linearRampToValueAtTime(vel * 0.8, tail + 0.001);
  p.exponentialRampToValueAtTime(SILENT, tail + v.around(0.22, 0.4));
  noise(ctx, t, 0.6).connect(filter(ctx, 'bandpass', v.around(1100, 0.3), 1.2)).connect(g).connect(out);
  return {};
};

/** Classic 808-style metallic tone: six detuned square waves, band-passed high. */
function hat(decay: number): PlayFn {
  return (ctx, out, t, vel, v) => {
    const { node, handle } = chokeable(ctx, out);
    const [a, end] = amp(ctx, node, t, vel * 0.5, 0.001, v.around(decay, 0.4));
    const bp = filter(ctx, 'bandpass', v.around(10000, 0.2), 0.8);
    bp.connect(filter(ctx, 'highpass', 7000)).connect(a);
    const base = v.around(40, 0.15);
    for (const ratio of [2, 3, 4.16, 5.43, 6.79, 8.21]) osc(ctx, 'square', base * ratio, t, end).connect(bp);
    return handle;
  };
}

const tom: PlayFn = (ctx, out, t, vel, v) => {
  const f0 = v.around(240, 0.35);
  const [a, end] = amp(ctx, out, t, vel * 0.9, 0.002, v.around(0.35, 0.4));
  const o = osc(ctx, 'sine', f0, t, end);
  o.frequency.exponentialRampToValueAtTime(f0 * 0.46, t + 0.25);
  o.connect(a);
  return {};
};

const rim: PlayFn = (ctx, out, t, vel, v) => {
  const [a, end] = amp(ctx, out, t, vel * 0.6, 0.0005, v.around(0.035, 0.4));
  const hp = filter(ctx, 'highpass', 400);
  hp.connect(a);
  osc(ctx, 'triangle', v.around(1700, 0.2), t, end).connect(hp);
  osc(ctx, 'triangle', v.around(460, 0.2), t, end).connect(hp);
  return {};
};

const cowbell: PlayFn = (ctx, out, t, vel, v) => {
  const g = gain(ctx, 0);
  // Sharp initial drop, then a longer ring.
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(vel * 0.35, t + 0.001);
  g.gain.exponentialRampToValueAtTime(vel * 0.1, t + 0.05);
  const end = t + v.around(0.3, 0.4);
  g.gain.exponentialRampToValueAtTime(SILENT, end);
  const bp = filter(ctx, 'bandpass', 2640, 1);
  bp.connect(g).connect(out);
  const f = v.around(540, 0.2);
  osc(ctx, 'square', f, t, end).connect(bp);
  osc(ctx, 'square', f * 1.48, t, end).connect(bp);
  return {};
};

const shaker: PlayFn = (ctx, out, t, vel, v) => {
  const [a] = amp(ctx, out, t, vel * 0.8, v.around(0.02, 0.5), v.around(0.07, 0.5));
  noise(ctx, t, 0.2).connect(filter(ctx, 'bandpass', v.around(6500, 0.3), 1.5)).connect(a);
  return {};
};

// ---------- bass ----------

/** Drum & bass "Reese": detuned saws through a resonant low-pass, plus a sine sub. */
const reese: PlayFn = (ctx, out, t, vel, v) => {
  const root = v.pick(NOTES.F1, BASS_NOTES);
  const length = v.around(0.45, 0.5);
  const detune = v.around(14, 0.6);
  const lp = filter(ctx, 'lowpass', 1800, 6);
  lp.frequency.setValueAtTime(v.around(1800, 0.5), t);
  lp.frequency.exponentialRampToValueAtTime(v.around(260, 0.4), t + length * 0.8);

  const g = gain(ctx, 0);
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(vel * 0.45, t + 0.005);
  g.gain.setValueAtTime(vel * 0.45, t + length * 0.33);
  g.gain.exponentialRampToValueAtTime(SILENT, t + length);
  lp.connect(drive(ctx, 1.5)).connect(g).connect(out);

  const end = t + length;
  for (const d of [-detune, 0, detune]) {
    const saw = osc(ctx, 'sawtooth', root * 2, t, end);
    saw.detune.value = d;
    saw.connect(lp);
  }
  osc(ctx, 'sine', root, t, end).connect(gain(ctx, 0.8)).connect(g);
  return {};
};

/** 808-style sub bass: a sine with a pitch glide and a touch of drive. */
const sub: PlayFn = (ctx, out, t, vel, v) => {
  const root = v.pick(NOTES.F1, BASS_NOTES);
  const [a, end] = amp(ctx, out, t, vel * 0.8, 0.003, v.around(0.8, 0.5));
  const o = osc(ctx, 'sine', root * v.around(2, 0.3), t, end);
  o.frequency.exponentialRampToValueAtTime(root, t + v.around(0.05, 0.6));
  o.connect(drive(ctx, v.around(2, 0.6))).connect(a);
  return {};
};

/** Dubstep-style wobble: saw + square through a low-pass swept by an LFO. */
const wobble: PlayFn = (ctx, out, t, vel, v) => {
  const root = v.pick(NOTES.F1, BASS_NOTES);
  const length = v.around(0.6, 0.4);
  const end = t + length;
  const lp = filter(ctx, 'lowpass', v.around(500, 0.4), v.around(8, 0.5));

  const lfo = osc(ctx, 'sine', v.around(6, 0.6), t, end);
  lfo.connect(gain(ctx, v.around(450, 0.4))).connect(lp.frequency);

  const g = gain(ctx, 0);
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(vel * 0.5, t + 0.01);
  g.gain.setValueAtTime(vel * 0.5, end - 0.06);
  g.gain.exponentialRampToValueAtTime(SILENT, end);
  lp.connect(drive(ctx, 2)).connect(g).connect(out);

  osc(ctx, 'sawtooth', root * 2, t, end).connect(lp);
  osc(ctx, 'square', root, t, end).connect(gain(ctx, 0.6)).connect(lp);
  return {};
};

/** Acid bass: a squelchy resonant filter sweep (303 style). */
const acid: PlayFn = (ctx, out, t, vel, v) => {
  const root = v.pick(NOTES.A1, BASS_NOTES) * v.pick(2, [1, 2, 2, 3, 4]);
  const length = v.around(0.25, 0.4);
  const lp = filter(ctx, 'lowpass', 200, v.around(14, 0.4));
  lp.frequency.setValueAtTime(v.around(2600, 0.5), t);
  lp.frequency.exponentialRampToValueAtTime(220, t + length * 0.8);
  const [a, end] = amp(ctx, out, t, vel * 0.55, 0.003, length);
  lp.connect(drive(ctx, 2.5)).connect(a);
  osc(ctx, v.pick<OscillatorType>('sawtooth', ['sawtooth', 'square']), root, t, end).connect(lp);
  return {};
};

// ---------- sci-fi FX ----------

/** Laser: a wave diving in pitch with an FM wobble. */
const zap: PlayFn = (ctx, out, t, vel, v) => {
  const f0 = v.around(2600, 0.5);
  const [a, end] = amp(ctx, out, t, vel * 0.3, 0.002, v.around(0.22, 0.5));
  const o = osc(ctx, v.pick<OscillatorType>('square', ['square', 'sawtooth', 'triangle']), f0, t, end);
  o.frequency.exponentialRampToValueAtTime(v.around(110, 0.5), t + (end - t) * 0.9);
  const mod = osc(ctx, 'sine', v.around(70, 0.7), t, end);
  mod.connect(gain(ctx, v.around(400, 0.6))).connect(o.frequency);
  o.connect(filter(ctx, 'lowpass', 5000)).connect(a);
  return {};
};

/** Riser: noise and saws sweeping up, ending in a hard cut. */
const riser: PlayFn = (ctx, out, t, vel, v) => {
  const length = v.around(2, 0.4);
  const end = t + length;
  const g = gain(ctx, 0);
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(vel * 0.35, end - 0.02);
  g.gain.linearRampToValueAtTime(0, end);
  g.connect(out);

  const bp = filter(ctx, 'bandpass', 300, v.around(2, 0.5));
  bp.frequency.setValueAtTime(v.around(300, 0.4), t);
  bp.frequency.exponentialRampToValueAtTime(v.around(7000, 0.3), end);
  noise(ctx, t, length).connect(bp).connect(g);

  const lo = v.around(110, 0.5);
  for (const d of [-8, 8]) {
    const s = osc(ctx, 'sawtooth', lo, t, end);
    s.detune.value = d;
    s.frequency.exponentialRampToValueAtTime(lo * v.around(12, 0.4), end);
    s.connect(gain(ctx, 0.25)).connect(g);
  }
  return {};
};

/** Downlifter: the reverse of a riser, falling away. */
const downlifter: PlayFn = (ctx, out, t, vel, v) => {
  const length = v.around(1.5, 0.4);
  const end = t + length;
  const [g] = amp(ctx, out, t, vel * 0.4, 0.01, length);
  const lp = filter(ctx, 'lowpass', 8000, 3);
  lp.frequency.setValueAtTime(v.around(8000, 0.3), t);
  lp.frequency.exponentialRampToValueAtTime(200, end);
  noise(ctx, t, length).connect(lp).connect(g);
  const s = osc(ctx, 'sawtooth', v.around(1200, 0.4), t, end);
  s.frequency.exponentialRampToValueAtTime(v.around(50, 0.4), end);
  s.connect(gain(ctx, 0.3)).connect(g);
  return {};
};

/** Red alert: two-tone alarm or rising siren. */
const alarm: PlayFn = (ctx, out, t, vel, v) => {
  const length = v.around(0.8, 0.4);
  const end = t + length;
  const g = gain(ctx, 0);
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(vel * 0.22, t + 0.01);
  g.gain.setValueAtTime(vel * 0.22, end - 0.05);
  g.gain.linearRampToValueAtTime(0, end);
  g.connect(out);

  const hi = v.around(880, 0.4);
  const lo = hi * v.num(0.75, 0.6, 0.85);
  const o = osc(ctx, v.pick<OscillatorType>('square', ['square', 'sawtooth']), hi, t, end);
  if (v.pick('twoTone', ['twoTone', 'siren']) === 'twoTone') {
    const half = 1 / v.around(8, 0.4);
    for (let i = 0, tt = t; tt < end; i++, tt += half) o.frequency.setValueAtTime(i % 2 ? lo : hi, tt);
  } else {
    o.frequency.setValueAtTime(lo, t);
    o.frequency.linearRampToValueAtTime(hi * 1.3, end);
  }
  o.connect(filter(ctx, 'lowpass', 3000)).connect(g);
  return {};
};

/** Computer bleeps: a short burst of random notes from a pentatonic scale. */
const bleeps: PlayFn = (ctx, out, t, vel, v) => {
  const count = v.int(6, 3, 10);
  const len = v.around(0.04, 0.4);
  const base = v.around(880, 0.3);
  const scale = [1, 9 / 8, 5 / 4, 3 / 2, 5 / 3, 2, 9 / 4, 5 / 2];
  const type = v.pick<OscillatorType>('square', ['square', 'sine', 'triangle']);
  for (let i = 0; i < count; i++) {
    const nt = t + i * len;
    if (v.rand() < 0.15) continue; // the odd gap makes it feel like data
    const [a, end] = amp(ctx, out, nt, vel * 0.35, 0.002, len * 0.8);
    osc(ctx, type, base * scale[Math.floor(v.rand() * scale.length)], nt, end).connect(a);
  }
  return {};
};

/** Sonar ping: a pure tone with fading echoes. */
const sonar: PlayFn = (ctx, out, t, vel, v) => {
  const f = v.around(1200, 0.5);
  const echo = v.around(0.22, 0.4);
  const echoes = v.int(4, 2, 6);
  for (let i = 0; i <= echoes; i++) {
    const et = t + i * echo;
    const [a, end] = amp(ctx, out, et, vel * 0.35 * 0.5 ** i, 0.003, v.around(0.6, 0.4));
    const o = osc(ctx, 'sine', f, et, end);
    o.frequency.exponentialRampToValueAtTime(f * 0.97, end);
    o.connect(a);
  }
  return {};
};

/** Impact: sub drop plus a filtered noise crash. */
const impact: PlayFn = (ctx, out, t, vel, v) => {
  const [sa, send] = amp(ctx, out, t, vel * 0.9, 0.003, v.around(1, 0.4));
  const o = osc(ctx, 'sine', v.around(90, 0.3), t, send);
  o.frequency.exponentialRampToValueAtTime(v.around(30, 0.2), send);
  o.connect(drive(ctx, 2)).connect(sa);

  const crashLen = v.around(1.2, 0.4);
  const [na] = amp(ctx, out, t, vel * 0.5, 0.002, crashLen);
  const lp = filter(ctx, 'lowpass', 6000);
  lp.frequency.setValueAtTime(v.around(6000, 0.4), t);
  lp.frequency.exponentialRampToValueAtTime(300, t + crashLen);
  noise(ctx, t, crashLen + 0.1).connect(lp).connect(na);
  return {};
};

/** Warp drive: FM tone whose pitch and modulation spiral upward. */
const warp: PlayFn = (ctx, out, t, vel, v) => {
  const length = v.around(0.9, 0.4);
  const end = t + length;
  const [a] = amp(ctx, out, t, vel * 0.3, 0.05, length);
  const f0 = v.around(100, 0.4);
  const carrier = osc(ctx, 'sine', f0, t, end);
  carrier.frequency.exponentialRampToValueAtTime(f0 * v.around(8, 0.5), end);
  const mod = osc(ctx, 'sine', v.around(50, 0.5), t, end);
  mod.frequency.exponentialRampToValueAtTime(v.around(2000, 0.5), end);
  const depth = gain(ctx, 300);
  depth.gain.setValueAtTime(300, t); // anchor the ramp at the note start
  depth.gain.linearRampToValueAtTime(v.around(1500, 0.5), end);
  mod.connect(depth).connect(carrier.frequency);
  carrier.connect(a);
  return {};
};

/** Glitch: a stutter of crushed noise bursts and blips. */
const glitch: PlayFn = (ctx, out, t, vel, v) => {
  const slices = v.int(8, 5, 12);
  const crusher = crush(ctx, v.int(6, 3, 12));
  const g = gain(ctx, vel * 0.45);
  crusher.connect(g).connect(out);
  let nt = t;
  for (let i = 0; i < slices; i++) {
    const len = 0.015 + v.rand() * 0.03;
    const r = v.rand();
    if (r < 0.4) {
      const [a] = amp(ctx, crusher, nt, 1, 0.001, len);
      noise(ctx, nt, len + 0.01).connect(a);
    } else if (r < 0.85) {
      const [a, end] = amp(ctx, crusher, nt, 0.8, 0.001, len);
      osc(ctx, 'square', 200 + v.rand() * 3000, nt, end).connect(a);
    }
    nt += len;
  }
  return {};
};

// ---------- the library ----------

export const SOUNDS = {
  kick: { name: 'Kick', category: 'Drums', tags: 'bass drum punchy', play: kick({ f0: 170, f1: 45, sweep: 0.08, decay: 0.45, drive: 2.5, click: 0.25 }) },
  kick808: { name: '808 Boom', category: 'Drums', tags: 'kick bass drum long sub trap', play: kick({ f0: 120, f1: 42, sweep: 0.12, decay: 1.3, drive: 1.5, click: 0.1 }) },
  kickhard: { name: 'Hard Kick', category: 'Drums', tags: 'kick bass drum distorted techno gabber', play: kick({ f0: 260, f1: 52, sweep: 0.05, decay: 0.35, drive: 8, click: 0.4 }) },
  snare: { name: 'Snare', category: 'Drums', tags: 'backbeat', play: snare({ tone: 220, noiseDecay: 0.18, hp: 1200, toneDecay: 0.1, noise: 0.7, body: 0.6 }) },
  snaredb: { name: 'DnB Snare', category: 'Drums', tags: 'snare tight crack drum and bass jungle', play: snare({ tone: 300, noiseDecay: 0.12, hp: 2200, toneDecay: 0.07, noise: 0.75, body: 0.65 }) },
  clap: { name: 'Clap', category: 'Drums', tags: 'hand', play: clap },
  hat: { name: 'Hat', category: 'Drums', tags: 'hihat closed cymbal', hat: 'closed', play: hat(0.05) },
  openhat: { name: 'Open Hat', category: 'Drums', tags: 'hihat cymbal', hat: 'open', play: hat(0.35) },
  tom: { name: 'Tom', category: 'Drums', tags: 'drum fill', play: tom },
  rim: { name: 'Rimshot', category: 'Drums', tags: 'rim click stick perc', play: rim },
  cowbell: { name: 'Cowbell', category: 'Drums', tags: 'bell perc 808', play: cowbell },
  shaker: { name: 'Shaker', category: 'Drums', tags: 'perc maraca', play: shaker },

  reese: { name: 'Reese Bass', category: 'Bass', tags: 'drum and bass dnb detuned saw neuro', play: reese },
  sub: { name: 'Sub 808', category: 'Bass', tags: 'sub sine trap glide', play: sub },
  wobble: { name: 'Wobble Bass', category: 'Bass', tags: 'dubstep lfo growl', play: wobble },
  acid: { name: 'Acid Bass', category: 'Bass', tags: '303 squelch resonant', play: acid },

  zap: { name: 'Laser Zap', category: 'FX', tags: 'sci-fi laser pew shoot', play: zap },
  riser: { name: 'Riser', category: 'FX', tags: 'sci-fi build up sweep uplifter', play: riser },
  downlifter: { name: 'Downlifter', category: 'FX', tags: 'sci-fi fall sweep down', play: downlifter },
  alarm: { name: 'Red Alert', category: 'FX', tags: 'sci-fi alarm siren warning', play: alarm },
  bleeps: { name: 'Computer Bleeps', category: 'FX', tags: 'sci-fi data robot beep blip', play: bleeps },
  sonar: { name: 'Sonar Ping', category: 'FX', tags: 'sci-fi submarine echo ping', play: sonar },
  impact: { name: 'Impact', category: 'FX', tags: 'sci-fi boom hit crash drop', play: impact },
  warp: { name: 'Warp Drive', category: 'FX', tags: 'sci-fi spaceship engine fm teleport', play: warp },
  glitch: { name: 'Glitch', category: 'FX', tags: 'sci-fi stutter bitcrush digital', play: glitch },
} satisfies Record<string, SoundDef>;

export type SynthId = keyof typeof SOUNDS;

export function isSynthId(id: unknown): id is SynthId {
  return typeof id === 'string' && Object.hasOwn(SOUNDS, id);
}

export function soundDef(id: SynthId): SoundDef {
  return SOUNDS[id];
}

/** Plays synth sound `id`, variation `variation`, into `out` at `t`. */
export function playSynth(ctx: BaseAudioContext, out: AudioNode, id: SynthId, variation: number, t: number, vel: number): VoiceHandle {
  return (SOUNDS[id] as SoundDef).play(ctx, out, t, vel, createVary(id, variation));
}
