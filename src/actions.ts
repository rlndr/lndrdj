import {
  type AppState,
  type Pattern,
  type StepValue,
  type Track,
  AUTO,
  BAR_OPTIONS,
  STEPS,
  MIN_BPM,
  MAX_BPM,
  clamp,
  clampVariation,
  isSliced,
  sliceAt,
} from './state';

export type Action =
  | { type: 'togglePlay' }
  | { type: 'toggleMode' }
  | { type: 'toggleRecord' }
  | { type: 'selectTrack'; track: number }
  | { type: 'moveTrack'; delta: number }
  | { type: 'moveCursor'; delta: number }
  /** Toggle a step on the selected track (or `track` if given). Accent toggles accent instead. */
  | { type: 'toggleStep'; step: number; accent: boolean; track?: number }
  | { type: 'toggleCursorStep'; accent: boolean }
  /** Live pad hit. Plays a sound; the reducer itself doesn't change state. */
  | { type: 'pad'; track: number; accent: boolean }
  /** Live hit of one slice of the selected track (slice mode). */
  | { type: 'slicePad'; slice: number; accent: boolean }
  /** A recorded hit, already quantized to a step. `slice` is set for slice-mode hits. */
  | { type: 'recordHit'; track: number; step: number; accent: boolean; slice?: number }
  /** Switch pattern (queued to the next bar while playing). `copy` first copies the current pattern into it. */
  | { type: 'selectPattern'; index: number; copy: boolean }
  /** Bar line reached: the queued pattern takes over. */
  | { type: 'launchQueued' }
  | { type: 'tempo'; delta: number }
  | { type: 'setTempo'; bpm: number }
  /** Load a sound onto a track (resets its variation and slicing). */
  | { type: 'assignSound'; track: number; sound: string; name: string }
  /** Next/previous variation of the selected track's sound (transpose for samples). */
  | { type: 'variation'; delta: number }
  /** Set how a sample track is sliced (slices = 0 turns slicing off). */
  | { type: 'setSlicing'; track: number; slices: number; bars: number }
  /** Cycle the bar length of the selected sliced track (fixes a wrong tempo guess). */
  | { type: 'cycleBars' }
  /** Change which slice the step under the cursor plays. */
  | { type: 'nudgeSlice'; delta: number }
  // UI commands handled outside the reducer:
  | { type: 'openBrowser' }
  | { type: 'importFiles' }
  | { type: 'tapTempo' }
  | { type: 'editTempo' }
  | { type: 'cycleSlicing' }
  | { type: 'volume'; delta: number }
  | { type: 'mute' }
  | { type: 'solo' }
  | { type: 'clearTrack' }
  | { type: 'clearAll' }
  | { type: 'undo' }
  | { type: 'redo' }
  | { type: 'toggleHelp' }
  | { type: 'closeHelp' };

/** Edits that each get their own undo step. */
const UNDOABLE: ReadonlySet<Action['type']> = new Set([
  'toggleStep',
  'toggleCursorStep',
  'nudgeSlice',
  'clearTrack',
  'clearAll',
  'selectPattern',
]);

function nextStepValue(current: StepValue, accent: boolean): StepValue {
  if (accent) return current === 2 ? 1 : 2; // shift: promote to / demote from accent
  return current === 0 ? 1 : 0;
}

/** Returns a new state with the active pattern transformed. */
function updatePattern(state: AppState, fn: (p: Pattern) => Pattern): AppState {
  return { ...state, patterns: state.patterns.map((p, i) => (i === state.pattern ? fn(p) : p)) };
}

const replaceAt = <T>(arr: T[], index: number, fn: (v: T) => T): T[] => arr.map((v, i) => (i === index ? fn(v) : v));

function setStep(state: AppState, track: number, step: number, value: (v: StepValue) => StepValue): AppState {
  return updatePattern(state, (p) => ({
    ...p,
    steps: replaceAt(p.steps, track, (steps) => replaceAt(steps, step, value)),
  }));
}

function setSlice(state: AppState, track: number, step: number, slice: number): AppState {
  return updatePattern(state, (p) => ({
    ...p,
    slices: replaceAt(p.slices, track, (slices) => replaceAt(slices, step, () => slice)),
  }));
}

function updateTrack(state: AppState, index: number, fn: (t: Track) => Track): AppState {
  return { ...state, tracks: replaceAt(state.tracks, index, fn) };
}

const clonePattern = (p: Pattern): Pattern => ({
  steps: p.steps.map((s) => [...s]),
  slices: p.slices.map((s) => [...s]),
});

/** Slice mode only makes sense on a sliced track; fall back to pad mode otherwise. */
function fixMode(state: AppState): AppState {
  return state.mode === 'slice' && !isSliced(state.tracks[state.track]) ? { ...state, mode: 'pad' } : state;
}

/** Pure reducer. Undo/redo are handled by `dispatch`, not here. */
export function reduce(state: AppState, action: Action): AppState {
  return fixMode(reduceInner(state, action));
}

function reduceInner(state: AppState, action: Action): AppState {
  const n = state.tracks.length;
  switch (action.type) {
    case 'togglePlay':
      // Stopping applies any pending pattern switch right away.
      return state.playing
        ? { ...state, playing: false, pattern: state.queued ?? state.pattern, queued: null }
        : { ...state, playing: true };
    case 'toggleMode': {
      // Step → Pad → Slice (when the selected track is sliced) → Step.
      const sliced = isSliced(state.tracks[state.track]);
      const mode = state.mode === 'step' ? 'pad' : state.mode === 'pad' && sliced ? 'slice' : 'step';
      return { ...state, mode };
    }
    case 'toggleRecord':
      return { ...state, recording: !state.recording };
    case 'selectTrack':
      return action.track >= 0 && action.track < n ? { ...state, track: action.track } : state;
    case 'moveTrack':
      return { ...state, track: (state.track + action.delta + n) % n };
    case 'moveCursor':
      return { ...state, cursor: (state.cursor + action.delta + STEPS) % STEPS };
    case 'toggleStep': {
      const track = action.track ?? state.track;
      const next = setStep(state, track, action.step, (v) => nextStepValue(v, action.accent));
      return { ...next, track, cursor: action.step };
    }
    case 'toggleCursorStep':
      return setStep(state, state.track, state.cursor, (v) => nextStepValue(v, action.accent));
    case 'pad':
    case 'slicePad':
      return state;
    case 'recordHit': {
      const hit: StepValue = action.accent ? 2 : 1;
      const next = setStep(state, action.track, action.step, (v) => (v > hit ? v : hit));
      return action.slice === undefined ? next : setSlice(next, action.track, action.step, action.slice);
    }
    case 'nudgeSlice': {
      const t = state.tracks[state.track];
      if (!isSliced(t)) return state;
      const slice = (sliceAt(state, state.track, state.cursor) + action.delta + t.slices) % t.slices;
      // Nudging an empty step turns it on, so you can pick a slice in one go.
      const next = setStep(state, state.track, state.cursor, (v) => (v === 0 ? 1 : v));
      return setSlice(next, state.track, state.cursor, slice);
    }
    case 'selectPattern': {
      const { index, copy } = action;
      if (index < 0 || index >= state.patterns.length) return state;
      let next = state;
      if (copy && index !== state.pattern) {
        const copied = clonePattern(state.patterns[state.pattern]);
        next = { ...state, patterns: replaceAt(state.patterns, index, () => copied) };
      }
      if (!state.playing) return { ...next, pattern: index, queued: null };
      // While playing, wait for the bar line. Pressing the playing pattern cancels a pending switch.
      return { ...next, queued: index === state.pattern ? null : index };
    }
    case 'launchQueued':
      return state.queued === null ? state : { ...state, pattern: state.queued, queued: null };
    case 'tempo':
      return { ...state, bpm: clamp(state.bpm + action.delta, MIN_BPM, MAX_BPM) };
    case 'setTempo':
      return Number.isFinite(action.bpm) ? { ...state, bpm: clamp(Math.round(action.bpm), MIN_BPM, MAX_BPM) } : state;
    case 'assignSound': {
      const { track, sound, name } = action;
      if (track < 0 || track >= n) return state;
      return updateTrack(state, track, (t) => ({ ...t, sound, name, variation: 0, slices: 0, bars: 1 }));
    }
    case 'variation':
      return updateTrack(state, state.track, (t) => ({
        ...t,
        variation: clampVariation(t.sound, t.variation + action.delta),
      }));
    case 'setSlicing': {
      const { track, slices, bars } = action;
      if (track < 0 || track >= n) return state;
      return updateTrack(state, track, (t) => ({ ...t, slices, bars }));
    }
    case 'cycleBars': {
      const t = state.tracks[state.track];
      if (!isSliced(t)) return state;
      const i = BAR_OPTIONS.indexOf(t.bars as (typeof BAR_OPTIONS)[number]);
      return updateTrack(state, state.track, (tr) => ({ ...tr, bars: BAR_OPTIONS[(i + 1) % BAR_OPTIONS.length] }));
    }
    case 'openBrowser':
    case 'importFiles':
    case 'tapTempo':
    case 'editTempo':
    case 'cycleSlicing':
      return state;
    case 'volume':
      return updateTrack(state, state.track, (t) => ({
        ...t,
        volume: Math.round(clamp(t.volume + action.delta, 0, 1) * 100) / 100,
      }));
    case 'mute':
      return updateTrack(state, state.track, (t) => ({ ...t, muted: !t.muted }));
    case 'solo':
      return updateTrack(state, state.track, (t) => ({ ...t, solo: !t.solo }));
    case 'clearTrack':
      return updatePattern(state, (p) => ({
        steps: replaceAt(p.steps, state.track, (s) => s.map((): StepValue => 0)),
        slices: replaceAt(p.slices, state.track, (s) => s.map(() => AUTO)),
      }));
    case 'clearAll':
      // Clears every track in the active pattern.
      return updatePattern(state, (p) => ({
        steps: p.steps.map((s) => s.map((): StepValue => 0)),
        slices: p.slices.map((s) => s.map(() => AUTO)),
      }));
    case 'toggleHelp':
      return { ...state, showHelp: !state.showHelp };
    case 'closeHelp':
      return { ...state, showHelp: false };
    case 'undo':
    case 'redo':
      return state;
  }
}

// ---------- history (undo/redo of pattern edits) ----------

export interface History {
  past: Pattern[][];
  future: Pattern[][];
  /**
   * True while a recording take is in progress: the first recorded hit saves an
   * undo snapshot and later hits join it, so one Ctrl+Z removes the whole take.
   */
  takeOpen: boolean;
}

const HISTORY_LIMIT = 200;

export function createHistory(): History {
  return { past: [], future: [], takeOpen: false };
}

/** Applies an action, recording pattern snapshots so edits can be undone. */
export function dispatch(state: AppState, history: History, action: Action): [AppState, History] {
  if (action.type === 'undo') {
    const snapshot = history.past.at(-1);
    if (!snapshot) return [state, history];
    return [
      { ...state, patterns: snapshot },
      { past: history.past.slice(0, -1), future: [...history.future, state.patterns], takeOpen: false },
    ];
  }
  if (action.type === 'redo') {
    const snapshot = history.future.at(-1);
    if (!snapshot) return [state, history];
    return [
      { ...state, patterns: snapshot },
      { past: [...history.past, state.patterns], future: history.future.slice(0, -1), takeOpen: false },
    ];
  }

  const next = reduce(state, action);
  const changed = next.patterns !== state.patterns;
  const push = (h: History, takeOpen: boolean): History => ({
    past: [...h.past, state.patterns].slice(-HISTORY_LIMIT),
    future: [],
    takeOpen,
  });

  if (action.type === 'recordHit') {
    if (!changed) return [next, history];
    return [next, history.takeOpen ? { ...history, future: [] } : push(history, true)];
  }
  if (UNDOABLE.has(action.type) && changed) return [next, push(history, false)];
  // Starting or stopping playback or recording ends the current take.
  if (action.type === 'togglePlay' || action.type === 'toggleRecord') return [next, { ...history, takeOpen: false }];
  return [next, history];
}
