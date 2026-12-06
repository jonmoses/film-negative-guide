# Zoom in and out, and a full quality preview

## Zoom (Color screen viewer)
- Zoom is continuous: any value from Fit up to 800%. "Fit" stays a distinct state (the picture fills the stage and follows window resizes).
- Ways to zoom:
  - Scroll wheel or two-finger scroll over the picture, and trackpad pinch (a wheel event with `ctrlKey`): zooms about the pointer, so the point under the pointer stays put. Each wheel step multiplies zoom by `2^(-deltaY / 300)`, clamped per event to a factor between 0.8 and 1.25.
  - Toolbar: `−`, a readout showing the current zoom ("Fit" or a percent, read-only), `+`, then `Fit` and `100%` buttons. `−` and `+` step through 25, 33, 50, 67, 100, 150, 200, 300, 400, 600, 800 percent, about the center of the view. Stepping down past the size at which the whole picture fits returns to Fit.
  - Keys: `=`/`+` in, `-` out, `0` Fit, `1` 100%, `Z` toggles Fit and 100% (as today). Double-click on the picture toggles Fit and 100% about the clicked point.
- Zooming out below the size at which the picture fits is not possible: the lower limit is Fit.
- Drag pans whenever the picture is larger than the stage (as today). The view is always kept inside the picture.
- The existing 50% and "Zoom to 200%" entries (toolbar and More menu) are removed; the readout and the steps replace them.
- The status line shows the zoom as a percent ("Fit · 31%" when fitted).
- Before / After split, clipping overlay, grid and pixel readout work at every zoom.

## Full quality
- Two preview qualities:
  - **Fast** (default): every view, at any zoom, is rendered from the proxy the import made (long edge 1600 px). Instant, but soft once zoomed past the proxy's own pixels.
  - **Full quality**: every view is rendered from the full-resolution decode of the scan (`ViewRequest.source: "full"`).
- A toggle button "Full quality" (shortcut `Q`) sits in the toolbar after the zoom controls. Turning it on loads the current frame's full-resolution data (a few seconds the first time; the backend caches one frame). While loading, the fast view stays on screen with a status chip "Loading full quality…"; when the first full render arrives it replaces the fast one and the chip goes away. If the load fails the chip reads "Full quality is not available for this frame" and the fast view stays.
- The toggle stays on while moving between frames (each new frame loads on arrival) and resets to off each time the Color screen is opened.
- Nothing loads full resolution automatically any more: zooming to 100% in Fast mode shows the proxy scaled up. When the picture is shown larger than the proxy's pixels in Fast mode, a quiet chip in the stage's corner reads "Soft preview" with a button "Load full quality" that turns the toggle on.
- The status line shows "Preview: fast" or "Preview: full quality".
- Export is unaffected: it always uses full resolution.

## Frame screen
- The corner editor gets the same zoom gestures, keys and toolbar controls (wheel/pinch about the pointer, `−` readout `+`, Fit, 100%), over the scan preview it already shows. It has no Full quality toggle; the Loupe covers precise corner placement. "Zoom to 200%" leaves its More menu.

## Not changed
- The `Api` interface and the Rust side, unless rendering a rect from the proxy at an output size larger than its pixels fails; then fix that in `view.rs` with a test.

## Test cases
- Wheel up over the picture at Fit: zoom becomes greater than fit and the view rect is centered so the point under the pointer keeps its picture coordinates (within one pixel).
- `+` from Fit goes to the first step above the fit scale; `−` from that step returns to Fit; `−` at Fit does nothing.
- Keys `=`, `-`, `0`, `1`, `Z` and double-click behave as listed.
- Zoom never exceeds 800% and the rect never leaves 0..1.
- Fast mode at 200%: `renderView` is called with `source: "proxy"`; no call has `source: "full"`.
- Turning Full quality on: a `renderView` call with `source: "full"` is made; the chip shows until it resolves; after it, later calls at any zoom (including Fit) use `source: "full"`.
- Full quality on, next frame: the new frame's first calls use `source: "full"`.
- Leaving and reopening Color: Full quality is off.
- Fast mode zoomed past the proxy's pixels shows "Soft preview"; its button turns Full quality on.
- Full render rejected: chip reads "Full quality is not available for this frame", fast view remains.
- Frame screen: wheel zooms the editor about the pointer; corner dragging still lands on the right scan coordinates when zoomed (existing corner tests still pass).
- No typed zoom field anywhere (`queryAllByRole("textbox")` stays empty on Color and Frame).
