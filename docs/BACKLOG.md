# Backlog

One line per item: `- YYYY-MM-DD · what · why: ... · from: plan-slug`. Pruned at every ship.

- 2026-12-05 · Medium-format frames whose side lands on the outer edge of the film base are still marked auto (_DSF9302 left, _DSF9300 bottom) · why: a line of border stays in the picture and the Frame step shows no Check badge · from: fng-first-build
- 2026-12-05 · 35mm strips are cropped as the whole visible strip, not one frame; DSCF1570 still shows the strip end at the left · why: frame gaps are not detected, so each scan needs manual corners · from: fng-first-build
- 2026-12-05 · Tune the clip rule, vividness default and edge percentile with the owner in the tuning panel · why: the color rule was built switchable on purpose and has not been chosen · from: fng-first-build
- 2026-12-05 · Expired film converts with blotchy blue and one cyan frame · why: per-frame histogram edges are thrown by fog; sharing edges across a roll may help · from: fng-first-build
- 2026-12-05 · The app still panics at launch if the default library folder cannot be created either · why: only the saved-folder case got a fallback · from: fng-first-build
- 2026-12-05 · Corner editor saves on every key repeat · why: safe since the roll lock, but each save rescans every roll.json, so it slows with library size · from: fng-first-build
- 2026-12-05 · Disk-image packaging, signing, notarization and bundling LibRaw into the app · why: the built app links Homebrew LibRaw and runs only on this Mac · from: fng-first-build
- 2026-12-05 · Click through the new interface end to end on real scans · why: the screens were tested against the simulated backend only · from: fng-lights-on
- 2026-12-05 · Auto-rotate each frame upright from picture content (horizon or subject detection), no roll default · why: owner's requirement; a simple sky-side guess got 6 of 11 Lomography frames, so it needs a better detector · from: fng-lights-on
- 2026-12-05 · "Match to frame", "Save as look" and a luma histogram · why: shown in the approved mockup, left out of this build · from: fng-lights-on
- 2026-12-05 · A scan that fails to decode leaves its copy in Originals/ with no frame in the roll · why: originals are never deleted; nothing lists the orphan · from: fng-lights-on
- 2026-12-05 · Exposure's typed field shows no plus sign · why: the kit's NumberField has no sign option · from: fng-lights-on
- 2026-12-05 · Show the embedded camera preview instantly at import, decode in the background · why: the next speed lever if 1.3 s a frame is not enough · from: fng-lights-on
