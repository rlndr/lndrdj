import { type SampleLibrary, isSampleId, playSample } from './samples';
import { type VoiceHandle, isSynthId, playSynth, soundDef } from './sounds';

/** What a track plays: a synth id or a "sample:…" id, plus a variation (synths) or transpose (samples). */
export interface SoundRef {
  sound: string;
  variation: number;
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

  trigger(track: number, ref: SoundRef, time: number, velocity: number): void {
    const bus = this.buses[track];
    if (bus) this.play(bus, ref, time, velocity);
  }

  /** Plays on a track's bus right now (respects its volume and mute). */
  preview(track: number, ref: SoundRef, velocity = 0.8): void {
    this.trigger(track, ref, this.ctx.currentTime + 0.005, velocity);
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
