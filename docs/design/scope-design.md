# Color panel: roll versus frame, Whites and Blacks

Visual reference: option A in `docs/design/scope-mockups.html` (fonts and images resolve from `docs/design/`).

## 1. Scope tabs
- The small Roll / Frame switch in the Adjust header is replaced by two full-width tabs at the very top of the Color screen's right panel: "This frame" (left) and "Whole roll" (right). `role="tablist"`, each `role="tab"` with `aria-selected`.
- The Color screen's root element carries `data-scope="frame"` or `data-scope="roll"`.
- This frame: as today. Active tab solid `--red` with text `#120503`.
- Whole roll: active tab solid `--amber` with text `#120503`; directly under the tabs a banner, background `#3a2a10`, text `#f1c77c`, weight 500: `Changes apply to all N frames` (N = frames in the roll; "1 frame" singular). The panel gets a 3px amber left edge. Inside the panel every slider fill, readout value and readout glow is amber instead of red (glow `rgba(224,160,60,.6)`). In the filmstrip every frame is outlined in amber at full opacity; the current frame keeps a thicker outline (3px) so it can still be found.
- Everything that edits adjustments follows the tab: the main sliders, the Black and white points section, Auto points, Reset (menu label "Reset roll" / "Reset frame"), Copy and Paste.
- The tab resets to "This frame" each time the Color screen is opened. It stays put while moving between frames.
- A loose-frames collection (`roll.kind === "loose"`) has no roll adjustments: the tabs and banner are not shown.
- History entries keep their "Roll · " / "Frame · " prefixes.

## 2. Whites and Blacks
Two sliders in the main list, order: Exposure, Whites, Blacks, a thin divider, Brightness, Temperature, Tint, Vividness.

- No new stored field. Each slider is a view of the three per-channel trims already in `Adjust` (`white_trim`, `black_trim`, each channel -0.2..0.2) of the active scope.
- Shown value = `round(-mean(trim) * 500)`, range -100..100, step 1, neutral 0, signed readout.
- Whites to the right lowers all three white points (more highlight clipping, purer whites); to the left raises them. Blacks to the right lowers all three black points (shadows sit above true black, softer); to the left raises them (deeper blacks, more clipping). A test must prove both directions against the engine's meaning of the trims (`crates/fng-engine/src/analyze.rs`: `bl += black_trim[c]`, `wh += white_trim[c]`); if the engine's sign is the other way, flip the mapping, not the labels.
- Moving a slider adds the same amount to all three channels, so differences between channels are kept. The amount is limited so no channel passes ±0.2: the slider stops when the first channel reaches its limit.
- Double-click sets the mean to zero and keeps the channel differences.
- Live preview while dragging, save and one history entry on release ("Roll · Whites", "Frame · Blacks"), same path as the other sliders.
- The effective note under each slider follows the existing pattern (roll value and frame value).

## Test cases
- Whole roll tab: root has `data-scope="roll"`, banner reads "Changes apply to all 11 frames", moving Exposure calls `setRollAdjust`; This frame tab: `setFrameAdjust`, no banner.
- Opening Color again after leaving in roll mode shows This frame selected.
- Loose collection: no tablist.
- Whites +10 from zero trims: all three `white_trim` become -0.02. Blacks +10: all three `black_trim` become -0.02.
- Trims [0.19, 0, 0], Blacks dragged far left: stops at [0.2, 0.01, 0.01]; shown value follows the mean.
- Trims [0.05, 0, -0.05] (mean 0): Whites reads 0; double-click leaves them unchanged. Trims [0.06, 0.03, 0]: double-click gives [0.03, 0, -0.03].
- Engine direction (Rust unit test in analyze.rs or convert.rs): lower white trim on a gray ramp raises the share of pixels at maximum; lower black trim raises the darkest output value.
