import { type VoiceId, isVoiceId } from './audio/voices';

export const STEPS = 16;
export const PATTERN_NAMES = ['A', 'B', 'C', 'D'] as const;

/** 0 = off, 1 = on, 2 = accent */
export type StepValue = 0 | 1 | 2;

/** One pattern: steps[track][step]. */
export type Pattern = StepValue[][];

/** Step mode: letter keys edit the grid. Pad mode: letter keys play tracks live. */
export type Mode = 'step' | 'pad';

export interface Track {
  name: string;
  voice: VoiceId;
  volume: number; // 0..1
  muted: boolean;
  solo: boolean;
}

export interface AppState {
  bpm: number;
  playing: boolean;
  tracks: Track[];
  patterns: Pattern[];
  /** Pattern being played and edited. */
  pattern: number;
  /** Pattern that will take over at the next bar line, if any. */
  queued: number | null;
  mode: Mode;
  /** When armed, live pad hits are written into the pattern (while playing). */
  recording: boolean;
  /** Currently selected track (row). */
  track: number;
  /** Cursor column, used by arrow-key editing. */
  cursor: number;
  showHelp: boolean;
}

export const MIN_BPM = 60;
export const MAX_BPM = 200;

const DEFAULT_TRACKS: Array<[string, VoiceId]> = [
  ['Kick', 'kick'],
  ['Snare', 'snare'],
  ['Clap', 'clap'],
  ['Hat', 'hat'],
  ['Open Hat', 'openhat'],
  ['Tom', 'tom'],
  ['Reese', 'reese'],
  ['Zap', 'zap'],
];

// Starter patterns (x = on, X = accent, . = off), one string per track.
const STARTER_A = [
  'X.........x.....',
  '....X.......X...',
  '................',
  'x.x.x.x.x.x.x.xX',
  '................',
  '................',
  'x.....x...x.....',
  '................',
];
const STARTER_B = [
  'X.........X.....',
  '....X..x....X...',
  '............x...',
  'x.x.x.x.x.x.xx..',
  '..............X.',
  '.......x.......x',
  'x..x......x..x..',
  '...........X....',
];

export function parsePattern(p: string): StepValue[] {
  return Array.from({ length: STEPS }, (_, i) => (p[i] === 'X' ? 2 : p[i] === 'x' ? 1 : 0));
}

export function emptyPattern(trackCount: number): Pattern {
  return Array.from({ length: trackCount }, () => Array<StepValue>(STEPS).fill(0));
}

export function createInitialState(): AppState {
  const n = DEFAULT_TRACKS.length;
  return {
    bpm: 172, // drum & bass tempo
    playing: false,
    tracks: DEFAULT_TRACKS.map(([name, voice]) => ({ name, voice, volume: 0.8, muted: false, solo: false })),
    patterns: [STARTER_A.map(parsePattern), STARTER_B.map(parsePattern), emptyPattern(n), emptyPattern(n)],
    pattern: 0,
    queued: null,
    mode: 'step',
    recording: false,
    track: 0,
    cursor: 0,
    showHelp: false,
  };
}

/** Steps of a track in the active pattern. */
export function stepsOf(state: AppState, track: number): StepValue[] {
  return state.patterns[state.pattern][track];
}

export function patternHasNotes(p: Pattern): boolean {
  return p.some((steps) => steps.some((v) => v > 0));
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
  version: 2;
  bpm: number;
  tracks: Track[];
  patterns: Pattern[];
}

export function serialize(state: AppState): string {
  const saved: SavedState = {
    version: 2,
    bpm: state.bpm,
    tracks: state.tracks.map(({ name, voice, volume, muted, solo }) => ({ name, voice, volume, muted, solo })),
    patterns: state.patterns,
  };
  return JSON.stringify(saved);
}

function sanitizeSteps(raw: unknown): StepValue[] {
  const steps = Array.isArray(raw) ? raw : [];
  return Array.from({ length: STEPS }, (_, s): StepValue => (steps[s] === 2 ? 2 : steps[s] === 1 ? 1 : 0));
}

/**
 * Returns null if the data is missing or unrecognisable, so callers fall back to defaults.
 * Accepts version 1 saves (one pattern stored on the tracks) and loads them into pattern A.
 */
export function deserialize(json: string | null): AppState | null {
  if (!json) return null;
  try {
    // Untrusted input: every field is checked below before use.
    const saved = JSON.parse(json) as any;
    if (!saved || (saved.version !== 1 && saved.version !== 2) || !Array.isArray(saved.tracks)) return null;
    const base = createInitialState();
    const n = base.tracks.length;

    // Always keep the default track count; fill from the save where valid.
    const tracks: Track[] = base.tracks.map((def, i) => {
      const t = saved.tracks[i];
      if (!t || typeof t !== 'object') return def;
      const volume = Number(t.volume);
      return {
        name: typeof t.name === 'string' ? t.name : def.name,
        voice: isVoiceId(t.voice) ? t.voice : def.voice,
        volume: Number.isFinite(volume) ? clamp(volume, 0, 1) : def.volume,
        muted: Boolean(t.muted),
        solo: Boolean(t.solo),
      };
    });

    let patterns: Pattern[];
    if (saved.version === 1) {
      patterns = [
        Array.from({ length: n }, (_, i) => sanitizeSteps(saved.tracks[i]?.steps)),
        emptyPattern(n),
        emptyPattern(n),
        emptyPattern(n),
      ];
    } else {
      const raw = Array.isArray(saved.patterns) ? saved.patterns : [];
      patterns = PATTERN_NAMES.map((_, p) =>
        Array.from({ length: n }, (_, i) => sanitizeSteps(Array.isArray(raw[p]) ? raw[p][i] : undefined)),
      );
    }

    return { ...base, bpm: clamp(Number(saved.bpm) || base.bpm, MIN_BPM, MAX_BPM), tracks, patterns };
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
