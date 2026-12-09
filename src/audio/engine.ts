import { VOICES, type VoiceHandle, type VoiceId } from './voices';

/**
 * Owns the AudioContext and the mixer: one gain bus per track → master → limiter-ish compressor.
 * Mute/solo/volume are applied on the track bus so changes are heard instantly,
 * even for notes that were already scheduled ahead.
 */
export class AudioEngine {
  readonly ctx = new AudioContext({ latencyHint: 'interactive' });
  private readonly master: GainNode;
  private readonly buses: GainNode[];
  private openHat: VoiceHandle | null = null;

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

  trigger(track: number, voice: VoiceId, time: number, velocity: number): void {
    const bus = this.buses[track];
    if (!bus) return;
    // A closed hat chokes a ringing open hat, like on a real kit.
    if (voice === 'hat' || voice === 'openhat') {
      this.openHat?.choke?.(time);
      this.openHat = null;
    }
    const handle = VOICES[voice](this.ctx, bus, time, velocity);
    if (voice === 'openhat') this.openHat = handle;
  }

  preview(track: number, voice: VoiceId, velocity = 0.8): void {
    this.trigger(track, voice, this.ctx.currentTime + 0.005, velocity);
  }
}
