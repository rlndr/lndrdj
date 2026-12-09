/**
 * Synthesized drum & FX voices. Every sound is built from oscillators and noise
 * at trigger time, so there are no sample files to download.
 *
 * Voices take a BaseAudioContext so the same code can later render offline
 * (OfflineAudioContext) for WAV export.
 */

export const VOICE_IDS = ['kick', 'snare', 'clap', 'hat', 'openhat', 'tom', 'reese', 'zap'] as const;
export type VoiceId = (typeof VOICE_IDS)[number];

export function isVoiceId(v: unknown): v is VoiceId {
  return typeof v === 'string' && (VOICE_IDS as readonly string[]).includes(v);
}

export interface VoiceHandle {
  /** Quickly silence the voice at `time` (used for open-hat choke). */
  choke?: (time: number) => void;
}

type VoiceFn = (ctx: BaseAudioContext, out: AudioNode, t: number, vel: number) => VoiceHandle;

const SILENT = 0.0001; // exponential ramps can't target 0

// ---------- helpers ----------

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
  // Random start offset so repeated hits don't sound identical.
  src.start(t, Math.random() * 1.5);
  src.stop(t + dur);
  return src;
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

const driveCurves = new Map<number, Float32Array<ArrayBuffer>>();
function driveCurve(amount: number): Float32Array<ArrayBuffer> {
  let curve = driveCurves.get(amount);
  if (!curve) {
    curve = new Float32Array(1024);
    for (let i = 0; i < curve.length; i++) {
      const x = (i / (curve.length - 1)) * 2 - 1;
      curve[i] = Math.tanh(amount * x) / Math.tanh(amount);
    }
    driveCurves.set(amount, curve);
  }
  return curve;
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

// ---------- voices ----------

const kick: VoiceFn = (ctx, out, t, vel) => {
  const osc = ctx.createOscillator();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(170, t);
  osc.frequency.exponentialRampToValueAtTime(50, t + 0.08);
  osc.frequency.exponentialRampToValueAtTime(42, t + 0.4);

  const shaper = ctx.createWaveShaper();
  shaper.curve = driveCurve(2.5);

  const amp = gain(ctx, 0);
  const end = envelope(amp.gain, t, vel, 0.002, 0.45);
  osc.connect(shaper).connect(amp).connect(out);
  osc.start(t);
  osc.stop(end + 0.05);

  // Short noise click for the beater attack.
  const click = noise(ctx, t, 0.02);
  const clickAmp = gain(ctx, 0);
  envelope(clickAmp.gain, t, vel * 0.25, 0.001, 0.008);
  click.connect(filter(ctx, 'highpass', 2500)).connect(clickAmp).connect(out);
  return {};
};

const snare: VoiceFn = (ctx, out, t, vel) => {
  const n = noise(ctx, t, 0.3);
  const nAmp = gain(ctx, 0);
  envelope(nAmp.gain, t, vel * 0.7, 0.001, 0.18);
  n.connect(filter(ctx, 'highpass', 1200)).connect(nAmp).connect(out);

  const body = ctx.createOscillator();
  body.type = 'triangle';
  body.frequency.setValueAtTime(220, t);
  body.frequency.exponentialRampToValueAtTime(160, t + 0.06);
  const bAmp = gain(ctx, 0);
  const end = envelope(bAmp.gain, t, vel * 0.6, 0.001, 0.1);
  body.connect(bAmp).connect(out);
  body.start(t);
  body.stop(end + 0.05);
  return {};
};

const clap: VoiceFn = (ctx, out, t, vel) => {
  const n = noise(ctx, t, 0.35);
  const amp = gain(ctx, 0);
  const p = amp.gain;
  // Three quick bursts (several hands) followed by a reverb-ish tail.
  for (let i = 0; i < 3; i++) {
    const bt = t + i * 0.011;
    p.setValueAtTime(0, bt);
    p.linearRampToValueAtTime(vel, bt + 0.001);
    p.exponentialRampToValueAtTime(vel * 0.1, bt + 0.01);
  }
  const tail = t + 0.033;
  p.setValueAtTime(0, tail);
  p.linearRampToValueAtTime(vel * 0.8, tail + 0.001);
  p.exponentialRampToValueAtTime(SILENT, tail + 0.22);
  n.connect(filter(ctx, 'bandpass', 1100, 1.2)).connect(amp).connect(out);
  return {};
};

/** Classic 808-style metallic tone: six detuned square waves, band-passed high. */
function metallicHat(ctx: BaseAudioContext, out: AudioNode, t: number, vel: number, decay: number): VoiceHandle {
  const { node, handle } = chokeable(ctx, out);
  const amp = gain(ctx, 0);
  const end = envelope(amp.gain, t, vel * 0.5, 0.001, decay);
  const bp = filter(ctx, 'bandpass', 10000, 0.8);
  bp.connect(filter(ctx, 'highpass', 7000)).connect(amp).connect(node);

  for (const ratio of [2, 3, 4.16, 5.43, 6.79, 8.21]) {
    const osc = ctx.createOscillator();
    osc.type = 'square';
    osc.frequency.value = 40 * ratio;
    osc.connect(bp);
    osc.start(t);
    osc.stop(end + 0.05);
  }
  return handle;
}

const hat: VoiceFn = (ctx, out, t, vel) => metallicHat(ctx, out, t, vel, 0.05);
const openhat: VoiceFn = (ctx, out, t, vel) => metallicHat(ctx, out, t, vel, 0.35);

const tom: VoiceFn = (ctx, out, t, vel) => {
  const osc = ctx.createOscillator();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(240, t);
  osc.frequency.exponentialRampToValueAtTime(110, t + 0.25);
  const amp = gain(ctx, 0);
  const end = envelope(amp.gain, t, vel * 0.9, 0.002, 0.35);
  osc.connect(amp).connect(out);
  osc.start(t);
  osc.stop(end + 0.05);
  return {};
};

/** Drum & bass "Reese": detuned saws through a resonant low-pass, plus a sine sub. */
const reese: VoiceFn = (ctx, out, t, vel) => {
  const root = 43.65; // F1
  const lp = filter(ctx, 'lowpass', 1800, 6);
  lp.frequency.setValueAtTime(1800, t);
  lp.frequency.exponentialRampToValueAtTime(260, t + 0.35);

  const amp = gain(ctx, 0);
  amp.gain.setValueAtTime(0, t);
  amp.gain.linearRampToValueAtTime(vel * 0.45, t + 0.005);
  amp.gain.setValueAtTime(vel * 0.45, t + 0.15);
  amp.gain.exponentialRampToValueAtTime(SILENT, t + 0.45);
  const end = t + 0.45;

  const shaper = ctx.createWaveShaper();
  shaper.curve = driveCurve(1.5);
  lp.connect(shaper).connect(amp).connect(out);

  for (const detune of [-14, 0, 14]) {
    const saw = ctx.createOscillator();
    saw.type = 'sawtooth';
    saw.frequency.value = root * 2;
    saw.detune.value = detune;
    saw.connect(lp);
    saw.start(t);
    saw.stop(end + 0.05);
  }

  const sub = ctx.createOscillator();
  sub.type = 'sine';
  sub.frequency.value = root;
  const subAmp = gain(ctx, 0.8);
  sub.connect(subAmp).connect(amp);
  sub.start(t);
  sub.stop(end + 0.05);
  return {};
};

/** Sci-fi laser: a square wave diving in pitch with an FM wobble. */
const zap: VoiceFn = (ctx, out, t, vel) => {
  const osc = ctx.createOscillator();
  osc.type = 'square';
  osc.frequency.setValueAtTime(2600, t);
  osc.frequency.exponentialRampToValueAtTime(110, t + 0.2);

  const mod = ctx.createOscillator();
  mod.frequency.value = 70;
  const modDepth = gain(ctx, 400);
  mod.connect(modDepth).connect(osc.frequency);

  const amp = gain(ctx, 0);
  const end = envelope(amp.gain, t, vel * 0.3, 0.002, 0.22);
  osc.connect(filter(ctx, 'lowpass', 5000)).connect(amp).connect(out);
  for (const o of [osc, mod]) {
    o.start(t);
    o.stop(end + 0.05);
  }
  return {};
};

export const VOICES: Record<VoiceId, VoiceFn> = { kick, snare, clap, hat, openhat, tom, reese, zap };
