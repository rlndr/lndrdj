import type { Action } from './actions';

/**
 * Physical key codes (KeyboardEvent.code) so the layout is position-based and
 * works the same on QWERTY, AZERTY, Dvorak, etc.
 */
export const STEP_KEYS = [
  'KeyQ', 'KeyW', 'KeyE', 'KeyR', 'KeyT', 'KeyY', 'KeyU', 'KeyI', // steps 1–8
  'KeyA', 'KeyS', 'KeyD', 'KeyF', 'KeyG', 'KeyH', 'KeyJ', 'KeyK', // steps 9–16
] as const;

/** Labels shown under each grid column. */
export const STEP_LABELS = STEP_KEYS.map((c) => c.slice(3));

export const TRACK_KEYS = ['Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6', 'Digit7', 'Digit8'] as const;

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
    ['- / =', 'Tempo −1 / +1 (hold Shift for ±10)'],
  ]],
  ['Tracks', [
    ['1 – 8', 'Select track (and preview its sound)'],
    ['↑ / ↓', 'Previous / next track'],
    ['[ / ]', 'Track volume down / up'],
    ['M', 'Mute track'],
    ['N', 'Solo track'],
  ]],
  ['Steps', [
    ['Q W E R T Y U I', 'Toggle steps 1–8'],
    ['A S D F G H J K', 'Toggle steps 9–16'],
    ['Shift + step key', 'Toggle accent'],
    ['← / →', 'Move cursor'],
    ['Enter', 'Toggle step at cursor (Shift for accent)'],
    ['Backspace', 'Clear track (Shift: clear all)'],
    ['Ctrl+Z / Ctrl+Shift+Z', 'Undo / redo'],
  ]],
  ['Other', [
    ['?', 'Show / hide this help'],
    ['Esc', 'Close help'],
  ]],
];

/** Maps a key press to an action, or null if the key isn't bound (so the browser handles it). */
export function keyToAction(k: KeyInput): Action | null {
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

  // Everything else is a toggle: ignore auto-repeat so holding a key doesn't flicker.
  if (k.repeat) return null;

  const step = STEP_KEYS.indexOf(k.code as (typeof STEP_KEYS)[number]);
  if (step >= 0) return { type: 'toggleStep', step, accent: k.shift };

  const track = TRACK_KEYS.indexOf(k.code as (typeof TRACK_KEYS)[number]);
  if (track >= 0) return { type: 'selectTrack', track };

  switch (k.code) {
    case 'Space': return { type: 'togglePlay' };
    case 'Enter': return { type: 'toggleCursorStep', accent: k.shift };
    case 'KeyM': return { type: 'mute' };
    case 'KeyN': return { type: 'solo' };
    case 'Backspace': return { type: k.shift ? 'clearAll' : 'clearTrack' };
    case 'Slash': return k.shift ? { type: 'toggleHelp' } : null;
    case 'Escape': return { type: 'closeHelp' };
  }
  return null;
}
