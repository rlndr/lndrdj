import { describe, expect, it } from 'vitest';
import { createHistory, dispatch, reduce } from './actions';
import { type KeyInput, keyToAction } from './keymap';
import { MAX_BPM, createInitialState, deserialize, isAudible, serialize } from './state';

const key = (code: string, mods: Partial<KeyInput> = {}): KeyInput => ({
  code,
  shift: false,
  ctrl: false,
  alt: false,
  repeat: false,
  ...mods,
});

function blank() {
  const s = createInitialState();
  return reduce(s, { type: 'clearAll' });
}

describe('keymap', () => {
  it('maps the two letter rows to steps 1–16', () => {
    expect(keyToAction(key('KeyQ'))).toEqual({ type: 'toggleStep', step: 0, accent: false });
    expect(keyToAction(key('KeyI'))).toEqual({ type: 'toggleStep', step: 7, accent: false });
    expect(keyToAction(key('KeyA'))).toEqual({ type: 'toggleStep', step: 8, accent: false });
    expect(keyToAction(key('KeyK', { shift: true }))).toEqual({ type: 'toggleStep', step: 15, accent: true });
  });

  it('maps number keys to tracks and space to play', () => {
    expect(keyToAction(key('Digit3'))).toEqual({ type: 'selectTrack', track: 2 });
    expect(keyToAction(key('Space'))).toEqual({ type: 'togglePlay' });
  });

  it('ignores auto-repeat for toggles but not for tempo', () => {
    expect(keyToAction(key('KeyQ', { repeat: true }))).toBeNull();
    expect(keyToAction(key('Equal', { repeat: true }))).toEqual({ type: 'tempo', delta: 1 });
  });

  it('leaves unbound Ctrl shortcuts to the browser', () => {
    expect(keyToAction(key('KeyR', { ctrl: true }))).toBeNull();
    expect(keyToAction(key('KeyZ', { ctrl: true }))).toEqual({ type: 'undo' });
    expect(keyToAction(key('KeyZ', { ctrl: true, shift: true }))).toEqual({ type: 'redo' });
  });
});

describe('reducer', () => {
  it('toggles steps on the selected track and cycles accent with shift', () => {
    let s = reduce(blank(), { type: 'selectTrack', track: 1 });
    s = reduce(s, { type: 'toggleStep', step: 4, accent: false });
    expect(s.tracks[1].steps[4]).toBe(1);
    expect(s.cursor).toBe(4);
    s = reduce(s, { type: 'toggleStep', step: 4, accent: true });
    expect(s.tracks[1].steps[4]).toBe(2);
    s = reduce(s, { type: 'toggleStep', step: 4, accent: true });
    expect(s.tracks[1].steps[4]).toBe(1);
    s = reduce(s, { type: 'toggleStep', step: 4, accent: false });
    expect(s.tracks[1].steps[4]).toBe(0);
  });

  it('wraps the cursor and track selection', () => {
    let s = reduce(blank(), { type: 'moveCursor', delta: -1 });
    expect(s.cursor).toBe(15);
    s = reduce(s, { type: 'moveTrack', delta: -1 });
    expect(s.track).toBe(s.tracks.length - 1);
  });

  it('clamps tempo', () => {
    let s = blank();
    for (let i = 0; i < 10; i++) s = reduce(s, { type: 'tempo', delta: 10 });
    expect(s.bpm).toBe(MAX_BPM);
  });

  it('solo silences other tracks; mute silences the track', () => {
    let s = reduce(blank(), { type: 'solo' });
    expect(isAudible(s, 0)).toBe(true);
    expect(isAudible(s, 1)).toBe(false);
    s = reduce(s, { type: 'mute' });
    expect(isAudible(s, 0)).toBe(false);
  });
});

describe('undo / redo', () => {
  it('undoes and redoes pattern edits but not navigation', () => {
    let s = blank();
    let h = createHistory();
    [s, h] = dispatch(s, h, { type: 'toggleStep', step: 0, accent: false });
    [s, h] = dispatch(s, h, { type: 'moveCursor', delta: 3 });
    [s, h] = dispatch(s, h, { type: 'toggleStep', step: 5, accent: false });
    expect(h.past).toHaveLength(2);

    [s, h] = dispatch(s, h, { type: 'undo' });
    expect(s.tracks[0].steps[5]).toBe(0);
    expect(s.tracks[0].steps[0]).toBe(1);

    [s, h] = dispatch(s, h, { type: 'redo' });
    expect(s.tracks[0].steps[5]).toBe(1);

    // A new edit clears the redo stack.
    [s, h] = dispatch(s, h, { type: 'undo' });
    [s, h] = dispatch(s, h, { type: 'toggleStep', step: 9, accent: false });
    expect(h.future).toHaveLength(0);
  });
});

describe('persistence', () => {
  it('round-trips a pattern', () => {
    let s = reduce(blank(), { type: 'toggleStep', step: 3, accent: true });
    s = reduce(s, { type: 'tempo', delta: -20 });
    s = reduce(s, { type: 'mute' });
    const loaded = deserialize(serialize(s))!;
    expect(loaded.bpm).toBe(s.bpm);
    expect(loaded.tracks).toEqual(s.tracks);
    expect(loaded.playing).toBe(false);
  });

  it('rejects garbage and repairs bad fields', () => {
    expect(deserialize(null)).toBeNull();
    expect(deserialize('not json')).toBeNull();
    expect(deserialize('{"version":2}')).toBeNull();

    const loaded = deserialize(
      JSON.stringify({ version: 1, bpm: 9999, tracks: [{ name: 'X', voice: 'nope', steps: [2, 'a'], volume: 'loud' }] }),
    )!;
    expect(loaded.bpm).toBe(MAX_BPM);
    expect(loaded.tracks).toHaveLength(8);
    expect(loaded.tracks[0].voice).toBe('kick');
    expect(loaded.tracks[0].steps.slice(0, 3)).toEqual([2, 0, 0]);
    expect(loaded.tracks[0].volume).toBe(0.8);
  });
});
