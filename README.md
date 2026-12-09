# LNDR//DJ

A keyboard-driven drum machine in the browser. It comes with 25 built-in sounds (drums, basses, sci-fi FX), all synthesized live with the Web Audio API, and you can import your own audio files.

```bash
npm install
npm run dev      # open the printed URL, press Space to play
npm test         # unit tests
npm run build    # production build in dist/
```

Press `?` in the app for the full key map. The essentials:

| Keys | Action |
|---|---|
| `Space` | Play / stop |
| `Tab` | Switch Step / Pad / Slice mode |
| `1`–`8` | Select track (previews the sound) |
| `Z X C V` | Switch to pattern A–D (waits for the next bar while playing; `Shift` copies the current pattern first) |
| `-` / `=` | Tempo (`Shift` for ±10) |
| `B` | Tap tempo |
| `Shift+B` | Type a tempo (or click the BPM) |
| `/` | Sound browser: type to search, `↑↓` preview, `Enter` load onto the track |
| `,` / `.` | Previous / next variation of the track's sound (imported samples: pitch down / up a semitone) |
| `O` | Import audio files onto the selected track (or drag files onto a track) |
| `M` / `N` | Mute / solo |
| `[` / `]` | Track volume |
| `Ctrl+Z` | Undo (a recorded take undoes in one go) |
| `L` | Slice a sample track: 8 → 16 → off |
| `Shift+L` | Change a sliced break's bar length (if it plays too fast or slow) |
| `;` / `'` | Previous / next slice for the step at the cursor |

**Step mode:** `Q`–`I` and `A`–`K` toggle steps 1–16 on the selected track (`Shift` = accent).

**Pad mode:** `A S D F G H J K` play tracks 1–8 live; the top row `Q`–`I` plays them accented. Press `` ` `` (backtick) to arm recording: while playing, hits are snapped to the nearest step and written into the current pattern.

## Sounds

Every built-in sound has endless numbered **variations** (`v1`, `v2`, …): each is a repeatable random tweak of the sound's pitch, length, tone and character, so a song saved with "Laser Zap v7" always sounds the same. `v0` is the original.

There are two ways to add your own audio:

- **`samples/` folder (recommended):** files there load automatically every time the app starts, and subfolders become search words. See [samples/README.md](samples/README.md).
- **`O` or drag-and-drop:** files are stored in the browser (IndexedDB). They survive reloads but are tied to that browser and address. Delete one from the sound browser with `Shift+Delete`.

## Break slicer

1. Load a drum break onto a track: `/` to search, or `O`.
2. Press `L` to cut it into 8 slices (press again for 16). The break is fitted to your tempo, which also changes its pitch, as on classic jungle records. The bar length comes from a BPM in the file name (`think_break_98bpm.wav`) or is guessed; `Shift+L` fixes a wrong guess.
3. **Step mode:** each active step plays the slice from that point in the break, so turning on every step plays the break straight through. Rearrange it with `;` / `'` on the step under the cursor. Cells show the slice number.
4. **Slice mode** (`Tab` until it says SLICE MODE): the 16 step keys play slices 1–16 live. Arm recording with `` ` `` to capture what you play.

A sliced track plays one slice at a time, like a hardware sampler, so each slice cuts off the previous one.

## Layout

- `src/keymap.ts`: physical key → action (the only place key bindings live)
- `src/actions.ts`: pure reducer and undo history
- `src/state.ts`: data model and autosave (with migration of older saves)
- `src/audio/sounds.ts`: the synth sound library
- `src/audio/vary.ts`: seeded, repeatable sound variations
- `src/audio/samples.ts`: imported and project samples (IndexedDB storage, decoding, playback, slicing)
- `src/slicer.ts`: break tempo detection and fitting
- `src/audio/scheduler.ts`: look-ahead sequencer clock (worker-driven, sample-accurate)
- `src/audio/engine.ts`: AudioContext, per-track mixer buses
- `src/library.ts`: library listing and search
- `src/browser.ts`: sound browser overlay
- `src/tempo.ts`: tap tempo
- `src/ui.ts`: DOM grid rendering
