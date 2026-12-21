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
- 2026-12-05 · "Match to frame", "Save as look" and a luma histogram · why: shown in the approved mockup, left out of this build · from: fng-lights-on
- 2026-12-05 · A scan that fails to decode leaves its copy in Originals/ with no frame in the roll · why: originals are never deleted; nothing lists the orphan · from: fng-lights-on
- 2026-12-05 · Show the embedded camera preview instantly at import, decode in the background · why: the next speed lever if 1.3 s a frame is not enough · from: fng-lights-on
- 2026-12-05 · Tone curves · why: owner wants adjustments by slider or curve; only sliders exist · from: interface-round-2
- 2026-12-05 · 35mm frames may still convert washed out · why: the inner-frame measurement cannot help while the crop is the whole strip with sprocket holes · from: interface-round-2
- 2026-12-05 · Try pinch zoom, Full quality load time and the date picker in the installed app · why: zoom, full quality and roll labels were checked only on the simulated backend · from: interface-round-2
- 2026-12-05 · Frame's 100% is one preview pixel, Color's is one full-resolution pixel · why: the zoom design did not say which Frame should use · from: interface-round-2
- 2026-12-05 · Frame's More button always shows its red dot (Loupe and Thirds start on); Tuning sliders turn amber in Whole roll mode · why: both follow the rules as written but read oddly · from: interface-round-2
- 2026-12-05 · Export several rolls at once, each into its own folder; export naming tokens for stock, ISO and date shot · why: export by roll handles one roll at a time · from: interface-round-2
- 2026-12-05 · Export's custom pixel size is still a typed box · why: left typed as an output setting; owner asked only for JPEG quality as a slider · from: interface-round-2
- 2026-12-06 · Click through the Windows app on a real PC: title bar, dialogs, Show in Explorer, pinch zoom, shortcuts, installer and SmartScreen · why: it was only compiled, tested and launched for 15 seconds on a build server · from: overnight-2026-12-06
- 2026-12-06 · Sign the Windows installer and the Mac app · why: both are unsigned, so Windows SmartScreen and macOS Gatekeeper warn · from: overnight-2026-12-06
- 2026-12-06 · First run of the Lightroom plug-in in Lightroom Classic, following lightroom/README.md · why: never run in Lightroom; crop on rotated photos, crop angle sign and curve interpolation are assumptions · from: overnight-2026-12-06
- 2026-12-06 · Lightroom plug-in: Lightroom's tone and white balance sliders work in reverse after conversion · why: inherent to converting in place without a new file; a camera profile or DNG route would avoid it · from: overnight-2026-12-06
- 2026-12-06 · Have a lawyer look at the orientation model's license before selling · why: it starts from torchvision's ImageNet weights (ImageNet images are for non-commercial research), was distilled from an MIT model fine-tuned on COCO and Kaggle photos, and trained on Open Images photos listed as CC BY 2.0 without per-image verification (see crates/fng-orient/model/NOTICE.md) · from: overnight-2026-12-06
- 2026-12-06 · Auto-rotate leaves fogged and expired 35mm frames marked "Check rotation" (12 of 40 trials; 8 of 40 kodakGold and 8 of 44 lomography with the small model) · why: the detector is unsure of them, by design · from: overnight-2026-12-06
- 2026-12-06 · Measure import and export speed on Windows · why: the speed check needs the owner's sample scans · from: overnight-2026-12-06
- 2026-12-06 · Refine the small orientation model: at 0.86 it answers 96 of the 124 sample trials, none wrong (kodakGold 32/40, lomography 36/44, 35mm 28/40), against 112 for the old 40 MB model; validation 93.1% four-way, 69.9% answered at 0.86 (0.42% of those wrong), the old model 95.3% and 83.9% answered at its own 0.5% threshold (0.88) · why: shipped small (6 MB, about 6 MB of app growth instead of 59, 0.12 s a frame) before it met the bar of about 100 answered; next levers are more distillation epochs, more data and a wider input · from: tiny-orient
- 2026-12-20 · Try import from Files and Photos, convert, export and Save to Photos on a real iPad · why: the simulator walkthrough stopped at the Library screen (no Simulator GUI or UI automation on this Mac) · from: 2026-12-20-app-store
- 2026-12-20 · Build and test the signed Mac App Store package; create the App Store record, the $19.99 unlock and the listing on the owner's personal account (appstore/metadata/README.md) · why: needs the paid Apple Developer membership and distribution certificates, not present yet · from: 2026-12-20-app-store
- 2026-12-20 · Test the purchase and Restore across Mac and iPad with StoreKit sandbox accounts · why: only the debug override and unit fallbacks were tested · from: 2026-12-20-app-store
- 2026-12-20 · Move vendored LibRaw from 0.22.2 to 0.22.3 · why: 0.22.3 is current on libraw.org · from: 2026-12-20-app-store
- 2026-12-20 · A full-size export of a 45 MP RAW on an 8 GB iPad · why: memory headroom unmeasured; the raised memory limit is set but untested · from: 2026-12-20-app-store
- 2026-12-20 · iPhone layout (one column, touch) · why: first release is Mac and iPad only · from: 2026-12-20-app-store
- 2026-12-20 · Lightroom plug-in undo names and dialog titles still say Film Negative Guide · why: its test asserts those strings; left out of the rename · from: 2026-12-20-app-store
- 2026-12-20 · Intel Macs: the Mac App Store build is Apple silicon only · why: swift-rs on Xcode 27 builds the StoreKit bridge (fng-store) for the host arch only, so the x86_64 slice of a universal build fails to link with undefined store_* symbols · from: testflight
