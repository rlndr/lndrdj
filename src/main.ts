import './style.css';
import { type Action, createHistory, dispatch } from './actions';
import { AudioEngine } from './audio/engine';
import { SampleLibrary, isSampleId } from './audio/samples';
import { Scheduler, type StepEvent } from './audio/scheduler';
import { createBrowser } from './browser';
import { keyToAction } from './keymap';
import { libraryItems } from './library';
import { type AppState, createInitialState, isAudible, loadAutosave, saveAutosave, stepsOf } from './state';
import { tapTempo } from './tempo';
import { createUI } from './ui';

let state: AppState = loadAutosave() ?? createInitialState();
let history = createHistory();

const engine = new AudioEngine(state.tracks.length);
const samples = new SampleLibrary(engine.ctx);
engine.samples = samples;
let samplesLoaded = false;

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
  onSetTempo: (bpm) => apply({ type: 'setTempo', bpm }),
  isMissing: (sound) => samplesLoaded && isSampleId(sound) && !samples.has(sound),
});

const browser = createBrowser(document.body, {
  items: () => libraryItems(samples.list()),
  onPreview: (item) => engine.audition({ sound: item.id, variation: 0 }),
  onChoose: (item) => apply({ type: 'assignSound', track: state.track, sound: item.id, name: item.name }),
  onDelete: async (item) => {
    await samples.remove(item.id);
    ui.render(state);
    ui.toast(`Deleted "${item.name}"`);
  },
  onClose: () => ui.render(state),
});

// ---------- importing audio files ----------

const fileInput = document.createElement('input');
fileInput.type = 'file';
fileInput.accept = 'audio/*,.wav,.mp3,.ogg,.flac,.aiff,.aif,.m4a';
fileInput.multiple = true;
fileInput.addEventListener('change', () => {
  void importFiles([...(fileInput.files ?? [])], state.track);
  fileInput.value = '';
});

/** Imports audio files into the library and loads the first one onto `track`. */
async function importFiles(files: File[], track: number): Promise<void> {
  const imported = [];
  for (const file of files) {
    try {
      imported.push(await samples.import(file));
    } catch {
      ui.toast(`Couldn't read "${file.name}" as audio`);
    }
  }
  const [first] = imported;
  if (!first) return;
  apply({ type: 'assignSound', track, sound: first.id, name: first.name });
  ui.toast(
    imported.length === 1
      ? `Loaded "${first.name}" onto track ${track + 1}`
      : `Imported ${imported.length} samples; "${first.name}" is on track ${track + 1}. Press / to browse the rest`,
  );
}

window.addEventListener('dragover', (e) => {
  if (e.dataTransfer?.types.includes('Files')) e.preventDefault();
});
window.addEventListener('drop', (e) => {
  const files = [...(e.dataTransfer?.files ?? [])];
  if (files.length === 0) return;
  e.preventDefault();
  // Dropping onto a track row loads onto that track; anywhere else uses the selected track.
  const row = (e.target as HTMLElement).closest<HTMLElement>('.row[data-track]');
  void importFiles(files, row ? Number(row.dataset.track) : state.track);
});

// ---------- state ----------

function syncMixer(): void {
  state.tracks.forEach((t, i) => engine.setTrackGain(i, isAudible(state, i) ? t.volume : 0));
}

let saveTimer: ReturnType<typeof setTimeout> | undefined;
function scheduleSave(): void {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => saveAutosave(state), 300);
}

let taps: number[] = [];

/** Live pad hit: sound now, and while recording, write it into the pattern on the nearest step. */
function playPad(track: number, accent: boolean): void {
  engine.preview(track, state.tracks[track], accent ? 1 : 0.7);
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
  const track = state.tracks[state.track];
  switch (action.type) {
    case 'pad':
      playPad(action.track, action.accent);
      break;
    case 'selectTrack':
    case 'variation':
      engine.preview(state.track, track);
      break;
    case 'assignSound':
      if (!state.playing) engine.preview(action.track, state.tracks[action.track]);
      break;
    case 'toggleStep':
    case 'toggleCursorStep': {
      // Audition a step when you turn it on while stopped.
      const v = stepsOf(state, state.track)[state.cursor];
      if (v && !state.playing) engine.preview(state.track, track, v === 2 ? 1 : 0.7);
      break;
    }
    case 'openBrowser':
      browser.open(`${state.track + 1} · ${track.name}`, track.sound);
      break;
    case 'importFiles':
      fileInput.click();
      break;
    case 'editTempo':
      ui.editTempo();
      break;
    case 'tapTempo': {
      const result = tapTempo(taps, performance.now() / 1000);
      taps = result.taps;
      ui.pulseTempo();
      if (result.bpm !== null) apply({ type: 'setTempo', bpm: result.bpm });
      break;
    }
  }

  if (state.tracks !== prev.tracks) syncMixer();
  if (state.tracks !== prev.tracks || state.patterns !== prev.patterns || state.bpm !== prev.bpm) scheduleSave();
  ui.render(state);
}

window.addEventListener('keydown', (e) => {
  // Text boxes (sound search, tempo entry) handle their own keys.
  if (browser.isOpen || e.target instanceof HTMLInputElement) return;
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

samples
  .load()
  .catch((err) => console.warn('Sample library unavailable:', err))
  .finally(() => {
    samplesLoaded = true;
    ui.render(state);
  });
