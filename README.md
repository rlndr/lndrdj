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
| `Tab` | Switch Step mode / Pad mode |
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

**Step mode:** `Q`–`I` and `A`–`K` toggle steps 1–16 on the selected track (`Shift` = accent).

**Pad mode:** `A S D F G H J K` play tracks 1–8 live; the top row `Q`–`I` plays them accented. Press `` ` `` (backtick) to arm recording: while playing, hits are snapped to the nearest step and written into the current pattern.

## Sounds

Every built-in sound has endless numbered **variations** (`v1`, `v2`, …): each is a repeatable random tweak of the sound's pitch, length, tone and character, so a song saved with "Laser Zap v7" always sounds the same. `v0` is the original.

Imported samples are stored in the browser (IndexedDB), so they survive reloads. Delete one from the sound browser with `Shift+Delete`.

## Layout

- `src/keymap.ts`: physical key → action (the only place key bindings live)
- `src/actions.ts`: pure reducer and undo history
- `src/state.ts`: data model and autosave (with migration of older saves)
- `src/audio/sounds.ts`: the synth sound library
- `src/audio/vary.ts`: seeded, repeatable sound variations
- `src/audio/samples.ts`: imported samples (IndexedDB storage, decoding, playback)
- `src/audio/scheduler.ts`: look-ahead sequencer clock (worker-driven, sample-accurate)
- `src/audio/engine.ts`: AudioContext, per-track mixer buses
- `src/library.ts`: library listing and search
- `src/browser.ts`: sound browser overlay
- `src/tempo.ts`: tap tempo
- `src/ui.ts`: DOM grid rendering
