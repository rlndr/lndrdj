import { isSampleId } from './audio/samples';
import { type SynthId, isSynthId, soundDef } from './audio/sounds';

export const STEPS = 16;
export const PATTERN_NAMES = ['A', 'B', 'C', 'D'] as const;

/** 0 = off, 1 = on, 2 = accent */
export type StepValue = 0 | 1 | 2;

/** Which slice a step plays on a sliced track. AUTO = the slice at that point in the break. */
export const AUTO = -1;

export interface Pattern {
  /** steps[track][step] */
  steps: StepValue[][];
  /** slices[track][step]: slice index, or AUTO. Only used by sliced tracks. */
  slices: number[][];
}

/**
 * Step mode: letter keys edit the grid. Pad mode: letter keys play tracks live.
 * Slice mode: letter keys play the slices of the selected (sliced) track.
 */
export type Mode = 'step' | 'pad' | 'slice';

export const SLICE_COUNTS = [8, 16] as const;
export const BAR_OPTIONS = [1, 2, 4, 8] as const;

export interface Track {
  /** Display name: the synth's or sample's name. */
  name: string;
  /** A synth id from the library, or a "sample:…" id of an imported sample. */
  sound: string;
  /** Synths: variation number (0 = original). Samples: transpose in semitones. */
  variation: number;
  /** Sample tracks only: number of slices (0 = play the whole sample). */
  slices: number;
  /** Sliced tracks: how many bars the sample is, used to fit it to the tempo. */
  bars: number;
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

const DEFAULT_SOUNDS: SynthId[] = ['kick', 'snare', 'clap', 'hat', 'openhat', 'tom', 'reese', 'zap'];

export const MAX_VARIATION = 999;
export const MAX_TRANSPOSE = 24;

/** Clamps a variation to what the sound supports: 0..999 for synths, ±24 semitones for samples. */
export function clampVariation(sound: string, variation: number): number {
  return isSampleId(sound) ? clamp(variation, -MAX_TRANSPOSE, MAX_TRANSPOSE) : clamp(variation, 0, MAX_VARIATION);
}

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

const autoSlices = (): number[] => Array<number>(STEPS).fill(AUTO);

export function makePattern(steps: StepValue[][]): Pattern {
  return { steps, slices: steps.map(autoSlices) };
}

export function emptyPattern(trackCount: number): Pattern {
  return makePattern(Array.from({ length: trackCount }, () => Array<StepValue>(STEPS).fill(0)));
}

export function createInitialState(): AppState {
  const n = DEFAULT_SOUNDS.length;
  return {
    bpm: 172, // drum & bass tempo
    playing: false,
    tracks: DEFAULT_SOUNDS.map((sound) => ({
      name: soundDef(sound).name,
      sound,
      variation: 0,
      slices: 0,
      bars: 1,
      volume: 0.8,
      muted: false,
      solo: false,
    })),
    patterns: [
      makePattern(STARTER_A.map(parsePattern)),
      makePattern(STARTER_B.map(parsePattern)),
      emptyPattern(n),
      emptyPattern(n),
    ],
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
  return state.patterns[state.pattern].steps[track];
}

export function patternHasNotes(p: Pattern): boolean {
  return p.steps.some((steps) => steps.some((v) => v > 0));
}

export function isSliced(track: Track): boolean {
  return track.slices > 0 && isSampleId(track.sound);
}

/**
 * The slice heard at `step` when playing the break straight through:
 * a 1-bar break in 16 slices plays slice n on step n; a 2-bar break
 * covers 32 steps, so a 1-bar pattern walks through its first half.
 */
export function naturalSlice(step: number, slices: number, bars: number): number {
  return Math.floor((step * slices) / (bars * STEPS)) % slices;
}

/** The slice a step of a sliced track plays, resolving AUTO. */
export function sliceAt(state: AppState, track: number, step: number): number {
  const t = state.tracks[track];
  const explicit = state.patterns[state.pattern].slices[track][step];
  return explicit >= 0 && explicit < t.slices ? explicit : naturalSlice(step, t.slices, t.bars);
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
  version: 4;
  bpm: number;
  tracks: Track[];
  patterns: Pattern[];
}

export function serialize(state: AppState): string {
  const saved: SavedState = {
    version: 4,
    bpm: state.bpm,
    tracks: state.tracks.map(({ name, sound, variation, slices, bars, volume, muted, solo }) => ({
      name,
      sound,
      variation,
      slices,
      bars,
      volume,
      muted,
      solo,
    })),
    patterns: state.patterns,
  };
  return JSON.stringify(saved);
}

function sanitizeSteps(raw: unknown): StepValue[] {
  const steps = Array.isArray(raw) ? raw : [];
  return Array.from({ length: STEPS }, (_, s): StepValue => (steps[s] === 2 ? 2 : steps[s] === 1 ? 1 : 0));
}

function sanitizeSlices(raw: unknown): number[] {
  const slices = Array.isArray(raw) ? raw : [];
  return Array.from({ length: STEPS }, (_, s) => {
    const v = slices[s];
    return Number.isInteger(v) && v >= 0 && v < 16 ? v : AUTO;
  });
}

/** A sound id is valid if it's a built-in synth or looks like an imported sample (which may be missing). */
const isValidSound = (s: unknown): s is string => isSynthId(s) || (typeof s === 'string' && isSampleId(s));

const oneOf = <T extends number>(options: readonly T[], v: unknown, fallback: T): T =>
  options.includes(v as T) ? (v as T) : fallback;

/**
 * Returns null if the data is missing or unrecognisable, so callers fall back to defaults.
 * Migrates older saves: v1 (one pattern stored on the tracks → pattern A),
 * v1/v2 (`voice` field → `sound`), v1–v3 (patterns were plain step arrays).
 */
export function deserialize(json: string | null): AppState | null {
  if (!json) return null;
  try {
    // Untrusted input: every field is checked below before use.
    const saved = JSON.parse(json) as any;
    if (!saved || ![1, 2, 3, 4].includes(saved.version) || !Array.isArray(saved.tracks)) return null;
    const base = createInitialState();
    const n = base.tracks.length;

    // Always keep the default track count; fill from the save where valid.
    const tracks: Track[] = base.tracks.map((def, i) => {
      const t = saved.tracks[i];
      if (!t || typeof t !== 'object') return def;
      const volume = Number(t.volume);
      const rawSound = saved.version >= 3 ? t.sound : t.voice;
      const sound = isValidSound(rawSound) ? rawSound : def.sound;
      const variation = Math.round(Number(t.variation)) || 0;
      return {
        // Unknown sounds fall back to the default, so take its name too.
        name: sound === rawSound && typeof t.name === 'string' ? t.name : def.name,
        sound,
        variation: clampVariation(sound, variation),
        slices: isSampleId(sound) ? oneOf([0, ...SLICE_COUNTS], t.slices, 0) : 0,
        bars: oneOf(BAR_OPTIONS, t.bars, 1),
        volume: Number.isFinite(volume) ? clamp(volume, 0, 1) : def.volume,
        muted: Boolean(t.muted),
        solo: Boolean(t.solo),
      };
    });

    let patterns: Pattern[];
    if (saved.version === 1) {
      patterns = [
        makePattern(Array.from({ length: n }, (_, i) => sanitizeSteps(saved.tracks[i]?.steps))),
        emptyPattern(n),
        emptyPattern(n),
        emptyPattern(n),
      ];
    } else {
      const raw = Array.isArray(saved.patterns) ? saved.patterns : [];
      patterns = PATTERN_NAMES.map((_, p) => {
        const rp = raw[p];
        // v2/v3: a pattern was steps[track][step]; v4: { steps, slices }.
        const steps = saved.version >= 4 ? rp?.steps : rp;
        const slices = saved.version >= 4 ? rp?.slices : undefined;
        return {
          steps: Array.from({ length: n }, (_, i) => sanitizeSteps(Array.isArray(steps) ? steps[i] : undefined)),
          slices: Array.from({ length: n }, (_, i) => sanitizeSlices(Array.isArray(slices) ? slices[i] : undefined)),
        };
      });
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
