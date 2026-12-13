# Zone Bands in Workout Graphs — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Draw every workout graph bar in one fill per zone the segment's power passes through (ride chart, compact graph, mini profiles), instead of one colour from the segment's average zone.

**Architecture:** A DOM-free `zoneBands(seg, bounds)` in `ui/js/render.js` turns a segment into contiguous `[from, to]` spans by the zone limits; the three drawing sites fill the segment shape with one band shape each, clipped to the segment outline.

**Tech Stack:** Plain ES modules, inline SVG built with `createElementNS`, `node --test` for unit tests.

**Spec:** `docs/superpowers/specs/2026-12-12-zone-bands-design.md`

## Global Constraints

- Only zone colours (`ZONES[i].color`, `FREE_COLOR`); no new raw colours, no new imports in `render.js` beyond what it has.
- `render.js` stays DOM-free where the logic lives: `zoneBands` must be importable in Node (no `document` at module top level).
- `Diagram`/`CompactGraph` draw once per workout; `update()` must not touch bands (called every 250 ms in a ride).
- Keep `.mini`, `.seg`, `data-i`, `done`/`current` classes and click handling unchanged.
- No parser (`zwo.rs`), state or Tauri changes.

## Review Focus

- A segment that stays in one zone must be **exactly** today's single-colour shape (no seams, no outline changes) — a steady Z2 interval check.
- A spoke warm-up 45 → 80 % FTP must split at 55 % (grey → blue), also in the vertical compact graph where the split runs along y.
- Starting power exactly on a zone limit (e.g. 0.55 → 0.80) must not emit a zero-width band at the start.
- Very short/thin bands (sub-pixel in a 200 px row) must not make rows look noisy or leave gaps.
- Free-ride segments stay one `#b4bac2` bar everywhere.

---

### Task 1: `zoneBands` + tests

**Files:**
- Modify: `ui/js/render.js` (after `zoneInk`, line ~26)
- Create: `scripts/zone-bands.test.mjs`

**Interfaces:**
- Consumes: `zoneOf(frac, bounds)`, `ZONES`, `FREE_COLOR`.
- Produces: `export function zoneBands(seg, bounds)` → `{ id, from, to, color }[]` (ids 1–5, `id: 0` for free; `from`/`to` fractions 0–1, contiguous 0 → 1; `color` a hex string); `export const MIN_BAND = 0.005`.

- [ ] **Step 1: Write the failing test** (`scripts/zone-bands.test.mjs`)
  - `steady in one zone`: `{ duration: 600, p0: 0.65, p1: 0.65 }` with default bounds `[55, 75, 90, 105]` → one band `{ id: 2, from: 0, to: 1, color: '#338cff' }`.
  - `spoke splits at the limit`: `{ p0: 0.45, p1: 0.80 }` → two bands: Z1 from 0 to 0.55/0.80 (= 0.6875, ±1e-6), Z2 colour from 0.6875 to 1.
  - `starting on a limit has no zero band`: `{ p0: 0.55, p1: 0.80 }` → one Z2 band.
  - `backwards ramp bands in time order`: `{ p0: 0.95, p1: 0.60 }` → first band Z5 colour, second Z3, second starts at `(0.90 − 0.95)/(0.60 − 0.95)` = 0.142857.
  - `custom bounds`: `{ p0: 0.60, p1: 0.60 }` with bounds `[70, 80, 90, 100]` → one band `id: 3`.
  - `free ride`: `{ p0: null, p1: null }` → `[{ id: 0, from: 0, to: 1, color: FREE_COLOR }]`.
  - `tiny bands merge`: `{ p0: 0.549, p1: 0.551 }` → one band, and `{ p0: 0.54, p1: 0.56 }` → also one band (Z2, the wider side wins).
  - `bands are contiguous`: for a handful of segments, every `to[n] === from[n + 1]`, `from[0] === 0`, last `to === 1`.

- [ ] **Step 2: Run test to verify it fails** — `node --test scripts/zone-bands.test.mjs` → `zoneBands is not a function` / import error.

- [ ] **Step 3: Implement** in `ui/js/render.js`: `MIN_BAND`, `zoneBands` — crossing fractions at each limit `f = (limit/100 − p0)/(p1 − p0)`, keep those strictly inside (0, 1) beyond 1e-9, sort, build spans, drop/merge spans < `MIN_BAND` into the narrower neighbour (ties → right), compute `id`/`color` from the midpoint power via `zoneOf`.

- [ ] **Step 4: Run tests** — `node --test scripts/zone-bands.test.mjs` → all pass; `node --check ui/js/render.js`.

- [ ] **Step 5: Commit** — `git add ui/js/render.js scripts/zone-bands.test.mjs && git commit -m "Add zoneBands: split a segment's power into zone spans"`

### Task 2: Banded mini profiles

**Files:**
- Modify: `ui/js/render.js` `miniProfile()` (~48–61)

**Interfaces:**
- Consumes: `zoneBands(seg, bounds)`.
- Produces: same `miniProfile(profile, bounds, { width, height })` string API; each segment now emits one `<polygon>` per band (one for single-zone/free segments), edges rounded to whole user units.

- [ ] **Step 1: Implement** — per tuple `[d, p0, p1]` convert to a pseudo-segment `{ p0, p1, duration: d }`; for each band map `from`/`to` onto x linearly (`x0 + from·w` → `x0 + to·w`) and the y of the linear ramp at those points, rounded to integers; emit `<polygon points="x0,bottom xa,ya xb,yb x1,bottom" fill="color">`.

- [ ] **Step 2: Verify** — `node --check ui/js/render.js`; run `scripts/shots/run.mjs library home preview` (or `--list`) and look at library rows (warm-ups must show the grey → blue → green split without seams).

- [ ] **Step 3: Commit** — `git commit -m "Colour mini profiles by zone bands"`

### Task 3: Banded ride chart and compact graph

**Files:**
- Modify: `ui/js/render.js` `Diagram.draw()` (~127–147), `CompactGraph.redraw()` (~262–265)

**Interfaces:**
- Consumes: `zoneBands(seg, bounds)`.
- Produces: no API change.

- [ ] **Step 1: Diagram** — module counter `let dgId = 0`; in `draw()` create `<defs><clipPath id="dg-clip-<n>">` with the segment `d`; the visible path keeps `fill` for one-band segments, multi-band segments are filled `#000` (or the first colour) and followed by one `<rect>` per band (`x = x(start + from·duration)`, `width = x(start + to·duration) − x`, `y: 0`, `height: H`) with `clip-path` and the band colour, inside the same `g.seg`.

- [ ] **Step 2: CompactGraph** — same clip approach on the `segmentPoints()` polygon; band rects span `y: 0…height` (horizontal) or `x: 0…width` (vertical) over the band's time slice.

- [ ] **Step 3: Verify** — `node --check ui/js/render.js`; run every `node --test scripts/*.test.mjs`; browser check via `scripts/shots/run.mjs` for the ride and compact shots in both themes; `npx -y -p playwright node scripts/shots/compact-fit.mjs` (overflow check, one theme is enough).

- [ ] **Step 4: Commit** — `git commit -m "Fill ride chart and compact graph with zone bands"`

### Task 4: Docs, screenshots and website

**Files:**
- Modify: `DESIGN.md` (charts description), `AGENTS.md` (render.js line, commands), `README.md` if the graph is described, `site/*.html` copy where the graph is described.
- Regenerate: `site/img/*` via `scripts/shots/run.mjs`.

- [ ] **Step 1:** document `zoneBands` in AGENTS.md (render.js row) and DESIGN.md (chart), add `node --test scripts/zone-bands.test.mjs` to the command list.
- [ ] **Step 2:** `npx -y -p playwright node scripts/shots/run.mjs` (all); inspect the contact sheet and the updated images (both themes, library / home / ride).
- [ ] **Step 3:** adjust site copy if it claims one colour per bar; open the pages in both themes.
- [ ] **Step 4: Commit** — `git commit -m "Document zone bands and retake screenshots"`
