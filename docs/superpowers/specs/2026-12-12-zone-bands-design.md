# Zone bands in workout graphs — design

**Status:** approved by the owner (December 2026).

## Intent and why

A long real-world ride (e.g. 80 min) is one ZWO segment; its graph bar today takes the colour of its *average* zone, so a bar that "is 100–200 W" shows one flat colour. WhatsOnZwift shows the same workout as a multicolour bar. The rider wants to see where the power changes zone inside a segment, at a glance, everywhere a workout is drawn.

## Goals

- Every graph bar whose power crosses a zone line is drawn in bands: one fill per zone it covers, the boundary exactly where the power crosses the limit.
- Works for `Warmup`/`Cooldown`/`Ramp` (spoke), `SteadyState`/`IntervalsT` with several steps, and any long segment, in all three drawing styles: the ride chart (`Diagram`), the compact graph (`CompactGraph`) and the mini profiles (`miniProfile` → library rows, preview, home "up next", tests, ride summary). No setting; always on.
- A segment that stays inside one zone looks exactly as today.

## Non-goals

- Free rides (`p0 === null`) stay one light-grey bar: the plan has no target there, so no zones to band.
- No change to zoom/detail levels, tooltips or labels. The zone colour scale stays as is.
- No change to the compact graph's geometry (`segmentPoints()`), only its fill.
- No new Tauri commands, parser changes or state.

## Constraints

- No new dependencies, no bundler; plain ES modules.
- `render.js` is a leaf module; the band logic must be DOM-free so it can be node-tested (the project's way: `scripts/*.test.mjs` with `node --test`).
- Zone colours and their meaning: DESIGN.md "Zone colours" (`#7f7f7f #338cff #59bf59 #ffcc3f #ff6639`, free `#b4bac2`); only zone colours, no new raw colours.
- The drawing sites run `render()` every 250 ms in a ride: `Diagram`/`CompactGraph` draw once per workout (bands are static); `update()` must not touch the bands.
- Markup rule: SVG is built with `createElementNS` in `render.js` (no `innerHTML` outside `mount()`).

## Approach

Considered:

1. **Finer segments in the parser** (split long segments into small steps so each gets one colour). Rejected: changes the parser's authoritative output, the segment list, labels, next-segment and skip logic, TSS tests and library JSON; heavy for a visual.
2. **CSS gradient fills on the SVG paths** (`linearGradient` with hard stops along the time axis). Works, but the axis differs per graph (x in the chart, y in the vertical compact graph, a skew in the ramp polygons), and gradients can't be clipped to an arbitrary polygon without the same clip work. Also harder to test.
3. **Bands clipped to the segment shape (chosen).** A pure `zoneBands(seg, bounds)` returns `[from, to, color]` spans as fractions of the segment; each drawing site draws the segment outline once as a `<clipPath>` and fills it with one shape per band.

## The banding rule (`zoneBands` in `ui/js/render.js`)

Signature: `zoneBands(seg, bounds) → { id: 1–5, from: 0–1, to: 0–1, color: '#rrggbb' }[]`

- Free ride (`p0 == null`) → `[{ id: 0, from: 0, to: 1, color: FREE_COLOR }]`.
- Steady/ramp: power moves linearly from `p0` to `p1`. Walk zone limits 1…n (upper limits `bounds` in % FTP); for each, if the power crosses it strictly inside the segment, the crossing time is `frac(limit) = (limit/100 − p0) / (p1 − p0)`. Fractions outside (0, 1) (within 1e-9 of an end) don't split.
- Span colour: the zone of the midpoint power (`zoneOf(mid)`). A ramp 0.45 → 0.80 gives grey up to 0.55/…, then blue. Backwards ramps band in time order (left to right) with the zones they pass through.
- `id` is the zone id (or `0` for free); `color` is `zoneColor(mid, bounds)`.
- Spans narrower than `MIN_BAND` = 0.005 (0.5 % of the segment) are merged symmetrically into their neighbour: the narrower neighbour grows, ties go to the right. This prevents hairline bands from rounding noise. The returned spans are contiguous (`from` of n = `to` of n−1, 0 → 1).

Narrowness on screen (mini profiles draw up to 420 px wide, library rows 200 px, a 60-min workout → a 0.5 % band is 1 px) is handled by the *renderer*, not the model: `miniProfile` rounds band edges to whole SVG user units (integer px at width 200/320/420), so adjacent bands never leave sub-pixel gaps and a band thinner than its rounded share simply doesn't appear.

## Drawing sites

- **`miniProfile`**: per segment, one `<polygon>` per band with the band's x range on the linear ramp between `(x0, y(a))` and `(x1, y(b))`. Keep the `.mini` class and viewBox.
- **`Diagram`** (`draw()`): one `<clipPath id="dg-clip-<n>">` per drawing instance (diagram ids are unique per instance, `dg` counter) holding the existing path `d`; the visible `<path>` keeps the fill of a single-zone segment, multi-zone segments get one `<rect x0 y0 w h>` per band clipped to the segment path. The `g.seg` keeps `data-i`, click handling and `done`/`current` classes.
- **`CompactGraph`** (`redraw()`): same, per band a `<rect>` covering the band's slice along the time axis (x in the horizontal layout, y in the vertical) and the full breadth, clipped to the segment polygon `segmentPoints()`.

## Verification

- `node --test scripts/zone-bands.test.mjs`: steady in one zone (one band, today's colour), spoke 45→80 % FTP (grey/blue at the 55 % limit), backwards ramp (bands in time order), multi-step steady split by `bounds`, free ride, tiny band merging, contiguity, custom bounds.
- `node --check ui/js/render.js`; `node scripts/check-html.mjs`; `node scripts/check-css.mjs`; existing node tests.
- Website screenshots: `scripts/shots/run.mjs` (all shots; the library, home and ride shots show the bands), check the contact sheet in both themes, update `site/` copy where it describes the graph.
