import { fitRate } from '../slicer';
import { type SampleLibrary, isSampleId, playSample, playSlice } from './samples';
import { type VoiceHandle, isSynthId, playSynth, soundDef } from './sounds';

/** What a track plays: a synth id or a "sample:…" id, plus a variation (synths) or transpose (samples). */
export interface SoundRef {
  sound: string;
  variation: number;
  /** Sliced samples: slice count (0 = whole sample) and bar length for tempo fitting. */
  slices?: number;
  bars?: number;
}

/** For sliced tracks: which slice to play, and the tempo to fit it to. */
export interface SliceHit {
  slice: number;
  bpm: number;
}

/**
 * Owns the AudioContext and the mixer: one gain bus per track → master → compressor.
 * Mute/solo/volume are applied on the track bus so changes are heard instantly,
 * even for notes that were already scheduled ahead.
 */
export class AudioEngine {
  readonly ctx = new AudioContext({ latencyHint: 'interactive' });
  private readonly master: GainNode;
  private readonly buses: GainNode[];
  private openHat: VoiceHandle | null = null;
  samples: SampleLibrary | null = null;

  constructor(trackCount: number) {
    const comp = this.ctx.createDynamicsCompressor();
    comp.threshold.value = -10;
    comp.ratio.value = 4;
    comp.attack.value = 0.003;
    comp.release.value = 0.15;
    comp.connect(this.ctx.destination);

    this.master = this.ctx.createGain();
    this.master.gain.value = 0.6; // headroom: eight tracks can stack up
    this.master.connect(comp);

    this.buses = Array.from({ length: trackCount }, () => {
      const g = this.ctx.createGain();
      g.connect(this.master);
      return g;
    });
  }

  /** Browsers start audio suspended until a user gesture; call from a key handler. */
  resume(): Promise<void> {
    return this.ctx.state === 'running' ? Promise.resolve() : this.ctx.resume();
  }

  get now(): number {
    return this.ctx.currentTime;
  }

  /** Seconds between scheduling a sound and hearing it; used to line up the visual playhead. */
  get outputDelay(): number {
    return (this.ctx.baseLatency || 0) + (this.ctx.outputLatency || 0);
  }

  setTrackGain(track: number, value: number): void {
    this.buses[track]?.gain.setTargetAtTime(value, this.ctx.currentTime, 0.01);
  }

  trigger(track: number, ref: SoundRef, time: number, velocity: number, hit?: SliceHit): void {
    const bus = this.buses[track];
    if (!bus) return;
    if (hit && ref.slices && isSampleId(ref.sound)) this.playSliceOn(track, bus, ref, time, velocity, hit);
    else this.play(bus, ref, time, velocity);
  }

  /** Plays on a track's bus right now (respects its volume and mute). */
  preview(track: number, ref: SoundRef, velocity = 0.8, hit?: SliceHit): void {
    this.trigger(track, ref, this.ctx.currentTime + 0.005, velocity, hit);
  }

  /** Each sliced track plays one slice at a time: a new slice cuts off the previous one. */
  private readonly sliceVoices = new Map<number, { choke(time: number): void }>();

  private playSliceOn(track: number, bus: AudioNode, ref: SoundRef, time: number, velocity: number, hit: SliceHit): void {
    const buffer = this.samples?.get(ref.sound);
    if (!buffer || !ref.slices) return;
    this.sliceVoices.get(track)?.choke(time);
    const rate = fitRate(buffer.duration, ref.bars ?? 1, hit.bpm) * 2 ** (ref.variation / 12);
    const voice = playSlice(this.ctx, bus, buffer, { index: hit.slice % ref.slices, count: ref.slices, rate }, time, velocity);
    this.sliceVoices.set(track, voice);
  }

  /** Plays straight to the master, ignoring track mute/volume (used by the sound browser). */
  audition(ref: SoundRef, velocity = 0.8): void {
    this.play(this.master, ref, this.ctx.currentTime + 0.005, velocity);
  }

  private play(out: AudioNode, ref: SoundRef, time: number, velocity: number): void {
    if (isSampleId(ref.sound)) {
      const buffer = this.samples?.get(ref.sound);
      if (buffer) playSample(this.ctx, out, buffer, ref.variation, time, velocity);
      return;
    }
    if (!isSynthId(ref.sound)) return;
    const def = soundDef(ref.sound);
    // Any hi-hat chokes a ringing open hat, like on a real kit.
    if (def.hat) {
      this.openHat?.choke?.(time);
      this.openHat = null;
    }
    const handle = playSynth(this.ctx, out, ref.sound, ref.variation, time, velocity);
    if (def.hat === 'open') this.openHat = handle;
  }
}
