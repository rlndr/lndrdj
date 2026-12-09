# LNDR//DJ

Keyboard-driven drum machine web app (TypeScript, Vite, Web Audio API, no UI framework).

**Start here:** read [docs/PROGRESS.md](docs/PROGRESS.md) for what's built, what's next, and open decisions. Update it at the end of each work session.

## Commands

```bash
npm run dev        # dev server (default port 5173)
npm test           # unit tests (Vitest)
npm run typecheck  # tsc --noEmit
npm run build      # typecheck + production build
```

## Working agreements

- Work in phases; commit at the end of a phase when asked, one commit per phase, on `master`.
- Keyboard first: every feature gets a key binding in `src/keymap.ts` and a line in its `HELP` list (the in-app `?` overlay); update the README key table too.
- Saved-data changes need a version bump, a migration in `deserialize`, and a test.
- Don't bundle copyrighted audio. Built-in sounds are synthesized; users bring their own samples via `samples/` or import.

## Verifying changes

- Run `npm run typecheck` and `npm test`.
- Then drive the real app: install `playwright-core` in a scratch directory (not the project) and launch the system Chromium (`/usr/bin/chromium`, args `--autoplay-policy=no-user-gesture-required --no-sandbox`). Press keys, read the DOM, take screenshots and look at them, and check for console errors.
- Sounds can be measured by rendering them offline in the page: `await import('/src/audio/sounds.ts')` then `playSynth` into an `OfflineAudioContext` and check peak levels.
- The user often has their own dev server running on 5173. Leave it alone: start a separate one with `npx vite --port 5179 --strictPort --bypass-lock`, and kill only that one afterwards (`lsof -ti:5179 -sTCP:LISTEN | xargs -r kill`).
- Put test audio files in `samples/` only temporarily (the user's open page will pick them up), and delete them afterwards.
