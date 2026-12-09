import { describe, expect, it } from 'vitest';
import { type Action, createHistory, dispatch, reduce } from './actions';
import { nearestStep } from './audio/scheduler';
import { type KeyInput, keyToAction } from './keymap';
import { type AppState, MAX_BPM, createInitialState, deserialize, isAudible, serialize, stepsOf } from './state';

const key = (code: string, mods: Partial<KeyInput> = {}): KeyInput => ({
  code,
  shift: false,
  ctrl: false,
  alt: false,
  repeat: false,
  ...mods,
});

/** Initial state with every pattern cleared. */
function blank(): AppState {
  let s = createInitialState();
  for (let p = 0; p < s.patterns.length; p++) {
    s = reduce({ ...s, pattern: p }, { type: 'clearAll' });
  }
  return { ...s, pattern: 0 };
}

function run(s: AppState, ...actions: Action[]): AppState {
  return actions.reduce(reduce, s);
}

describe('keymap', () => {
  it('step mode: the two letter rows are steps 1–16', () => {
    expect(keyToAction(key('KeyQ'), 'step')).toEqual({ type: 'toggleStep', step: 0, accent: false });
    expect(keyToAction(key('KeyA'), 'step')).toEqual({ type: 'toggleStep', step: 8, accent: false });
    expect(keyToAction(key('KeyK', { shift: true }), 'step')).toEqual({ type: 'toggleStep', step: 15, accent: true });
  });

  it('pad mode: home row plays tracks, top row plays them accented', () => {
    expect(keyToAction(key('KeyA'), 'pad')).toEqual({ type: 'pad', track: 0, accent: false });
    expect(keyToAction(key('KeyK'), 'pad')).toEqual({ type: 'pad', track: 7, accent: false });
    expect(keyToAction(key('KeyQ'), 'pad')).toEqual({ type: 'pad', track: 0, accent: true });
    expect(keyToAction(key('Enter'), 'pad')).toBeNull();
  });

  it('pattern keys work in both modes; shift copies', () => {
    for (const mode of ['step', 'pad'] as const) {
      expect(keyToAction(key('KeyX'), mode)).toEqual({ type: 'selectPattern', index: 1, copy: false });
      expect(keyToAction(key('KeyV', { shift: true }), mode)).toEqual({ type: 'selectPattern', index: 3, copy: true });
    }
  });

  it('maps transport keys', () => {
    expect(keyToAction(key('Space'), 'step')).toEqual({ type: 'togglePlay' });
    expect(keyToAction(key('Tab'), 'step')).toEqual({ type: 'toggleMode' });
    expect(keyToAction(key('Backquote'), 'pad')).toEqual({ type: 'toggleRecord' });
    expect(keyToAction(key('Digit3'), 'pad')).toEqual({ type: 'selectTrack', track: 2 });
  });

  it('ignores auto-repeat for toggles and pads but not for tempo', () => {
    expect(keyToAction(key('KeyQ', { repeat: true }), 'step')).toBeNull();
    expect(keyToAction(key('KeyA', { repeat: true }), 'pad')).toBeNull();
    expect(keyToAction(key('Equal', { repeat: true }), 'step')).toEqual({ type: 'tempo', delta: 1 });
  });

  it('leaves unbound Ctrl shortcuts to the browser', () => {
    expect(keyToAction(key('KeyR', { ctrl: true }), 'step')).toBeNull();
    expect(keyToAction(key('KeyZ', { ctrl: true }), 'step')).toEqual({ type: 'undo' });
    expect(keyToAction(key('KeyZ', { ctrl: true, shift: true }), 'step')).toEqual({ type: 'redo' });
  });
});

describe('reducer', () => {
  it('toggles steps on the selected track and cycles accent with shift', () => {
    let s = run(blank(), { type: 'selectTrack', track: 1 }, { type: 'toggleStep', step: 4, accent: false });
    expect(stepsOf(s, 1)[4]).toBe(1);
    expect(s.cursor).toBe(4);
    s = reduce(s, { type: 'toggleStep', step: 4, accent: true });
    expect(stepsOf(s, 1)[4]).toBe(2);
    s = reduce(s, { type: 'toggleStep', step: 4, accent: true });
    expect(stepsOf(s, 1)[4]).toBe(1);
    s = reduce(s, { type: 'toggleStep', step: 4, accent: false });
    expect(stepsOf(s, 1)[4]).toBe(0);
  });

  it('edits only the active pattern', () => {
    const s = run(blank(), { type: 'selectPattern', index: 2, copy: false }, { type: 'toggleStep', step: 0, accent: false });
    expect(s.patterns[2][0][0]).toBe(1);
    expect(s.patterns[0][0][0]).toBe(0);
  });

  it('wraps the cursor and track selection', () => {
    const s = run(blank(), { type: 'moveCursor', delta: -1 }, { type: 'moveTrack', delta: -1 });
    expect(s.cursor).toBe(15);
    expect(s.track).toBe(s.tracks.length - 1);
  });

  it('clamps tempo', () => {
    const s = run(blank(), ...Array<Action>(10).fill({ type: 'tempo', delta: 10 }));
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

describe('patterns', () => {
  it('switches immediately when stopped', () => {
    const s = reduce(blank(), { type: 'selectPattern', index: 1, copy: false });
    expect(s.pattern).toBe(1);
    expect(s.queued).toBeNull();
  });

  it('queues the switch while playing and launches it at the bar', () => {
    let s = run(blank(), { type: 'togglePlay' }, { type: 'selectPattern', index: 2, copy: false });
    expect(s.pattern).toBe(0);
    expect(s.queued).toBe(2);
    s = reduce(s, { type: 'launchQueued' });
    expect(s.pattern).toBe(2);
    expect(s.queued).toBeNull();
  });

  it('pressing the playing pattern cancels a pending switch', () => {
    const s = run(
      blank(),
      { type: 'togglePlay' },
      { type: 'selectPattern', index: 3, copy: false },
      { type: 'selectPattern', index: 0, copy: false },
    );
    expect(s.queued).toBeNull();
    expect(s.pattern).toBe(0);
  });

  it('stopping applies a pending switch', () => {
    const s = run(blank(), { type: 'togglePlay' }, { type: 'selectPattern', index: 1, copy: false }, { type: 'togglePlay' });
    expect(s.pattern).toBe(1);
    expect(s.queued).toBeNull();
  });

  it('shift-copy duplicates the current pattern into the target without sharing arrays', () => {
    let s = run(blank(), { type: 'toggleStep', step: 5, accent: true }, { type: 'selectPattern', index: 1, copy: true });
    expect(s.pattern).toBe(1);
    expect(s.patterns[1][0][5]).toBe(2);
    s = reduce(s, { type: 'toggleStep', step: 5, accent: false });
    expect(s.patterns[1][0][5]).toBe(0);
    expect(s.patterns[0][0][5]).toBe(2);
  });
});

describe('recording', () => {
  it('a recorded hit sets the step, never downgrading an accent', () => {
    let s = reduce(blank(), { type: 'recordHit', track: 3, step: 6, accent: true });
    expect(stepsOf(s, 3)[6]).toBe(2);
    s = reduce(s, { type: 'recordHit', track: 3, step: 6, accent: false });
    expect(stepsOf(s, 3)[6]).toBe(2);
  });

  it('a whole take undoes in one step', () => {
    let s = blank();
    let h = createHistory();
    [s, h] = dispatch(s, h, { type: 'toggleStep', step: 0, accent: false }); // separate edit before the take
    [s, h] = dispatch(s, h, { type: 'toggleRecord' });
    for (const step of [2, 6, 10]) [s, h] = dispatch(s, h, { type: 'recordHit', track: 0, step, accent: false });
    expect(h.past).toHaveLength(2);

    [s, h] = dispatch(s, h, { type: 'undo' });
    expect(stepsOf(s, 0).slice(0, 11)).toEqual([1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    [s, h] = dispatch(s, h, { type: 'redo' });
    expect(stepsOf(s, 0)[10]).toBe(1);
  });

  it('stopping playback starts a new take', () => {
    let s = blank();
    let h = createHistory();
    [s, h] = dispatch(s, h, { type: 'recordHit', track: 0, step: 1, accent: false });
    [s, h] = dispatch(s, h, { type: 'togglePlay' });
    [s, h] = dispatch(s, h, { type: 'recordHit', track: 0, step: 3, accent: false });
    expect(h.past).toHaveLength(2);
  });
});

describe('quantize', () => {
  const dur = 0.1;
  const booked = [0, 1, 2].map((step) => ({ step, time: 1 + step * dur, duration: dur }));

  it('snaps to the nearest step', () => {
    expect(nearestStep(booked, 1.04)).toEqual({ step: 0, booked: true });
    expect(nearestStep(booked, 1.06)).toEqual({ step: 1, booked: true });
    expect(nearestStep(booked, 1.12)).toEqual({ step: 1, booked: true });
  });

  it('flags an early hit on a step that is not booked yet', () => {
    expect(nearestStep(booked, 1.27)).toEqual({ step: 3, booked: false });
  });

  it('wraps from the last step to the first', () => {
    const end = [{ step: 15, time: 5, duration: dur }];
    expect(nearestStep(end, 5.08)).toEqual({ step: 0, booked: false });
  });

  it('hits before the first booked step land on it', () => {
    expect(nearestStep(booked, 0.9)).toEqual({ step: 0, booked: true });
    expect(nearestStep([], 1)).toBeNull();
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
    expect(stepsOf(s, 0)[5]).toBe(0);
    expect(stepsOf(s, 0)[0]).toBe(1);

    [s, h] = dispatch(s, h, { type: 'redo' });
    expect(stepsOf(s, 0)[5]).toBe(1);

    // A new edit clears the redo stack.
    [s, h] = dispatch(s, h, { type: 'undo' });
    [s, h] = dispatch(s, h, { type: 'toggleStep', step: 9, accent: false });
    expect(h.future).toHaveLength(0);
  });
});

describe('persistence', () => {
  it('round-trips all patterns and track settings', () => {
    const s = run(
      blank(),
      { type: 'toggleStep', step: 3, accent: true },
      { type: 'selectPattern', index: 3, copy: false },
      { type: 'toggleStep', step: 7, accent: false },
      { type: 'tempo', delta: -20 },
      { type: 'mute' },
    );
    const loaded = deserialize(serialize(s))!;
    expect(loaded.bpm).toBe(s.bpm);
    expect(loaded.tracks).toEqual(s.tracks);
    expect(loaded.patterns).toEqual(s.patterns);
    expect(loaded.playing).toBe(false);
    expect(loaded.recording).toBe(false);
  });

  it('migrates a version 1 save into pattern A', () => {
    const v1 = { version: 1, bpm: 140, tracks: [{ name: 'Kick', voice: 'kick', steps: [1, 0, 2], volume: 0.5 }] };
    const loaded = deserialize(JSON.stringify(v1))!;
    expect(loaded.bpm).toBe(140);
    expect(loaded.patterns[0][0].slice(0, 3)).toEqual([1, 0, 2]);
    expect(loaded.patterns[1].flat().every((v) => v === 0)).toBe(true);
    expect(loaded.tracks[0].volume).toBe(0.5);
  });

  it('rejects garbage and repairs bad fields', () => {
    expect(deserialize(null)).toBeNull();
    expect(deserialize('not json')).toBeNull();
    expect(deserialize('{"version":9}')).toBeNull();

    const loaded = deserialize(
      JSON.stringify({
        version: 2,
        bpm: 9999,
        tracks: [{ name: 'X', voice: 'nope', volume: 'loud' }],
        patterns: [[[2, 'a']], 'junk'],
      }),
    )!;
    expect(loaded.bpm).toBe(MAX_BPM);
    expect(loaded.tracks).toHaveLength(8);
    expect(loaded.tracks[0].voice).toBe('kick');
    expect(loaded.tracks[0].volume).toBe(0.8);
    expect(loaded.patterns).toHaveLength(4);
    expect(loaded.patterns[0][0].slice(0, 3)).toEqual([2, 0, 0]);
    expect(loaded.patterns[1]).toHaveLength(8);
  });
});
