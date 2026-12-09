# LNDR//DJ

A keyboard-driven drum machine in the browser. Every sound is synthesized live with the Web Audio API, so there are no sample files.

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
| `M` / `N` | Mute / solo |
| `[` / `]` | Track volume |
| `Ctrl+Z` | Undo (a recorded take undoes in one go) |

**Step mode:** `Q`–`I` and `A`–`K` toggle steps 1–16 on the selected track (`Shift` = accent).

**Pad mode:** `A S D F G H J K` play tracks 1–8 live; the top row `Q`–`I` plays them accented. Press `` ` `` (backtick) to arm recording: while playing, hits are snapped to the nearest step and written into the current pattern.

## Layout

- `src/keymap.ts`: physical key → action (the only place key bindings live)
- `src/actions.ts`: pure reducer and undo history
- `src/state.ts`: data model and autosave
- `src/audio/voices.ts`: synthesized drum and FX voices
- `src/audio/scheduler.ts`: look-ahead sequencer clock (worker-driven, sample-accurate)
- `src/audio/engine.ts`: AudioContext, per-track mixer buses
- `src/ui.ts`: DOM grid rendering
