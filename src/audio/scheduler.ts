import { type AppState, STEPS, isSliced, sliceAt } from '../state';
import type { AudioEngine } from './engine';

const LOOKAHEAD = 0.1; // seconds of audio scheduled ahead of the clock
const START_DELAY = 0.05;
const RECENT = 64;

/** Velocity for each step value: off, normal, accent. */
const VELOCITY = [0, 0.7, 1] as const;

export interface StepEvent {
  step: number;
  /** AudioContext time the step is heard. */
  time: number;
  /** Length of this step in seconds (depends on tempo when it was booked). */
  duration: number;
}

/**
 * Finds the step nearest to `time`, given recently booked steps (oldest first).
 * `booked` is false when the nearest step is the upcoming one and hasn't been
 * handed to the audio engine yet.
 */
export function nearestStep(recent: StepEvent[], time: number): { step: number; booked: boolean } | null {
  if (recent.length === 0) return null;
  let i = recent.length - 1;
  while (i > 0 && recent[i].time > time) i--;
  const e = recent[i];
  if (time <= e.time || (time - e.time) / e.duration < 0.5) return { step: e.step, booked: true };
  return { step: (e.step + 1) % STEPS, booked: i < recent.length - 1 };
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
  /** Recently booked steps, oldest first; used to quantize live hits. */
  private recent: StepEvent[] = [];
  /** "track:step" notes to skip once: a live hit already played them. */
  private readonly skipOnce = new Set<string>();

  constructor(
    private readonly engine: AudioEngine,
    private readonly getState: () => AppState,
    private readonly hooks: {
      /** Called just before each bar's first step is booked (bar line: launch queued patterns). */
      onBar(): void;
      onStep(e: StepEvent): void;
    },
  ) {
    this.worker.onmessage = () => this.tick();
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.step = 0;
    this.recent = [];
    this.skipOnce.clear();
    this.nextTime = this.engine.now + START_DELAY;
    this.tick();
    this.worker.postMessage('start');
  }

  stop(): void {
    this.running = false;
    this.worker.postMessage('stop');
  }

  /**
   * Snaps a live hit (heard at AudioContext `time`) to the nearest step and
   * returns it, or null if not playing. If the hit is early for a step that
   * hasn't been booked yet, that note is skipped once so it doesn't play twice.
   */
  quantize(track: number, time: number): number | null {
    if (!this.running) return null;
    const hit = nearestStep(this.recent, time);
    if (hit && !hit.booked) this.skipOnce.add(`${track}:${hit.step}`);
    return hit?.step ?? null;
  }

  private tick(): void {
    if (!this.running) return;
    const horizon = this.engine.now + LOOKAHEAD;
    // If the page stalled (e.g. laptop sleep), skip ahead rather than firing a burst of old notes.
    if (this.nextTime < this.engine.now - 0.2) this.nextTime = this.engine.now + START_DELAY;

    while (this.nextTime < horizon) {
      if (this.step === 0) {
        const before = this.getState().pattern;
        this.hooks.onBar();
        if (this.getState().pattern !== before) this.skipOnce.clear();
      }
      const state = this.getState();
      const duration = 60 / state.bpm / 4; // 16th notes

      state.patterns[state.pattern].steps.forEach((steps, track) => {
        const value = steps[this.step];
        if (!value || this.skipOnce.delete(`${track}:${this.step}`)) return;
        const t = state.tracks[track];
        const hit = isSliced(t) ? { slice: sliceAt(state, track, this.step), bpm: state.bpm } : undefined;
        this.engine.trigger(track, t, this.nextTime, VELOCITY[value], hit);
      });
      // Any skip for this step that didn't match a note is stale now.
      for (let t = 0; t < state.tracks.length; t++) this.skipOnce.delete(`${t}:${this.step}`);

      const event = { step: this.step, time: this.nextTime, duration };
      this.recent.push(event);
      if (this.recent.length > RECENT) this.recent.shift();
      this.hooks.onStep(event);

      this.nextTime += duration;
      this.step = (this.step + 1) % STEPS;
    }
  }
}
