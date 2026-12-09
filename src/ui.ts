import { type AppState, STEPS, isAudible } from './state';
import { HELP, STEP_LABELS } from './keymap';

export interface UIHandlers {
  onCellClick(track: number, step: number, shift: boolean): void;
  onTrackClick(track: number): void;
}

export interface UI {
  render(state: AppState): void;
  /** Highlight the step currently being heard (null when stopped). */
  setPlayhead(step: number | null, state: AppState): void;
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
  const bpmEl = el('div', 'bpm');
  const stepEl = el('div', 'step-counter');
  const hint = el('div', 'hint');
  hint.innerHTML = 'Press <kbd>?</kbd> for keys';
  header.append(logo, playEl, bpmEl, stepEl, hint);

  // ---- grid ----
  const grid = el('section', 'grid');
  const heads: HTMLElement[] = [];
  const volBars: HTMLElement[] = [];
  const badges: Array<{ mute: HTMLElement; solo: HTMLElement }> = [];
  const rows: HTMLElement[] = [];
  const cells: HTMLElement[][] = [];

  state.tracks.forEach((track, t) => {
    const row = el('div', 'row');
    row.style.setProperty('--hue', String((t * 47 + 190) % 360));

    const head = el('div', 'head');
    const vol = el('div', 'vol');
    const volBar = el('div', 'vol-bar');
    vol.append(volBar);
    const mute = el('span', 'badge mute', 'M');
    const solo = el('span', 'badge solo', 'S');
    head.append(el('kbd', 'key', String(t + 1)), el('span', 'name', track.name), mute, solo, vol);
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
    volBars.push(volBar);
    badges.push({ mute, solo });
    rows.push(row);
    cells.push(cellRow);
  });

  // Key labels under each column, so you can see which key toggles which step.
  const labels = el('div', 'row labels');
  const labelCells = el('div', 'cells');
  STEP_LABELS.forEach((l, s) => {
    if (s % 4 === 0) labelCells.append(el('div', 'beat'));
    labelCells.lastElementChild!.append(el('kbd', 'cell', l));
  });
  labels.append(el('div', 'head'), labelCells);
  grid.append(labels);

  // ---- help overlay ----
  const help = el('div', 'help');
  const panel = el('div', 'help-panel');
  panel.append(el('h2', '', 'Keyboard'));
  for (const [group, bindings] of HELP) {
    const section = el('div', 'help-group');
    section.append(el('h3', '', group));
    const dl = el('dl');
    for (const [keys, desc] of bindings) dl.append(el('dt', '', keys), el('dd', '', desc));
    section.append(dl);
    panel.append(section);
  }
  panel.append(el('p', 'help-foot', 'Your pattern autosaves in this browser.'));
  help.append(panel);

  root.append(header, grid, help);

  let playhead: number | null = null;

  return {
    render(s) {
      playEl.textContent = s.playing ? '■ PLAYING' : '▶ STOPPED';
      playEl.classList.toggle('on', s.playing);
      bpmEl.innerHTML = `<b>${s.bpm}</b> BPM`;
      help.classList.toggle('open', s.showHelp);

      s.tracks.forEach((track, t) => {
        heads[t].classList.toggle('selected', t === s.track);
        rows[t].classList.toggle('selected', t === s.track);
        rows[t].classList.toggle('silent', !isAudible(s, t));
        badges[t].mute.classList.toggle('active', track.muted);
        badges[t].solo.classList.toggle('active', track.solo);
        volBars[t].style.width = `${track.volume * 100}%`;
        track.steps.forEach((v, i) => {
          const c = cells[t][i];
          c.classList.toggle('on', v > 0);
          c.classList.toggle('accent', v === 2);
          c.classList.toggle('cursor', t === s.track && i === s.cursor);
        });
      });
    },

    setPlayhead(step, s) {
      if (step === playhead) return;
      if (playhead !== null) {
        for (let t = 0; t < cells.length; t++) {
          cells[t][playhead].classList.remove('playhead');
          heads[t].classList.remove('trig');
        }
      }
      playhead = step;
      stepEl.textContent = step === null ? '' : `${Math.floor(step / 4) + 1}.${(step % 4) + 1}`;
      if (step === null) return;
      for (let t = 0; t < cells.length; t++) {
        cells[t][step].classList.add('playhead');
        if (s.tracks[t].steps[step] && isAudible(s, t)) {
          // Restart the flash animation on the track name.
          heads[t].classList.remove('trig');
          void heads[t].offsetWidth;
          heads[t].classList.add('trig');
        }
      }
    },
  };
}
