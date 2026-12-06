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
- 2026-12-05 · Show the embedded camera preview instantly at import, decode in the background · why: the next speed lever if 1.3 s a frame is not enough · from: fng-lights-on
- 2026-12-05 · Auto-rotate trial: Apple's scene classifier picked the right turn on about 28 of 36 samples, face and person detection were unreliable · why: the classifier is the usable signal on Mac; a horizon finder and a Windows detector are untried (.maktub/notes/auto-rotate-spike.md) · from: interface-round-2
- 2026-12-05 · Tone curves · why: owner wants adjustments by slider or curve; only sliders exist · from: interface-round-2
- 2026-12-05 · 35mm frames may still convert washed out · why: the inner-frame measurement cannot help while the crop is the whole strip with sprocket holes · from: interface-round-2
- 2026-12-05 · Try pinch zoom, Full quality load time and the date picker in the installed app · why: zoom, full quality and roll labels were checked only on the simulated backend · from: interface-round-2
- 2026-12-05 · Frame's 100% is one preview pixel, Color's is one full-resolution pixel · why: the zoom design did not say which Frame should use · from: interface-round-2
- 2026-12-05 · Frame's More button always shows its red dot (Loupe and Thirds start on); Tuning sliders turn amber in Whole roll mode · why: both follow the rules as written but read oddly · from: interface-round-2
- 2026-12-05 · Export several rolls at once, each into its own folder; export naming tokens for stock, ISO and date shot · why: export by roll handles one roll at a time · from: interface-round-2
- 2026-12-05 · Export's custom pixel size is still a typed box · why: left typed as an output setting; owner asked only for JPEG quality as a slider · from: interface-round-2
