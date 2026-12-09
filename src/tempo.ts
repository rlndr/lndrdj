import { MAX_BPM, MIN_BPM, clamp } from './state';

/** Taps further apart than this start a new count. */
const RESET_AFTER = 2; // seconds
/** Average over the last few intervals so one sloppy tap doesn't swing the tempo. */
const MAX_INTERVALS = 4;

/**
 * Tap tempo. Pass the previous tap times and the time of this tap (seconds);
 * returns the taps to keep and the tempo they imply (null until two taps).
 */
export function tapTempo(taps: number[], now: number): { taps: number[]; bpm: number | null } {
  const last = taps.at(-1);
  const kept = last !== undefined && now - last < RESET_AFTER ? [...taps, now].slice(-(MAX_INTERVALS + 1)) : [now];
  if (kept.length < 2) return { taps: kept, bpm: null };
  const avg = (kept[kept.length - 1] - kept[0]) / (kept.length - 1);
  return { taps: kept, bpm: clamp(Math.round(60 / avg), MIN_BPM, MAX_BPM) };
}
