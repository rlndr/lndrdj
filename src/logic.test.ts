import { describe, expect, it } from 'vitest';
import { type Action, createHistory, dispatch, reduce } from './actions';
import { nearestStep } from './audio/scheduler';
import { SOUNDS } from './audio/sounds';
import { createVary } from './audio/vary';
import { libraryItems, search } from './library';
import { bpmFromName, fitRate, guessBars, sourceBpm } from './slicer';
import { tapTempo } from './tempo';
import { type KeyInput, keyToAction } from './keymap';
import {
  type AppState,
  AUTO,
  MAX_BPM,
  createInitialState,
  deserialize,
  isAudible,
  naturalSlice,
  serialize,
  sliceAt,
  stepsOf,
} from './state';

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
    expect(s.patterns[2].steps[0][0]).toBe(1);
    expect(s.patterns[0].steps[0][0]).toBe(0);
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
    expect(s.patterns[1].steps[0][5]).toBe(2);
    s = reduce(s, { type: 'toggleStep', step: 5, accent: false });
    expect(s.patterns[1].steps[0][5]).toBe(0);
    expect(s.patterns[0].steps[0][5]).toBe(2);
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
    expect(loaded.patterns[0].steps[0].slice(0, 3)).toEqual([1, 0, 2]);
    expect(loaded.patterns[1].steps.flat().every((v) => v === 0)).toBe(true);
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
    expect(loaded.tracks[0].sound).toBe('kick');
    expect(loaded.tracks[0].name).toBe('Kick'); // unknown sound → default sound and its name
    expect(loaded.tracks[0].volume).toBe(0.8);
    expect(loaded.patterns).toHaveLength(4);
    expect(loaded.patterns[0].steps[0].slice(0, 3)).toEqual([2, 0, 0]);
    expect(loaded.patterns[1].steps).toHaveLength(8);
  });

  it('migrates v2 `voice` to `sound` and keeps sample references and variations', () => {
    const v2 = { version: 2, bpm: 170, tracks: [{ name: 'Reese', voice: 'reese', volume: 0.7 }], patterns: [] };
    const loaded = deserialize(JSON.stringify(v2))!;
    expect(loaded.tracks[0]).toMatchObject({ name: 'Reese', sound: 'reese', variation: 0 });

    const v3 = {
      version: 3,
      bpm: 170,
      tracks: [
        { name: 'My Break', sound: 'sample:abc', variation: -30, volume: 1 },
        { name: 'Laser Zap', sound: 'zap', variation: 12.4, volume: 1 },
      ],
      patterns: [],
    };
    const t = deserialize(JSON.stringify(v3))!.tracks;
    expect(t[0]).toMatchObject({ name: 'My Break', sound: 'sample:abc', variation: -24 });
    expect(t[1]).toMatchObject({ sound: 'zap', variation: 12 });
  });
});

describe('sounds', () => {
  it('assigning a sound renames the track and resets its variation', () => {
    let s = run(blank(), { type: 'selectTrack', track: 7 }, { type: 'variation', delta: 5 });
    expect(s.tracks[7].variation).toBe(5);
    s = reduce(s, { type: 'assignSound', track: 7, sound: 'riser', name: 'Riser' });
    expect(s.tracks[7]).toMatchObject({ sound: 'riser', name: 'Riser', variation: 0 });
  });

  it('synth variations stay at 0 or above; samples transpose both ways within ±24', () => {
    let s = reduce(blank(), { type: 'variation', delta: -1 });
    expect(s.tracks[0].variation).toBe(0);
    s = run(s, { type: 'assignSound', track: 0, sound: 'sample:x', name: 'X' }, { type: 'variation', delta: -3 });
    expect(s.tracks[0].variation).toBe(-3);
    s = reduce(s, { type: 'variation', delta: -100 });
    expect(s.tracks[0].variation).toBe(-24);
  });

  it('variations are repeatable, and variation 0 is the designed default', () => {
    const a = createVary('zap', 7);
    const b = createVary('zap', 7);
    const seqA = [a.around(100, 0.5), a.num(0, 0, 1), a.int(3, 1, 9), a.pick('x', ['p', 'q', 'r'])];
    const seqB = [b.around(100, 0.5), b.num(0, 0, 1), b.int(3, 1, 9), b.pick('x', ['p', 'q', 'r'])];
    expect(seqA).toEqual(seqB);
    expect(createVary('zap', 8).around(100, 0.5)).not.toBe(seqA[0]);

    const orig = createVary('zap', 0);
    expect([orig.around(100, 0.5), orig.num(5, 0, 1), orig.int(3, 1, 9), orig.pick('x', ['p'])]).toEqual([100, 5, 3, 'x']);
  });

  it('around() stays within its spread', () => {
    for (let v = 1; v < 200; v++) {
      const x = createVary('kick', v).around(100, 0.5);
      expect(x).toBeGreaterThanOrEqual(100 / 1.5 - 1e-9);
      expect(x).toBeLessThanOrEqual(150 + 1e-9);
    }
  });

  it('every library sound has a name, category and search tags', () => {
    for (const [id, def] of Object.entries(SOUNDS)) {
      expect(def.name, id).toBeTruthy();
      expect(['Drums', 'Bass', 'FX']).toContain(def.category);
      expect(def.tags.length, id).toBeGreaterThan(0);
    }
  });
});

describe('library search', () => {
  const items = libraryItems([{ id: 'sample:1', name: 'Amen Break', duration: 1.4 }]);
  const names = (q: string) => search(items, q).map((i) => i.name);

  it('lists everything for an empty query, imported samples first', () => {
    expect(names('')).toHaveLength(Object.keys(SOUNDS).length + 1);
    expect(names('')[0]).toBe('Amen Break');
  });

  it('matches names, tags and categories, best matches first', () => {
    expect(names('laser')[0]).toBe('Laser Zap');
    expect(names('kick')[0]).toBe('Kick');
    expect(names('kick')).toEqual(expect.arrayContaining(['808 Boom', 'Hard Kick']));
    expect(names('sci-fi')).toEqual(expect.arrayContaining(['Riser', 'Sonar Ping', 'Glitch']));
    expect(names('break')).toEqual(['Amen Break']);
  });

  it('requires every word to match and allows loose spelling', () => {
    expect(names('fx laser')).toEqual(['Laser Zap']);
    expect(names('bass dnb')).toEqual(expect.arrayContaining(['Reese Bass', 'DnB Snare']));
    expect(names('bass dnb')).not.toContain('Kick');
    expect(names('lsr')).toContain('Laser Zap');
    expect(names('zzzz')).toEqual([]);
  });
});

describe('tap tempo', () => {
  it('needs two taps, then averages the recent intervals', () => {
    let r = tapTempo([], 10);
    expect(r.bpm).toBeNull();
    r = tapTempo(r.taps, 10.5);
    expect(r.bpm).toBe(120);
    r = tapTempo(r.taps, 11.0);
    r = tapTempo(r.taps, 11.52);
    expect(r.bpm).toBe(118);
  });

  it('starts over after a pause', () => {
    const r = tapTempo([10, 10.5], 20);
    expect(r).toEqual({ taps: [20], bpm: null });
  });

  it('keys B and Shift+B', () => {
    expect(keyToAction(key('KeyB'), 'pad')).toEqual({ type: 'tapTempo' });
    expect(keyToAction(key('KeyB', { shift: true }), 'step')).toEqual({ type: 'editTempo' });
    expect(keyToAction(key('Slash'), 'step')).toEqual({ type: 'openBrowser' });
    expect(keyToAction(key('Period'), 'pad')).toEqual({ type: 'variation', delta: 1 });
  });

  it('typed tempo is rounded and clamped', () => {
    expect(reduce(blank(), { type: 'setTempo', bpm: 127.6 }).bpm).toBe(128);
    expect(reduce(blank(), { type: 'setTempo', bpm: 5 }).bpm).toBe(60);
    expect(reduce(blank(), { type: 'setTempo', bpm: NaN }).bpm).toBe(172);
  });
});

describe('break slicer', () => {
  /** Blank state with a sample on track 6, sliced. */
  function sliced(slices = 16, bars = 1) {
    return run(
      blank(),
      { type: 'assignSound', track: 5, sound: 'sample:break', name: 'Break' },
      { type: 'setSlicing', track: 5, slices, bars },
      { type: 'selectTrack', track: 5 },
    );
  }

  it('natural slices play the break straight through', () => {
    expect([0, 1, 7, 15].map((s) => naturalSlice(s, 16, 1))).toEqual([0, 1, 7, 15]);
    expect([0, 1, 2, 15].map((s) => naturalSlice(s, 8, 1))).toEqual([0, 0, 1, 7]);
    // A 2-bar break covers 32 steps, so one bar of pattern walks through the first half.
    expect([0, 2, 15].map((s) => naturalSlice(s, 16, 2))).toEqual([0, 1, 7]);
  });

  it('nudging changes the slice at the cursor, turning the step on, and wraps', () => {
    let s = run(sliced(), { type: 'moveCursor', delta: 4 }, { type: 'nudgeSlice', delta: 1 });
    expect(stepsOf(s, 5)[4]).toBe(1);
    expect(sliceAt(s, 5, 4)).toBe(5); // natural 4, nudged +1
    s = run(s, { type: 'nudgeSlice', delta: -6 });
    expect(sliceAt(s, 5, 4)).toBe(15);
  });

  it('nudging does nothing on unsliced tracks', () => {
    const s = blank();
    expect(reduce(s, { type: 'nudgeSlice', delta: 1 })).toBe(s);
  });

  it('recorded slice hits store the slice', () => {
    const s = reduce(sliced(), { type: 'recordHit', track: 5, step: 8, accent: false, slice: 3 });
    expect(stepsOf(s, 5)[8]).toBe(1);
    expect(sliceAt(s, 5, 8)).toBe(3);
  });

  it('clearing a track resets its slices to natural order', () => {
    const s = run(sliced(), { type: 'recordHit', track: 5, step: 8, accent: false, slice: 3 }, { type: 'clearTrack' });
    expect(s.patterns[0].slices[5][8]).toBe(AUTO);
  });

  it('Tab reaches slice mode only on a sliced track', () => {
    let s = run(sliced(), { type: 'toggleMode' }, { type: 'toggleMode' });
    expect(s.mode).toBe('slice');
    s = reduce(s, { type: 'toggleMode' });
    expect(s.mode).toBe('step');
    s = run(blank(), { type: 'toggleMode' }, { type: 'toggleMode' });
    expect(s.mode).toBe('step');
  });

  it('leaving a sliced track drops slice mode back to pad mode', () => {
    let s = run(sliced(), { type: 'toggleMode' }, { type: 'toggleMode' }, { type: 'selectTrack', track: 0 });
    expect(s.mode).toBe('pad');
    s = run(sliced(), { type: 'toggleMode' }, { type: 'toggleMode' }, { type: 'setSlicing', track: 5, slices: 0, bars: 1 });
    expect(s.mode).toBe('pad');
  });

  it('loading a new sound resets slicing; Shift+L cycles bars', () => {
    let s = reduce(sliced(8, 1), { type: 'cycleBars' });
    expect(s.tracks[5].bars).toBe(2);
    s = run(s, { type: 'cycleBars' }, { type: 'cycleBars' }, { type: 'cycleBars' });
    expect(s.tracks[5].bars).toBe(1);
    s = reduce(s, { type: 'assignSound', track: 5, sound: 'kick', name: 'Kick' });
    expect(s.tracks[5]).toMatchObject({ slices: 0, bars: 1 });
  });

  it('slice edits undo', () => {
    let s = sliced();
    let h = createHistory();
    [s, h] = dispatch(s, h, { type: 'nudgeSlice', delta: 3 });
    [s, h] = dispatch(s, h, { type: 'undo' });
    expect(stepsOf(s, 5)[0]).toBe(0);
    expect(s.patterns[0].slices[5][0]).toBe(AUTO);
  });

  it('copying a pattern copies its slices', () => {
    const s = run(sliced(), { type: 'nudgeSlice', delta: 2 }, { type: 'selectPattern', index: 1, copy: true });
    expect(sliceAt(s, 5, 0)).toBe(2);
  });

  it('slice keys in slice mode', () => {
    expect(keyToAction(key('KeyQ'), 'slice')).toEqual({ type: 'slicePad', slice: 0, accent: false });
    expect(keyToAction(key('KeyK', { shift: true }), 'slice')).toEqual({ type: 'slicePad', slice: 15, accent: true });
    expect(keyToAction(key('KeyL'), 'step')).toEqual({ type: 'cycleSlicing' });
    expect(keyToAction(key('KeyL', { shift: true }), 'pad')).toEqual({ type: 'cycleBars' });
    expect(keyToAction(key('Quote'), 'slice')).toEqual({ type: 'nudgeSlice', delta: 1 });
  });

  it('reads tempo from file names', () => {
    expect(bpmFromName('amen_136bpm')).toBe(136);
    expect(bpmFromName('Funky Drummer 101 BPM')).toBe(101);
    expect(bpmFromName('break-96-bpm-take2')).toBe(96);
    expect(bpmFromName('think break')).toBeNull();
    expect(bpmFromName('loop 5bpm')).toBeNull();
  });

  it('guesses bar length', () => {
    expect(guessBars(60 / 90 * 4, null)).toBe(1); // 1 bar at 90
    expect(guessBars((60 / 90) * 8, null)).toBe(2); // 2 bars at 90
    // Ambiguous: 4 bars at 170 has the same length as 2 bars at 85; the guess picks 2 (Shift+L fixes it).
    expect(guessBars((60 / 170) * 16, null)).toBe(2);
    expect(guessBars((60 / 136) * 8, 136)).toBe(2); // name says 136: 2 bars
  });

  it('fits a break to the tempo', () => {
    const oneBarAt90 = (60 / 90) * 4;
    expect(fitRate(oneBarAt90, 1, 90)).toBeCloseTo(1);
    expect(fitRate(oneBarAt90, 1, 180)).toBeCloseTo(2);
    expect(sourceBpm(oneBarAt90, 1)).toBe(90);
  });

  it('saves and loads slicing, and migrates v3 patterns', () => {
    const s = run(sliced(8, 2), { type: 'nudgeSlice', delta: 5 });
    const loaded = deserialize(serialize(s))!;
    expect(loaded.tracks[5]).toMatchObject({ sound: 'sample:break', slices: 8, bars: 2 });
    expect(loaded.patterns).toEqual(s.patterns);

    const v3 = { version: 3, bpm: 170, tracks: [], patterns: [[[1, 0, 2]]] };
    const migrated = deserialize(JSON.stringify(v3))!;
    expect(migrated.patterns[0].steps[0].slice(0, 3)).toEqual([1, 0, 2]);
    expect(migrated.patterns[0].slices[0][0]).toBe(AUTO);

    // Synth tracks can't be sliced; bad values are dropped.
    const bad = { version: 4, bpm: 170, tracks: [{ sound: 'kick', slices: 16, bars: 3 }], patterns: [] };
    expect(deserialize(JSON.stringify(bad))!.tracks[0]).toMatchObject({ slices: 0, bars: 1 });
  });
});
