# samples/

Drop audio files here (WAV, MP3, OGG, FLAC, AIFF, M4A) and they show up in the app's sound browser (`/`) every time it starts. While `npm run dev` is running, adding a file reloads the page with it included.

- **Subfolders become search words.** `samples/breaks/think.wav` shows up when you search "breaks".
- **Put the tempo in break file names** (for example `funky_break_96bpm.wav`) so the break slicer knows how long the loop is. Otherwise it guesses, and you can correct the guess with `Shift+L`.
- **Trim breaks to exactly 1, 2 or 4 bars** with no silence at the start, so the slices land on the beat. WAV is best: MP3s often add a short gap at the start.
- Songs remember project samples by their path. If you rename or move a file, any track using it shows as missing until you load it again.

**Git:** files here are part of the repo and get committed with the project, so songs and the samples they use stay together. The repo is public on GitHub, so only add samples that are free to share (e.g. CC0 or your own recordings).
