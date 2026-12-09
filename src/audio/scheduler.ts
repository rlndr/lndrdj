import { type AppState, STEPS } from '../state';
import type { AudioEngine } from './engine';

const LOOKAHEAD = 0.1; // seconds of audio scheduled ahead of the clock
const START_DELAY = 0.05;

/** Velocity for each step value: off, normal, accent. */
const VELOCITY = [0, 0.7, 1] as const;

export interface StepEvent {
  step: number;
  /** AudioContext time the step is heard. */
  time: number;
}

/**
 * Look-ahead scheduler ("A Tale of Two Clocks"): a worker timer wakes up every
 * 25ms and books every step falling in the next LOOKAHEAD seconds on the
 * sample-accurate audio clock. Reads state live, so tempo and pattern edits
 * take effect on the next step.
 */
export class Scheduler {
  private readonly worker = new Worker(new URL('./ticker.worker.ts', import.meta.url), { type: 'module' });
  private nextTime = 0;
  private step = 0;
  private running = false;

  constructor(
    private readonly engine: AudioEngine,
    private readonly getState: () => AppState,
    private readonly onStep: (e: StepEvent) => void,
  ) {
    this.worker.onmessage = () => this.tick();
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.step = 0;
    this.nextTime = this.engine.now + START_DELAY;
    this.tick();
    this.worker.postMessage('start');
  }

  stop(): void {
    this.running = false;
    this.worker.postMessage('stop');
  }

  private tick(): void {
    if (!this.running) return;
    const horizon = this.engine.now + LOOKAHEAD;
    // If the page stalled (e.g. laptop sleep), skip ahead rather than firing a burst of old notes.
    if (this.nextTime < this.engine.now - 0.2) this.nextTime = this.engine.now + START_DELAY;

    while (this.nextTime < horizon) {
      const state = this.getState();
      state.tracks.forEach((track, i) => {
        const value = track.steps[this.step];
        if (value) this.engine.trigger(i, track.voice, this.nextTime, VELOCITY[value]);
      });
      this.onStep({ step: this.step, time: this.nextTime });

      this.nextTime += 60 / state.bpm / 4; // 16th notes
      this.step = (this.step + 1) % STEPS;
    }
  }
}
