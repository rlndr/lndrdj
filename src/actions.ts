import { type AppState, type Pattern, type StepValue, STEPS, MIN_BPM, MAX_BPM, clamp, clampVariation } from './state';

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
  /** A recorded pad hit, already quantized to a step. */
  | { type: 'recordHit'; track: number; step: number; accent: boolean }
  /** Switch pattern (queued to the next bar while playing). `copy` first copies the current pattern into it. */
  | { type: 'selectPattern'; index: number; copy: boolean }
  /** Bar line reached: the queued pattern takes over. */
  | { type: 'launchQueued' }
  | { type: 'tempo'; delta: number }
  | { type: 'setTempo'; bpm: number }
  /** Load a sound onto a track (resets its variation). */
  | { type: 'assignSound'; track: number; sound: string; name: string }
  /** Next/previous variation of the selected track's sound (transpose for samples). */
  | { type: 'variation'; delta: number }
  // UI commands handled outside the reducer:
  | { type: 'openBrowser' }
  | { type: 'importFiles' }
  | { type: 'tapTempo' }
  | { type: 'editTempo' }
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
  'clearTrack',
  'clearAll',
  'selectPattern',
]);

function nextStepValue(current: StepValue, accent: boolean): StepValue {
  if (accent) return current === 2 ? 1 : 2; // shift: promote to / demote from accent
  return current === 0 ? 1 : 0;
}

/** Returns a new state with one track's steps in the active pattern replaced. */
function updateSteps(state: AppState, track: number, fn: (steps: StepValue[]) => StepValue[]): AppState {
  const pattern = state.patterns[state.pattern].map((steps, i) => (i === track ? fn(steps) : steps));
  return { ...state, patterns: state.patterns.map((p, i) => (i === state.pattern ? pattern : p)) };
}

function setStep(state: AppState, track: number, step: number, value: (v: StepValue) => StepValue): AppState {
  return updateSteps(state, track, (steps) => steps.map((v, i) => (i === step ? value(v) : v)));
}

function updateTrack(state: AppState, fn: (t: AppState['tracks'][number]) => AppState['tracks'][number]): AppState {
  return { ...state, tracks: state.tracks.map((t, i) => (i === state.track ? fn(t) : t)) };
}

const clonePattern = (p: Pattern): Pattern => p.map((steps) => [...steps]);

/** Pure reducer. Undo/redo are handled by `dispatch`, not here. */
export function reduce(state: AppState, action: Action): AppState {
  const n = state.tracks.length;
  switch (action.type) {
    case 'togglePlay':
      // Stopping applies any pending pattern switch right away.
      return state.playing
        ? { ...state, playing: false, pattern: state.queued ?? state.pattern, queued: null }
        : { ...state, playing: true };
    case 'toggleMode':
      return { ...state, mode: state.mode === 'step' ? 'pad' : 'step' };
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
      return state;
    case 'recordHit': {
      const hit: StepValue = action.accent ? 2 : 1;
      return setStep(state, action.track, action.step, (v) => (v > hit ? v : hit));
    }
    case 'selectPattern': {
      const { index, copy } = action;
      if (index < 0 || index >= state.patterns.length) return state;
      let next = state;
      if (copy && index !== state.pattern) {
        const copied = clonePattern(state.patterns[state.pattern]);
        next = { ...state, patterns: state.patterns.map((p, i) => (i === index ? copied : p)) };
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
      return {
        ...state,
        tracks: state.tracks.map((t, i) => (i === track ? { ...t, sound, name, variation: 0 } : t)),
      };
    }
    case 'variation':
      return updateTrack(state, (t) => ({ ...t, variation: clampVariation(t.sound, t.variation + action.delta) }));
    case 'openBrowser':
    case 'importFiles':
    case 'tapTempo':
    case 'editTempo':
      return state;
    case 'volume':
      return updateTrack(state, (t) => ({ ...t, volume: Math.round(clamp(t.volume + action.delta, 0, 1) * 100) / 100 }));
    case 'mute':
      return updateTrack(state, (t) => ({ ...t, muted: !t.muted }));
    case 'solo':
      return updateTrack(state, (t) => ({ ...t, solo: !t.solo }));
    case 'clearTrack':
      return updateSteps(state, state.track, (steps) => steps.map((): StepValue => 0));
    case 'clearAll': {
      // Clears every track in the active pattern.
      const cleared = state.patterns[state.pattern].map((steps) => steps.map((): StepValue => 0));
      return { ...state, patterns: state.patterns.map((p, i) => (i === state.pattern ? cleared : p)) };
    }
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
