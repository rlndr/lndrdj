import { type VoiceId, isVoiceId } from './audio/voices';

export const STEPS = 16;

/** 0 = off, 1 = on, 2 = accent */
export type StepValue = 0 | 1 | 2;

export interface Track {
  name: string;
  voice: VoiceId;
  steps: StepValue[];
  volume: number; // 0..1
  muted: boolean;
  solo: boolean;
}

export interface AppState {
  bpm: number;
  playing: boolean;
  tracks: Track[];
  /** Currently selected track (row). */
  track: number;
  /** Cursor column, used by arrow-key editing. */
  cursor: number;
  showHelp: boolean;
}

export const MIN_BPM = 60;
export const MAX_BPM = 200;

const DEFAULT_TRACKS: Array<[string, VoiceId, string]> = [
  // name, voice, starter pattern (x = on, X = accent, . = off)
  ['Kick', 'kick', 'X.........x.....'],
  ['Snare', 'snare', '....X.......X...'],
  ['Clap', 'clap', '................'],
  ['Hat', 'hat', 'x.x.x.x.x.x.x.xX'],
  ['Open Hat', 'openhat', '................'],
  ['Tom', 'tom', '................'],
  ['Reese', 'reese', 'x.....x...x.....'],
  ['Zap', 'zap', '................'],
];

export function parsePattern(p: string): StepValue[] {
  return Array.from({ length: STEPS }, (_, i) => (p[i] === 'X' ? 2 : p[i] === 'x' ? 1 : 0));
}

export function createInitialState(): AppState {
  return {
    bpm: 172, // drum & bass tempo
    playing: false,
    tracks: DEFAULT_TRACKS.map(([name, voice, pattern]) => ({
      name,
      voice,
      steps: parsePattern(pattern),
      volume: 0.8,
      muted: false,
      solo: false,
    })),
    track: 0,
    cursor: 0,
    showHelp: false,
  };
}

/** A track is audible if it's not muted and either nothing is soloed or it is soloed. */
export function isAudible(state: AppState, index: number): boolean {
  const t = state.tracks[index];
  if (t.muted) return false;
  const anySolo = state.tracks.some((x) => x.solo);
  return !anySolo || t.solo;
}

// ---------- persistence (autosave so a page refresh never loses work) ----------

const STORAGE_KEY = 'lndrdj:autosave:v1';

interface SavedState {
  version: 1;
  bpm: number;
  tracks: Array<Pick<Track, 'name' | 'voice' | 'steps' | 'volume' | 'muted' | 'solo'>>;
}

export function serialize(state: AppState): string {
  const saved: SavedState = {
    version: 1,
    bpm: state.bpm,
    tracks: state.tracks.map(({ name, voice, steps, volume, muted, solo }) => ({
      name,
      voice,
      steps,
      volume,
      muted,
      solo,
    })),
  };
  return JSON.stringify(saved);
}

/** Returns null if the data is missing or unrecognisable, so callers fall back to defaults. */
export function deserialize(json: string | null): AppState | null {
  if (!json) return null;
  try {
    const saved = JSON.parse(json) as SavedState;
    if (saved.version !== 1 || !Array.isArray(saved.tracks)) return null;
    const base = createInitialState();
    return {
      ...base,
      bpm: clamp(Number(saved.bpm) || base.bpm, MIN_BPM, MAX_BPM),
      // Always keep the default track count; fill from the save where valid.
      tracks: base.tracks.map((def, i) => {
        const t = saved.tracks[i];
        if (!t || typeof t !== 'object') return def;
        const steps = Array.isArray(t.steps) ? t.steps : [];
        const volume = Number(t.volume);
        return {
          name: typeof t.name === 'string' ? t.name : def.name,
          voice: isVoiceId(t.voice) ? t.voice : def.voice,
          steps: Array.from({ length: STEPS }, (_, s): StepValue => (steps[s] === 2 ? 2 : steps[s] === 1 ? 1 : 0)),
          volume: Number.isFinite(volume) ? clamp(volume, 0, 1) : def.volume,
          muted: Boolean(t.muted),
          solo: Boolean(t.solo),
        };
      }),
    };
  } catch {
    return null;
  }
}

export function loadAutosave(): AppState | null {
  return deserialize(localStorage.getItem(STORAGE_KEY));
}

export function saveAutosave(state: AppState): void {
  localStorage.setItem(STORAGE_KEY, serialize(state));
}

export function clamp(n: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, n));
}
