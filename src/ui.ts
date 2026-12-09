import { isSampleId } from './audio/samples';
import {
  type AppState,
  MAX_BPM,
  MIN_BPM,
  PATTERN_NAMES,
  STEPS,
  isAudible,
  isSliced,
  patternHasNotes,
  sliceAt,
  stepsOf,
} from './state';
import { HELP, PAD_KEYS, PATTERN_KEYS, STEP_KEYS, keyLabel } from './keymap';

export interface UIHandlers {
  onCellClick(track: number, step: number, shift: boolean): void;
  onTrackClick(track: number): void;
  onSetTempo(bpm: number): void;
  /** True if a track's sound is an imported sample that isn't available. */
  isMissing(sound: string): boolean;
}

export interface UI {
  render(state: AppState): void;
  /** Highlight the step currently being heard (null when stopped). */
  setPlayhead(step: number | null, state: AppState): void;
  /** Flash a track's name (it just played). */
  flash(track: number): void;
  /** Show a text box to type the tempo. */
  editTempo(): void;
  /** Visual tick on the tempo (tap tempo feedback). */
  pulseTempo(): void;
  /** Brief message at the bottom of the screen. */
  toast(message: string): void;
}

/** "v3" for synth variations, "+2st" for transposed samples, "" for the original. */
function variationLabel(sound: string, variation: number): string {
  if (variation === 0) return '';
  if (isSampleId(sound)) return `${variation > 0 ? '+' : ''}${variation}st`;
  return `v${variation}`;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text) e.textContent = text;
  return e;
}

export function createUI(root: HTMLElement, state: AppState, handlers: UIHandlers): UI {
  root.replaceChildren();

  // ---- header ----
  const header = el('header', 'top');
  const logo = el('div', 'logo');
  logo.innerHTML = 'LNDR<span>//</span>DJ';
  const playEl = el('div', 'play');
  const recEl = el('div', 'rec', '● REC');
  const bpmEl = el('div', 'bpm');
  const bpmValue = el('b');
  const bpmInput = el('input', 'bpm-input');
  bpmInput.type = 'number';
  bpmInput.min = String(MIN_BPM);
  bpmInput.max = String(MAX_BPM);
  bpmEl.append(bpmValue, bpmInput, ' BPM');
  bpmEl.title = 'Click or press Shift+B to type a tempo';
  const stepEl = el('div', 'step-counter');

  const patternsEl = el('div', 'patterns');
  const patternSlots = PATTERN_NAMES.map((name, i) => {
    const slot = el('div', 'slot');
    slot.append(el('span', 'slot-name', name), el('kbd', '', keyLabel(PATTERN_KEYS[i])));
    patternsEl.append(slot);
    return slot;
  });

  const modeEl = el('div', 'mode');
  const hint = el('div', 'hint');
  hint.innerHTML = '<kbd>?</kbd> keys';
  header.append(logo, playEl, recEl, bpmEl, stepEl, patternsEl, modeEl, hint);

  // ---- grid ----
  const grid = el('section', 'grid');
  const heads: HTMLElement[] = [];
  const headKeys: HTMLElement[] = [];
  const names: HTMLElement[] = [];
  const varLabels: HTMLElement[] = [];
  const volBars: HTMLElement[] = [];
  const badges: Array<{ mute: HTMLElement; solo: HTMLElement }> = [];
  const rows: HTMLElement[] = [];
  const cells: HTMLElement[][] = [];

  state.tracks.forEach((_, t) => {
    const row = el('div', 'row');
    row.dataset.track = String(t); // drop target for audio files
    row.style.setProperty('--hue', String((t * 47 + 190) % 360));

    const head = el('div', 'head');
    const key = el('kbd', 'key');
    const name = el('span', 'name');
    const varLabel = el('span', 'var');
    const vol = el('div', 'vol');
    const volBar = el('div', 'vol-bar');
    vol.append(volBar);
    const mute = el('span', 'badge mute', 'M');
    const solo = el('span', 'badge solo', 'S');
    head.append(key, name, varLabel, mute, solo, vol);
    names.push(name);
    varLabels.push(varLabel);
    head.addEventListener('mousedown', (e) => {
      e.preventDefault();
      handlers.onTrackClick(t);
    });

    const cellRow: HTMLElement[] = [];
    const cellWrap = el('div', 'cells');
    for (let s = 0; s < STEPS; s++) {
      if (s % 4 === 0) cellWrap.append(el('div', 'beat'));
      const c = el('div', s % 4 === 0 ? 'cell downbeat' : 'cell');
      c.addEventListener('mousedown', (e) => {
        e.preventDefault(); // keep focus on the page, not the cell
        handlers.onCellClick(t, s, e.shiftKey);
      });
      cellWrap.lastElementChild!.append(c);
      cellRow.push(c);
    }
    row.append(head, cellWrap);
    grid.append(row);

    heads.push(head);
    headKeys.push(key);
    volBars.push(volBar);
    badges.push({ mute, solo });
    rows.push(row);
    cells.push(cellRow);
  });

  // Key labels under each column, so you can see which key toggles which step (step mode only).
  const labels = el('div', 'row labels');
  const labelCells = el('div', 'cells');
  STEP_KEYS.forEach((code, s) => {
    if (s % 4 === 0) labelCells.append(el('div', 'beat'));
    labelCells.lastElementChild!.append(el('kbd', 'cell', keyLabel(code)));
  });
  labels.append(el('div', 'head'), labelCells);
  grid.append(labels);

  // ---- help overlay ----
  const help = el('div', 'help');
  const panel = el('div', 'help-panel');
  panel.append(el('h2', '', 'Keyboard'));
  const columns = el('div', 'help-columns');
  for (const [group, bindings] of HELP) {
    const section = el('div', 'help-group');
    section.append(el('h3', '', group));
    const dl = el('dl');
    for (const [keys, desc] of bindings) dl.append(el('dt', '', keys), el('dd', '', desc));
    section.append(dl);
    columns.append(section);
  }
  panel.append(columns, el('p', 'help-foot', 'Your patterns autosave in this browser.'));
  help.append(panel);

  const toastEl = el('div', 'toast');
  root.append(header, grid, help, toastEl);

  // ---- tempo entry ----
  function finishTempo(apply: boolean): void {
    if (!bpmEl.classList.contains('editing')) return;
    bpmEl.classList.remove('editing');
    const bpm = Number(bpmInput.value);
    if (apply && bpmInput.value.trim() !== '' && Number.isFinite(bpm)) handlers.onSetTempo(bpm);
    bpmInput.blur();
  }
  function editTempo(): void {
    bpmEl.classList.add('editing');
    bpmInput.value = bpmValue.textContent ?? '';
    bpmInput.focus();
    bpmInput.select();
  }
  bpmInput.addEventListener('keydown', (e) => {
    e.stopPropagation(); // typing digits must not trigger shortcuts
    if (e.key === 'Enter') finishTempo(true);
    else if (e.key === 'Escape') finishTempo(false);
  });
  bpmInput.addEventListener('blur', () => finishTempo(true));
  bpmEl.addEventListener('animationend', () => bpmEl.classList.remove('pulse'));
  bpmEl.addEventListener('mousedown', (e) => {
    if (e.target === bpmInput) return;
    e.preventDefault();
    editTempo();
  });

  let toastTimer: ReturnType<typeof setTimeout> | undefined;
  let playhead: number | null = null;
  let lastMode: AppState['mode'] | null = null;

  function flash(track: number): void {
    const h = heads[track];
    // Restart the flash animation.
    h.classList.remove('trig');
    void h.offsetWidth;
    h.classList.add('trig');
  }

  return {
    flash,
    editTempo,

    pulseTempo() {
      bpmEl.classList.remove('pulse');
      void bpmEl.offsetWidth;
      bpmEl.classList.add('pulse');
    },

    toast(message) {
      toastEl.textContent = message;
      toastEl.classList.add('show');
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => toastEl.classList.remove('show'), 2500);
    },

    render(s) {
      playEl.textContent = s.playing ? '■ PLAYING' : '▶ STOPPED';
      playEl.classList.toggle('on', s.playing);
      recEl.classList.toggle('armed', s.recording);
      recEl.classList.toggle('live', s.recording && s.playing);
      bpmValue.textContent = String(s.bpm);
      help.classList.toggle('open', s.showHelp);

      patternSlots.forEach((slot, i) => {
        slot.classList.toggle('active', i === s.pattern);
        slot.classList.toggle('queued', i === s.queued);
        slot.classList.toggle('filled', patternHasNotes(s.patterns[i]));
      });

      if (s.mode !== lastMode) {
        lastMode = s.mode;
        modeEl.textContent = `${s.mode.toUpperCase()} MODE`;
        root.classList.toggle('pad-mode', s.mode === 'pad');
        root.classList.toggle('slice-mode', s.mode === 'slice');
        // Track heads show the key that selects (step/slice mode) or plays (pad mode) them.
        headKeys.forEach((k, t) => (k.textContent = s.mode === 'pad' ? keyLabel(PAD_KEYS[t]) : String(t + 1)));
      }

      s.tracks.forEach((track, t) => {
        const sliced = isSliced(track);
        names[t].textContent = track.name;
        names[t].title = track.name;
        varLabels[t].textContent = [
          sliced ? `✂${track.slices}·${track.bars}bar` : '',
          variationLabel(track.sound, track.variation),
        ]
          .filter(Boolean)
          .join(' ');
        rows[t].classList.toggle('sliced', sliced);
        heads[t].classList.toggle('missing', handlers.isMissing(track.sound));
        heads[t].classList.toggle('selected', t === s.track);
        rows[t].classList.toggle('selected', t === s.track);
        rows[t].classList.toggle('silent', !isAudible(s, t));
        badges[t].mute.classList.toggle('active', track.muted);
        badges[t].solo.classList.toggle('active', track.solo);
        volBars[t].style.width = `${track.volume * 100}%`;
        stepsOf(s, t).forEach((v, i) => {
          const c = cells[t][i];
          c.classList.toggle('on', v > 0);
          c.classList.toggle('accent', v === 2);
          c.classList.toggle('cursor', t === s.track && i === s.cursor && s.mode !== 'pad');
          // Sliced tracks show which slice each step plays.
          const label = sliced && v > 0 ? String(sliceAt(s, t, i) + 1) : '';
          if (c.textContent !== label) c.textContent = label;
        });
      });
    },

    setPlayhead(step, s) {
      if (step === playhead) return;
      if (playhead !== null) {
        for (let t = 0; t < cells.length; t++) cells[t][playhead].classList.remove('playhead');
      }
      playhead = step;
      stepEl.textContent = step === null ? '' : `${Math.floor(step / 4) + 1}.${(step % 4) + 1}`;
      if (step === null) return;
      for (let t = 0; t < cells.length; t++) {
        cells[t][step].classList.add('playhead');
        if (stepsOf(s, t)[step] && isAudible(s, t)) flash(t);
      }
    },
  };
}
