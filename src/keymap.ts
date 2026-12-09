import type { Action } from './actions';
import type { Mode } from './state';

/**
 * Physical key codes (KeyboardEvent.code) so the layout is position-based and
 * works the same on QWERTY, AZERTY, Dvorak, etc.
 */
const TOP_ROW = ['KeyQ', 'KeyW', 'KeyE', 'KeyR', 'KeyT', 'KeyY', 'KeyU', 'KeyI'];
const HOME_ROW = ['KeyA', 'KeyS', 'KeyD', 'KeyF', 'KeyG', 'KeyH', 'KeyJ', 'KeyK'];

/** Step mode: top row = steps 1–8, home row = steps 9–16. */
export const STEP_KEYS = [...TOP_ROW, ...HOME_ROW];
/** Pad mode: home row plays tracks 1–8, top row plays them accented. */
export const PAD_KEYS = HOME_ROW;
export const ACCENT_PAD_KEYS = TOP_ROW;
export const TRACK_KEYS = ['Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6', 'Digit7', 'Digit8'];
export const PATTERN_KEYS = ['KeyZ', 'KeyX', 'KeyC', 'KeyV'];

/** Display label for a key code: 'KeyQ' → 'Q'. */
export const keyLabel = (code: string): string => code.replace(/^(Key|Digit)/, '');

export interface KeyInput {
  code: string;
  shift: boolean;
  ctrl: boolean; // ctrl or meta
  alt: boolean;
  repeat: boolean;
}

/** Help text, grouped. Kept next to the bindings so it stays in sync. */
export const HELP: Array<[string, Array<[string, string]>]> = [
  ['Transport', [
    ['Space', 'Play / stop'],
    ['Tab', 'Switch Step / Pad / Slice mode'],
    ['` (backtick)', 'Arm recording (pad hits are written into the pattern)'],
    ['- / =', 'Tempo −1 / +1 (hold Shift for ±10)'],
    ['B', 'Tap tempo (tap in time, 2+ taps)'],
    ['Shift + B', 'Type a tempo (or click the BPM)'],
  ]],
  ['Sounds', [
    ['/', 'Browse sounds: type to search, ↑↓ preview, Enter load'],
    [', / .', 'Previous / next variation (samples: pitch −1 / +1)'],
    ['O', 'Import audio files onto the track (or drag them onto a track)'],
  ]],
  ['Patterns', [
    ['Z X C V', 'Switch to pattern A–D (on the next bar while playing)'],
    ['Shift + Z X C V', 'Copy the current pattern there, then switch'],
  ]],
  ['Tracks', [
    ['1 – 8', 'Select track (and preview its sound)'],
    ['↑ / ↓', 'Previous / next track'],
    ['[ / ]', 'Track volume down / up'],
    ['M / N', 'Mute / solo track'],
    ['Backspace', 'Clear track (Shift: clear whole pattern)'],
    ['Ctrl+Z / Ctrl+Shift+Z', 'Undo / redo (a recorded take undoes in one go)'],
  ]],
  ['Step mode', [
    ['Q W E R T Y U I', 'Toggle steps 1–8'],
    ['A S D F G H J K', 'Toggle steps 9–16'],
    ['Shift + step key', 'Toggle accent'],
    ['← / →  Enter', 'Move cursor / toggle step at cursor'],
  ]],
  ['Pad mode', [
    ['A S D F G H J K', 'Play tracks 1–8'],
    ['Q W E R T Y U I', 'Play tracks 1–8 accented (or hold Shift)'],
  ]],
  ['Break slicer (sample tracks)', [
    ['L', 'Slice the track: 8 → 16 → off'],
    ['Shift + L', 'Change bar length (if the break plays too fast/slow)'],
    ['; / \'', 'Previous / next slice for the step at the cursor'],
    ['Slice mode', 'The 16 step keys play slices 1–16 (Shift = accent)'],
  ]],
  ['Other', [
    ['?  /  Esc', 'Show / close this help'],
  ]],
];

/** Maps a key press to an action, or null if the key isn't bound (so the browser handles it). */
export function keyToAction(k: KeyInput, mode: Mode): Action | null {
  if (k.ctrl) {
    if (k.code === 'KeyZ' && !k.alt) return { type: k.shift ? 'redo' : 'undo' };
    if (k.code === 'KeyY' && !k.alt) return { type: 'redo' };
    return null; // leave other Ctrl shortcuts to the browser
  }
  if (k.alt) return null;

  // Keys that make sense to hold down and auto-repeat.
  switch (k.code) {
    case 'ArrowLeft': return { type: 'moveCursor', delta: -1 };
    case 'ArrowRight': return { type: 'moveCursor', delta: 1 };
    case 'ArrowUp': return { type: 'moveTrack', delta: -1 };
    case 'ArrowDown': return { type: 'moveTrack', delta: 1 };
    case 'Minus': return { type: 'tempo', delta: k.shift ? -10 : -1 };
    case 'Equal': return { type: 'tempo', delta: k.shift ? 10 : 1 };
    case 'BracketLeft': return { type: 'volume', delta: -0.05 };
    case 'BracketRight': return { type: 'volume', delta: 0.05 };
  }

  // Everything else is a toggle or a hit: ignore auto-repeat so holding a key doesn't machine-gun.
  if (k.repeat) return null;

  if (mode === 'step') {
    const step = STEP_KEYS.indexOf(k.code);
    if (step >= 0) return { type: 'toggleStep', step, accent: k.shift };
    if (k.code === 'Enter') return { type: 'toggleCursorStep', accent: k.shift };
  } else if (mode === 'slice') {
    const slice = STEP_KEYS.indexOf(k.code);
    if (slice >= 0) return { type: 'slicePad', slice, accent: k.shift };
  } else {
    const pad = PAD_KEYS.indexOf(k.code);
    if (pad >= 0) return { type: 'pad', track: pad, accent: k.shift };
    const accentPad = ACCENT_PAD_KEYS.indexOf(k.code);
    if (accentPad >= 0) return { type: 'pad', track: accentPad, accent: true };
  }

  const track = TRACK_KEYS.indexOf(k.code);
  if (track >= 0) return { type: 'selectTrack', track };

  const pattern = PATTERN_KEYS.indexOf(k.code);
  if (pattern >= 0) return { type: 'selectPattern', index: pattern, copy: k.shift };

  switch (k.code) {
    case 'Space': return { type: 'togglePlay' };
    case 'Tab': return { type: 'toggleMode' };
    case 'Backquote': return { type: 'toggleRecord' };
    case 'KeyM': return { type: 'mute' };
    case 'KeyN': return { type: 'solo' };
    case 'Backspace': return { type: k.shift ? 'clearAll' : 'clearTrack' };
    case 'Slash': return { type: k.shift ? 'toggleHelp' : 'openBrowser' };
    case 'Comma': return { type: 'variation', delta: -1 };
    case 'Period': return { type: 'variation', delta: 1 };
    case 'KeyO': return { type: 'importFiles' };
    case 'KeyB': return { type: k.shift ? 'editTempo' : 'tapTempo' };
    case 'KeyL': return { type: k.shift ? 'cycleBars' : 'cycleSlicing' };
    case 'Semicolon': return { type: 'nudgeSlice', delta: -1 };
    case 'Quote': return { type: 'nudgeSlice', delta: 1 };
    case 'Escape': return { type: 'closeHelp' };
  }
  return null;
}
