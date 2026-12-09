import './style.css';
import { type Action, createHistory, dispatch } from './actions';
import { AudioEngine } from './audio/engine';
import { SampleLibrary, isSampleId } from './audio/samples';
import { Scheduler, type StepEvent } from './audio/scheduler';
import { createBrowser } from './browser';
import { keyToAction } from './keymap';
import { libraryItems } from './library';
import { bpmFromName, guessBars, sourceBpm } from './slicer';
import {
  type AppState,
  createInitialState,
  isAudible,
  isSliced,
  loadAutosave,
  saveAutosave,
  sliceAt,
  stepsOf,
} from './state';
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
  onNotice: (message) => ui.toast(message),
  onClose: () => ui.render(state),
});

// ---------- project samples folder ----------

/**
 * Every audio file under samples/ (at the project root), as path → URL. Vite
 * resolves this at build time and watches the folder in dev, so adding a file
 * reloads the page with it in the library.
 */
const PROJECT_SAMPLES = import.meta.glob(
  [
    '/samples/**/*.{wav,mp3,ogg,flac,aif,aiff,m4a}',
    '/samples/**/*.{WAV,MP3,OGG,FLAC,AIF,AIFF,M4A}',
  ],
  { query: '?url', import: 'default', eager: true },
) as Record<string, string>;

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

/** Plays what a step of a track would play (its slice, on sliced tracks). */
function previewStep(track: number, step: number, velocity = 0.8): void {
  const t = state.tracks[track];
  const hit = isSliced(t) ? { slice: sliceAt(state, track, step), bpm: state.bpm } : undefined;
  engine.preview(track, t, velocity, hit);
}

/**
 * Live hit: sound now, and while recording, write it into the pattern on the
 * nearest step. `slice` is set for slice-mode hits.
 */
function playPad(track: number, accent: boolean, slice?: number): void {
  const hit = slice === undefined ? undefined : { slice, bpm: state.bpm };
  engine.preview(track, state.tracks[track], accent ? 1 : 0.7, hit);
  ui.flash(track);
  if (!state.recording || !state.playing) return;
  // Line the hit up with what the player is hearing, not what's being booked ahead.
  const step = scheduler.quantize(track, engine.now - engine.outputDelay);
  if (step !== null) apply({ type: 'recordHit', track, step, accent, slice });
}

/** L: slice the selected sample track into 8, then 16, then back to unsliced. */
function cycleSlicing(): void {
  const index = state.track;
  const t = state.tracks[index];
  const buffer = isSampleId(t.sound) ? samples.get(t.sound) : undefined;
  if (!buffer) {
    ui.toast(isSampleId(t.sound) ? 'This sample is missing' : 'Slicing works on samples: load a break with / or O first');
    return;
  }
  const slices = t.slices === 0 ? 8 : t.slices === 8 ? 16 : 0;
  // Guess the bar length when slicing starts; keep the user's choice when going 8 → 16.
  const bars = t.slices === 0 ? guessBars(buffer.duration, bpmFromName(t.name)) : t.bars;
  apply({ type: 'setSlicing', track: index, slices, bars });
  ui.toast(
    slices === 0
      ? `"${t.name}" plays whole again`
      : `Sliced "${t.name}" into ${slices}: ${bars} bar${bars > 1 ? 's' : ''} ` +
          `at ~${sourceBpm(buffer.duration, bars)} BPM. Shift+L if it plays too fast or slow`,
  );
}

function describeBars(): void {
  const t = state.tracks[state.track];
  const buffer = samples.get(t.sound);
  if (!isSliced(t) || !buffer) return;
  ui.toast(`"${t.name}": ${t.bars} bar${t.bars > 1 ? 's' : ''}, ~${sourceBpm(buffer.duration, t.bars)} BPM original`);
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
    case 'slicePad':
      if (action.slice < track.slices) playPad(state.track, action.accent, action.slice);
      break;
    case 'selectTrack':
    case 'variation':
      // Sliced tracks preview the slice under the cursor rather than the whole break.
      previewStep(state.track, state.cursor);
      break;
    case 'assignSound':
      if (!state.playing) engine.preview(action.track, state.tracks[action.track]);
      break;
    case 'toggleStep':
    case 'toggleCursorStep':
    case 'nudgeSlice': {
      // Audition a step when you turn it on (or change its slice) while stopped.
      const v = stepsOf(state, state.track)[state.cursor];
      if (v && !state.playing) previewStep(state.track, state.cursor, v === 2 ? 1 : 0.7);
      break;
    }
    case 'cycleSlicing':
      cycleSlicing();
      break;
    case 'cycleBars':
      describeBars();
      break;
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

Promise.all([
  samples.load().catch((err) => console.warn('Sample library unavailable:', err)),
  samples.loadProject(PROJECT_SAMPLES).then((failed) => {
    if (failed.length) ui.toast(`Couldn't read ${failed.length} file(s) in samples/: ${failed.join(', ')}`);
  }),
]).finally(() => {
  samplesLoaded = true;
  ui.render(state);
});
