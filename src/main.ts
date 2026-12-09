import './style.css';
import { type Action, createHistory, dispatch } from './actions';
import { AudioEngine } from './audio/engine';
import { Scheduler, type StepEvent } from './audio/scheduler';
import { keyToAction } from './keymap';
import { type AppState, createInitialState, isAudible, loadAutosave, saveAutosave, stepsOf } from './state';
import { createUI } from './ui';

let state: AppState = loadAutosave() ?? createInitialState();
let history = createHistory();

const engine = new AudioEngine(state.tracks.length);

// Steps the scheduler has booked but we haven't heard yet; drained by the animation loop.
const pending: StepEvent[] = [];
const scheduler = new Scheduler(engine, () => state, {
  onBar: () => {
    if (state.queued !== null) apply({ type: 'launchQueued' });
  },
  onStep: (e) => pending.push(e),
});

const ui = createUI(document.getElementById('app')!, state, {
  onCellClick: (track, step, shift) => apply({ type: 'toggleStep', track, step, accent: shift }),
  onTrackClick: (track) => apply({ type: 'selectTrack', track }),
});

function syncMixer(): void {
  state.tracks.forEach((t, i) => engine.setTrackGain(i, isAudible(state, i) ? t.volume : 0));
}

let saveTimer: ReturnType<typeof setTimeout> | undefined;
function scheduleSave(): void {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => saveAutosave(state), 300);
}

/** Live pad hit: sound now, and while recording, write it into the pattern on the nearest step. */
function playPad(track: number, accent: boolean): void {
  engine.preview(track, state.tracks[track].voice, accent ? 1 : 0.7);
  ui.flash(track);
  if (!state.recording || !state.playing) return;
  // Line the hit up with what the player is hearing, not what's being booked ahead.
  const step = scheduler.quantize(track, engine.now - engine.outputDelay);
  if (step !== null) apply({ type: 'recordHit', track, step, accent });
}

function apply(action: Action): void {
  const prev = state;
  [state, history] = dispatch(state, history, action);

  // Audio side effects.
  if (state.playing !== prev.playing) {
    if (state.playing) {
      void engine.resume().then(() => scheduler.start());
    } else {
      scheduler.stop();
      pending.length = 0;
      ui.setPlayhead(null, state);
    }
  }
  switch (action.type) {
    case 'pad':
      playPad(action.track, action.accent);
      break;
    case 'selectTrack':
      engine.preview(state.track, state.tracks[state.track].voice);
      break;
    case 'toggleStep':
    case 'toggleCursorStep': {
      // Audition a step when you turn it on while stopped.
      const v = stepsOf(state, state.track)[state.cursor];
      if (v && !state.playing) engine.preview(state.track, state.tracks[state.track].voice, v === 2 ? 1 : 0.7);
      break;
    }
  }

  if (state.tracks !== prev.tracks) syncMixer();
  if (state.tracks !== prev.tracks || state.patterns !== prev.patterns || state.bpm !== prev.bpm) scheduleSave();
  ui.render(state);
}

window.addEventListener('keydown', (e) => {
  const action = keyToAction(
    { code: e.code, shift: e.shiftKey, ctrl: e.ctrlKey || e.metaKey, alt: e.altKey, repeat: e.repeat },
    state.mode,
  );
  if (!action) return;
  e.preventDefault();
  void engine.resume(); // any key press unlocks audio
  apply(action);
});

// Animation loop: advance the playhead when each booked step is actually heard.
function frame(): void {
  const heardAt = engine.now - engine.outputDelay;
  let current: number | null = null;
  while (pending.length && pending[0].time <= heardAt) current = pending.shift()!.step;
  if (current !== null) ui.setPlayhead(current, state);
  requestAnimationFrame(frame);
}

syncMixer();
ui.render(state);
requestAnimationFrame(frame);
