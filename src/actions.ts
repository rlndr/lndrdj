import { type AppState, type StepValue, STEPS, MIN_BPM, MAX_BPM, clamp } from './state';

export type Action =
  | { type: 'togglePlay' }
  | { type: 'selectTrack'; track: number }
  | { type: 'moveTrack'; delta: number }
  | { type: 'moveCursor'; delta: number }
  /** Toggle a step on the selected track (or `track` if given). Accent toggles accent instead. */
  | { type: 'toggleStep'; step: number; accent: boolean; track?: number }
  | { type: 'toggleCursorStep'; accent: boolean }
  | { type: 'tempo'; delta: number }
  | { type: 'volume'; delta: number }
  | { type: 'mute' }
  | { type: 'solo' }
  | { type: 'clearTrack' }
  | { type: 'clearAll' }
  | { type: 'undo' }
  | { type: 'redo' }
  | { type: 'toggleHelp' }
  | { type: 'closeHelp' };

/** Actions that change the pattern and should be undoable. */
export const UNDOABLE: ReadonlySet<Action['type']> = new Set([
  'toggleStep',
  'toggleCursorStep',
  'clearTrack',
  'clearAll',
]);

function nextStepValue(current: StepValue, accent: boolean): StepValue {
  if (accent) return current === 2 ? 1 : 2; // shift: promote to / demote from accent
  return current === 0 ? 1 : 0;
}

function updateTrack(state: AppState, index: number, fn: (t: AppState['tracks'][number]) => AppState['tracks'][number]): AppState {
  return { ...state, tracks: state.tracks.map((t, i) => (i === index ? fn(t) : t)) };
}

function setStep(state: AppState, track: number, step: number, accent: boolean): AppState {
  return updateTrack(state, track, (t) => ({
    ...t,
    steps: t.steps.map((v, i) => (i === step ? nextStepValue(v, accent) : v)),
  }));
}

/** Pure reducer. Undo/redo are handled by the history wrapper, not here. */
export function reduce(state: AppState, action: Action): AppState {
  const n = state.tracks.length;
  switch (action.type) {
    case 'togglePlay':
      return { ...state, playing: !state.playing };
    case 'selectTrack':
      return action.track >= 0 && action.track < n ? { ...state, track: action.track } : state;
    case 'moveTrack':
      return { ...state, track: (state.track + action.delta + n) % n };
    case 'moveCursor':
      return { ...state, cursor: (state.cursor + action.delta + STEPS) % STEPS };
    case 'toggleStep': {
      const track = action.track ?? state.track;
      return { ...setStep(state, track, action.step, action.accent), track, cursor: action.step };
    }
    case 'toggleCursorStep':
      return setStep(state, state.track, state.cursor, action.accent);
    case 'tempo':
      return { ...state, bpm: clamp(state.bpm + action.delta, MIN_BPM, MAX_BPM) };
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
      return updateTrack(state, state.track, (t) => ({ ...t, steps: t.steps.map(() => 0 as StepValue) }));
    case 'clearAll':
      return { ...state, tracks: state.tracks.map((t) => ({ ...t, steps: t.steps.map(() => 0 as StepValue) })) };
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
  past: AppState['tracks'][];
  future: AppState['tracks'][];
}

const HISTORY_LIMIT = 200;

export function createHistory(): History {
  return { past: [], future: [] };
}

/** Applies an action, recording pattern snapshots so edits can be undone. */
export function dispatch(state: AppState, history: History, action: Action): [AppState, History] {
  if (action.type === 'undo') {
    const prev = history.past.at(-1);
    if (!prev) return [state, history];
    return [
      { ...state, tracks: prev },
      { past: history.past.slice(0, -1), future: [...history.future, state.tracks] },
    ];
  }
  if (action.type === 'redo') {
    const next = history.future.at(-1);
    if (!next) return [state, history];
    return [
      { ...state, tracks: next },
      { past: [...history.past, state.tracks], future: history.future.slice(0, -1) },
    ];
  }
  const next = reduce(state, action);
  if (UNDOABLE.has(action.type) && next.tracks !== state.tracks) {
    return [next, { past: [...history.past, state.tracks].slice(-HISTORY_LIMIT), future: [] }];
  }
  return [next, history];
}
