# LNDR//DJ: progress and next steps

_Last updated: 2026-12-08_

## The goal

A keyboard-driven drum machine / groove box for making electronic music (drum & bass and sci-fi sounds in particular), built as a web app. The original wishes:

| Wish | Status |
|---|---|
| Keyboard control wherever possible | ✅ Everything is on the keyboard; the mouse is optional |
| Lots of samples, incl. drum & bass and sci-fi FX | ✅ 25 synthesized sounds with endless variations, plus your own files |
| Add sounds on the fly while music plays | ✅ Sound browser, import and slicing all work without stopping playback |
| Save and load songs | 🟡 Partly: the current song autosaves in the browser, but there is no way yet to save songs to files, keep several, or export audio |

## What's built (one commit per phase, on `master`)

1. **Step sequencer MVP** (`3d62b19`): 8 tracks × 16 steps, synthesized drums, play/stop, tempo, accents, mute/solo/volume, undo/redo, autosave.
2. **Live jamming** (`784cc6b`): patterns A–D on `Z X C V` (switches wait for the next bar), Pad mode for playing tracks live, recording that snaps hits to the nearest step.
3. **Sound library** (`97d4b50`): 25 synth sounds with seeded variations (`,` `.`), sound browser with search (`/`), importing audio files (`O` or drag-and-drop, stored in IndexedDB), tap tempo (`B`) and typed tempo (`Shift+B`).
4. **Break slicer** (`4d4e1e6`): slicing a sample into 8/16 slices (`L`), fitted to the tempo, per-step slice choice (`;` `'`), Slice mode for playing slices live, and the `samples/` folder that loads automatically.

The full key map is in the [README](../README.md) and in the app (`?`).

## Next up: Phase 4, saving songs and exporting audio

This completes the last original wish. Suggested scope:

- **Save / load song files**: a `.lndr` file (JSON) holding tempo, tracks, sounds, variations, slicing and all four patterns. `serialize`/`deserialize` in `src/state.ts` already do the format work, including version migration, so this is mostly file download/upload plus keys.
  - Decide: embed imported samples in the file (bigger, but self-contained and shareable) or reference them by id (small, but only works on the same machine). Embedding IndexedDB samples and referencing `samples/` files by path is a reasonable middle ground.
- **Several songs in the browser**: a song list ("new / open / save as") on top of the current single autosave slot.
- **Song mode**: chain patterns into an arrangement (e.g. `A A B A C D`) instead of switching by hand.
- **WAV export**: render the song with an `OfflineAudioContext`. Sounds and sample playback already take a `BaseAudioContext`; the work is making `AudioEngine` and the scheduler drive an offline context and step through the song without the real-time clock.
- **Key choices**: free keys are `P`, `9`, `0`, `\`, and `Ctrl+S`/`Ctrl+O` (currently passed to the browser, so they'd need to be claimed in `keymap.ts`).

## Ideas for later

- Effects: filter sweeps, delay, reverb, bit-crush (per track and/or master)
- Swing
- More than 8 tracks; longer patterns (32 steps, so 2-bar breaks play through)
- Time-stretching breaks so they keep their pitch at any tempo (big job)
- MIDI controller support (key bindings already map to actions, so MIDI can produce the same actions)
- A latency setting for recording (see limitations)
- Audio visualizer

## Known limitations

- **Recording timing** relies on the browser's reported output latency. On some Linux audio setups that figure is wrong and hits could land a step late. A manual latency setting would fix it.
- When a pattern switch happens, the grid updates about 0.1 s before you hear it.
- Breaks change pitch when fitted to the tempo (old-school style); there's no time-stretching.
- Patterns are 1 bar, so a 2-bar break only plays its first half by default.
- 8 fixed tracks: loading a sound replaces the selected track's sound.
- Samples imported with `O` live in the browser for one address (including the port). If `npm run dev` starts on another port they seem to vanish (they're still there on the old port). The `samples/` folder avoids this.
- The autosave format is v4. Older saves migrate forward, but older app versions can't read v4.

## Decisions

- **Samples live in the repo** (decided 2026-12-08): audio files in `samples/` are committed with the project, so songs and their breaks stay together. The repo is public on GitHub (https://github.com/rlndr/lndrdj), so only commit samples that are free to share (e.g. CC0 or your own recordings).

## How the code fits together

| File | Role |
|---|---|
| `src/keymap.ts` | Physical keys → actions. The only place bindings live; uses `KeyboardEvent.code`, so it works on any keyboard layout |
| `src/actions.ts` | Pure reducer plus undo history (pattern snapshots; a recording take undoes as one step) |
| `src/state.ts` | Data model, helpers, and the versioned save format with migrations |
| `src/main.ts` | Wiring: applies actions and runs the side effects (sound, file import, tap tempo) |
| `src/audio/scheduler.ts` | Look-ahead clock: a Web Worker timer books notes 100 ms ahead on the audio clock |
| `src/audio/engine.ts` | AudioContext, one mixer bus per track, hi-hat choke, one-slice-at-a-time slicing |
| `src/audio/sounds.ts`, `vary.ts` | Synth sound recipes; `Vary` makes numbered, repeatable variations |
| `src/audio/samples.ts` | IndexedDB and `samples/` loading, sample and slice playback |
| `src/slicer.ts` | Break tempo detection (file-name BPM or guess) and tempo fitting |
| `src/library.ts`, `browser.ts` | Sound list, search, and the browser overlay |
| `src/ui.ts` | DOM rendering of the grid and header |

**Conventions that have worked well:**

- New behaviour = a new `Action`, a key in `keymap.ts` (plus its `HELP` entry), reducer logic if it changes state, and side effects in `main.ts`.
- Any change to saved data: bump the version in `serialize`, migrate older versions in `deserialize`, and add a test.
- Unit tests (`src/logic.test.ts`) cover logic. Audio and UI are verified by driving the real app in headless Chromium (see `CLAUDE.md`).
