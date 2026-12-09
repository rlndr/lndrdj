import { BAR_OPTIONS } from './state';

/** Reads a tempo from a file name: "amen_136bpm", "Funky Drummer 101 BPM", "break-96bpm-2". */
export function bpmFromName(name: string): number | null {
  const m = /(\d{2,3}(?:\.\d+)?)\s*-?\s*bpm/i.exec(name);
  if (!m) return null;
  const bpm = Number(m[1]);
  return bpm >= 40 && bpm <= 300 ? bpm : null;
}

/**
 * Guesses how many bars a loop is. With a known tempo it's just arithmetic;
 * otherwise pick the bar count whose implied tempo lands in 80–160 BPM,
 * where nearly all classic breaks live (each doubling of bars doubles the tempo,
 * so exactly one option fits).
 */
export function guessBars(duration: number, bpmHint: number | null): number {
  const fit = (bars: number) => (bars * 240) / duration; // implied BPM (4 beats per bar)
  if (bpmHint) {
    const exact = (duration * bpmHint) / 240;
    return BAR_OPTIONS.reduce((best, b) => (Math.abs(b - exact) < Math.abs(best - exact) ? b : best));
  }
  return BAR_OPTIONS.find((b) => fit(b) >= 80 && fit(b) < 160) ?? 1;
}

/** Playback rate that stretches a `bars`-long sample of `duration` seconds to fill those bars at `bpm`. */
export function fitRate(duration: number, bars: number, bpm: number): number {
  return (duration * bpm) / (240 * bars);
}

/** The original tempo of a sliced sample, for display. */
export function sourceBpm(duration: number, bars: number): number {
  return Math.round((bars * 240) / duration);
}
