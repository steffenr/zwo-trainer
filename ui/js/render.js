// SVG rendering: zone colours, workout diagram, mini profiles and the power gauge.
import { t, pct as percent } from './i18n/index.js';
import { maxPOf, segmentPoints } from './compact.js';

// Zone colours follow the classic Zwift / WhatsOnZwift palette.
// `name` is looked up in the UI language each time it's read (keys zone1…zone5).
export const ZONES = [
  { id: 1, short: 'Z1', color: '#7f7f7f' },
  { id: 2, short: 'Z2', color: '#338cff' },
  { id: 3, short: 'Z3', color: '#59bf59' },
  { id: 4, short: 'Z4', color: '#ffcc3f' },
  { id: 5, short: 'Z5', color: '#ff6639' },
].map((z) => Object.defineProperty(z, 'name', { get: () => t(`zone${z.id}`), enumerable: true }));
export const FREE_COLOR = '#b4bac2';

/** bounds: upper limits (in % FTP) of Z1..Z4, e.g. [55, 75, 90, 105] */
export function zoneOf(frac, bounds) {
  if (frac === null || frac === undefined) return null;
  const pct = frac * 100;
  for (let i = 0; i < bounds.length; i++) if (pct <= bounds[i] + 1e-9) return ZONES[i];
  return ZONES[4];
}
/** Fill colour for a power fraction of FTP (FREE_COLOR for free-ride segments, which have no target). */
export const zoneColor = (frac, bounds) => (frac === null ? FREE_COLOR : zoneOf(frac, bounds).color);
/** Readable text colour for a zone (CSS variable, differs between light and dark theme). */
export const zoneInk = (frac, bounds) => (frac === null || frac === undefined ? 'var(--muted)' : `var(--z${zoneOf(frac, bounds).id}-ink)`);

/** Bands narrower than this share of a segment are merged into a neighbour (0.5 %). */
export const MIN_BAND = 0.005;

/** Give every span narrower than `min` to its narrower neighbour (ties: the right one), until none is left. */
function mergeBands(spans, min) {
  for (let changed = true; changed && spans.length > 1;) {
    changed = false;
    const k = spans.findIndex((s) => s.to - s.from < min);
    if (k < 0) break;
    const left = spans[k - 1], right = spans[k + 1];
    if (left && (!right || left.to - left.from < right.to - right.from)) left.to = spans[k].to;
    else right.from = spans[k].from;
    spans.splice(k, 1);
    changed = true;
  }
  return spans;
}

/**
 * Split a segment's target into the zones it passes through: contiguous [{ id, from, to, color }], fractions of
 * the segment, 0 → 1. Steady segments give one band, a linear ramp one per zone limit it crosses; a free ride
 * (`p0 === null`) is one FREE_COLOR band (id 0). Bands under MIN_BAND (or `minFrac`) go to the narrower neighbour
 * (ties: right).
 */
export function zoneBands(seg, bounds, minFrac = MIN_BAND) {
  const { p0, p1 } = seg;
  if (p0 === null || p0 === undefined) return [{ id: 0, from: 0, to: 1, color: FREE_COLOR }];
  const b0 = p0, b1 = p1 ?? p0;
  const cuts = [0, 1];
  if (b1 !== b0) {
    for (const limit of bounds) {
      const f = (limit / 100 - b0) / (b1 - b0);
      if (f > 1e-9 && f < 1 - 1e-9) cuts.push(f);
    }
  }
  cuts.sort((a, b) => a - b);
  const spans = mergeBands(cuts.slice(1).map((to, i) => ({ from: cuts[i], to })), minFrac);
  const at = (f) => b0 + (b1 - b0) * f;
  return spans.map(({ from, to }) => {
    const p = at((from + to) / 2);
    return { id: zoneOf(p, bounds).id, from, to, color: zoneColor(p, bounds) };
  });
}

const svgNS = 'http://www.w3.org/2000/svg';
/** Create an SVG element with attributes (and append it to `parent`). */
const el = (tag, attrs = {}, parent) => {
  const n = document.createElementNS(svgNS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  if (parent) parent.appendChild(n);
  return n;
};

export const fmtTime = (s) => {
  s = Math.max(0, Math.round(s));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}` : `${m}:${String(sec).padStart(2, '0')}`;
};
export const fmtDur = (s) => {
  const m = Math.round(s / 60);
  return m >= 60 ? `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m` : `${m} min`;
};

/** Mini profiles keep every top edge at least this many user units above the baseline. */
const MIN_TOP_PX = 0.75;
/** ... and drop bands narrower than this many user units (the mini profile is at least 200 units wide). */
const MIN_BAND_ON_SCREEN = 1;

/**
 * Small static profile from compact [dur, p0, p1] tuples. Returns an SVG string.
 * Each segment is drawn in its zone bands (see zoneBands), edges snapped to whole user units so neighbouring
 * bands meet without seams; a band thinner than a unit merges into the previous one.
 */
export function miniProfile(profile, bounds, { width = 240, height = 40 } = {}) {
  const durs = profile.map((p) => p[0]);
  const total = durs.reduce((a, d) => a + d, 0) || 1;
  const peaks = profile.map(([, p0, p1]) => Math.max(p0 ?? 0.6, p1 ?? 0.6));
  const maxP = Math.max(1.2, ...peaks);
  const yAt = (p) => height - (p / maxP) * height;
  /** Bands narrower than a pixel at this width would only add colour noise to a 28 px row. */
  const minShare = MIN_BAND_ON_SCREEN / width;
  let x = 0, out = '';
  profile.forEach(([d, p0, p1]) => {
    const w = (d / total) * width;
    const y = (f) => yAt((p0 ?? 0.55) + ((p1 ?? 0.55) - (p0 ?? 0.55)) * f);
    const bands = mergeBands(zoneBands({ p0, p1 }, bounds, minShare), minShare).map((band) => ({
      color: band.color, xa: Math.round(x + band.from * w), xb: Math.round(x + band.to * w), ya: y(band.from), yb: y(band.to),
    }));
    bands[bands.length - 1].xb = Math.round(x + w); // the last band reaches the segment's end
    const parts = [];
    for (const band of bands) {
      const prev = parts[parts.length - 1];
      // a band that rounds to no width (or ends where the previous one does) just recolours that edge and ends it
      if (prev && band.xb <= Math.max(band.xa, prev.xb)) { prev.color = band.color; prev.yb = band.yb; continue; }
      parts.push(band);
    }
    // near-zero power stays visible even in a 28 px row; ramps keep their slope
    const top = height - MIN_TOP_PX;
    for (const p of parts) { p.ya = Math.min(p.ya, top); p.yb = Math.min(p.yb, top); }
    out += parts.map((p) => `<polygon points="${p.xa},${height} ${p.xa},${p.ya.toFixed(2)} ${p.xb},${p.yb.toFixed(2)} ${p.xb},${height}" fill="${p.color}"/>`).join('');
    x += w;
  });
  return `<svg class="mini" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" aria-hidden="true">${out}</svg>`;
}

/** Id for the next clipPath: diagrams (ride chart and preview) can share a document. */
let clipSeq = 0;

/**
 * Paint one segment: the segment outline in its single zone colour, or — when its power passes through
 * several zones — the outline filled with one clipped rect per zone band. `bandRect(band)` gives the rect
 * attributes (x, y, width, height) for band { from, to }. Returns the outline element; multi-band fills
 * follow it in `parent`.
 */
function paintSegment(parent, shape, bands, bandRect) {
  const outline = el('path', { d: shape }, parent);
  if (bands.length < 2) { outline.setAttribute('fill', bands[0].color); return outline; }
  const id = `seg-clip-${++clipSeq}`;
  const defs = el('defs', {}, parent);
  el('path', { d: shape }, el('clipPath', { id }, defs));
  outline.setAttribute('fill', 'none');
  for (const band of bands) el('rect', { ...bandRect(band), fill: band.color, 'clip-path': `url(#${id})` }, parent);
  return outline;
}

/**
 * Interactive workout diagram. Draws once; update(t, samples) moves the position line,
 * the completed bar and the live overlay lines (power, cadence, heart rate).
 */
export class Diagram {
  constructor(container, workout, { bounds, ftp, maxHr = 185, overlay = { power: true }, onSelect, axes } = {}) {
    this.c = container;
    this.w = workout;
    this.bounds = bounds;
    this.ftp = ftp;
    this.maxHr = maxHr;
    this.overlay = overlay;
    this.onSelect = onSelect;
    this.W = 1000;
    this.H = 220;
    this.top = 22;
    this.draw(axes);
  }

  get scale() { return this.adjust || 1; }

  /** Build the static SVG: grid, FTP line, one path per segment, axis labels. Called once per workout. */
  draw(axes) {
    const { W, H, top } = this;
    const total = axes?.duration ?? (this.w.duration || 1);
    const maxP = axes?.maxP ?? Math.max(1.2, ...this.w.segments.map((s) => Math.max(s.p0 ?? 0, s.p1 ?? 0))) * 1.08;
    this.maxP = maxP;
    const y = (p) => H - (p / maxP) * (H - top);
    const x = (sec) => (sec / total) * W;
    this.x = x; this.y = y;

    this.c.replaceChildren();
    // The bars stretch with the window (preserveAspectRatio none); all text lives in HTML
    // layers on top so it keeps its proportions at any size (full screen included).
    const stage = document.createElement('div');
    stage.className = 'dg-stage';
    this.c.append(stage);
    const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'none', class: 'diagram-svg' }, stage);
    this.svg = svg;
    const freeLayer = document.createElement('div');
    freeLayer.className = 'dg-free';
    stage.append(freeLayer);
    const labels = document.createElement('div');
    labels.className = 'dg-labels';
    this.c.append(labels);
    this.labels = labels;
    const pct = (v) => `${((v / W) * 100).toFixed(3)}%`;

    // The grid uses the displayed unit. Segment geometry stays in fractions of FTP.
    const asPercent = axes?.powerUnit === 'percent';
    const unit = asPercent ? 100 : this.ftp || 250;
    const max = maxP * unit;
    const step = asPercent ? [25, 50, 100].find((n) => max <= n * 6) || 100
      : [20, 25, 40, 50, 80, 100, 150, 200, 250, 500].find((st) => max / st <= 5) || 500;
    const axis = document.createElement('div');
    axis.className = 'dg-yaxis';
    for (let value = 0; value <= max; value += step) {
      const f = value / unit;
      if (value > 0) el('line', { x1: 0, x2: W, y1: y(f), y2: y(f), class: 'grid' }, svg);
      const lab = document.createElement('span');
      lab.textContent = asPercent ? percent(value) : axes?.powerUnit === 'watts' ? t('bWattsShort', { n: value }) : value;
      lab.style.top = `${(y(f) / H) * 100}%`;
      axis.append(lab);
    }
    stage.append(axis);
    const ftpLine = el('line', { x1: 0, x2: W, y1: y(1), y2: y(1), class: 'grid ftp' }, svg);

    const time = axes?.xAxis === 'time';
    this.segEls = this.w.segments.map((s, i) => {
      const x0 = x(s.start), x1 = x(s.start + s.duration);
      const g = el('g', { class: 'seg', 'data-i': i }, svg);
      paintSegment(g, this.segmentPath(s), zoneBands(s, this.bounds), (band) => {
        const bx = x(s.start + band.from * s.duration), bw = x(s.start + band.to * s.duration) - bx;
        return { x: bx, y: 0, width: bw, height: H };
      });
      if (s.p0 === null) {
        const f = document.createElement('span');
        f.style.left = pct(x0); f.style.width = pct(x1 - x0);
        f.textContent = t('gFree');
        freeLayer.append(f);
      }
      g.addEventListener('click', (e) => { e.stopPropagation(); this.onSelect?.(i, s); });
      // labels below — hidden by fitLabels() when the segment is too narrow on screen
      if (!time) {
        const lab = document.createElement('span');
        lab.style.left = pct(x0); lab.style.width = pct(x1 - x0);
        lab.textContent = s.reps ? `${s.label}${toSup(s.rep)}` : s.label;
        labels.append(lab);
      }
      el('line', { x1: x0, x2: x0, y1: top - 4, y2: H, class: 'seg-sep' }, svg);
      return g;
    });

    if (axes?.powerUnit) svg.append(ftpLine);
    this.traces = {
      hr: el('polyline', { class: 'trace trace-hr', points: '' }, svg),
      cadence: el('polyline', { class: 'trace trace-cad', points: '' }, svg),
      power: el('polyline', { class: 'trace trace-pow', points: '' }, svg),
    };
    this.setOverlay(this.overlay);
    this.doneIdx = null;
    this.done = el('rect', { x: 0, y: H - 4, width: 0, height: 4, class: 'done-bar' }, svg);
    this.pos = el('line', { x1: 0, x2: 0, y1: 0, y2: H, class: 'pos-line' }, svg);
    this.ro?.disconnect();
    this.ro = new ResizeObserver(() => {
      if (time) this.timeLabels(total);
      else this.fitLabels(labels);
      if (axes?.xAxis) this.fitLabels(freeLayer);
    });
    this.ro.observe(this.c);
  }

  segmentPath(s) {
    const { x, y, H } = this;
    const x0 = x(s.start), x1 = x(s.start + s.duration);
    return `M${x0},${H} L${x0},${y(s.p0 ?? 0.5)} L${x1},${y(s.p1 ?? 0.5)} L${x1},${H} Z`;
  }

  timeLabels(total) {
    const width = this.labels.clientWidth;
    const intervals = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 14400, 21600, 43200];
    const step = intervals.find((n) => n * width >= 120 * total) || 43200;
    this.labels.replaceChildren();
    for (let sec = 0; sec <= total; sec += step) {
      if (sec !== total && (total - sec) * width < 64 * total) break;
      const lab = document.createElement('span');
      lab.textContent = step < 60 ? t('bSecondsShort', { n: sec }) : t('bMinutesShort', { n: sec / 60 });
      if (sec === total) lab.style.right = '0';
      else lab.style.left = `${100 * sec / total}%`;
      this.labels.append(lab);
    }
  }

  /** Show a segment label only if it fits its segment's on-screen width. */
  fitLabels(layer) {
    for (const lab of layer.children) {
      lab.classList.remove('hide');
      if (lab.clientWidth < 22 || lab.scrollWidth > lab.clientWidth + 1) lab.classList.add('hide');
    }
  }

  /** Emphasise segment i (the current one, or the one under the pointer in the preview). */
  highlight(i) {
    this.segEls.forEach((g, j) => g.classList.toggle('current', j === i));
  }

  /** Dim the segments that are over at `at` seconds (the current one stays bright). Touches the DOM only when the current segment changes. */
  dim(at) {
    const segs = this.w.segments;
    let idx = segs.findIndex((s) => at < s.start + s.duration);
    if (idx < 0) idx = segs.length;
    if (idx === this.doneIdx) return;
    this.doneIdx = idx;
    this.segEls.forEach((g, i) => g.classList.toggle('done', i < idx));
  }

  /** Choose which live traces to draw ({ power, cadence, hr }). */
  setOverlay(o) {
    this.overlay = { ...o };
    for (const [k, line] of Object.entries(this.traces)) line.style.display = o[k] ? '' : 'none';
  }

  /** Move the position line and the done bar to `at` seconds and redraw the live traces from the 1 Hz samples. */
  update(at, samples) {
    const X = this.x(at);
    this.pos.setAttribute('x1', X); this.pos.setAttribute('x2', X);
    this.done.setAttribute('width', X);
    this.dim(at);
    if (!samples || !samples.length) return;
    const step = Math.max(1, Math.floor(samples.length / 700));
    const h = this.H - this.top;
    const clampY = (y) => Math.max(0, Math.min(this.H, y)).toFixed(1);
    const series = {
      // power: 3 s rolling average, same scale as the workout bars
      power: (i) => {
        let sum = 0, n = 0;
        for (let j = Math.max(0, i - 2); j <= i; j++) if (samples[j].p != null) { sum += samples[j].p; n++; }
        return n && this.ftp ? this.y(Math.min(sum / n / this.ftp, this.maxP)) : null;
      },
      // cadence: 0–150 rpm over the full height
      cadence: (i) => (samples[i].c != null ? this.H - (Math.min(samples[i].c, 150) / 150) * h : null),
      // heart rate: 0–max HR over the full height
      hr: (i) => (samples[i].hr ? this.H - (Math.min(samples[i].hr, this.maxHr) / this.maxHr) * h : null),
    };
    for (const [k, fn] of Object.entries(series)) {
      if (!this.overlay[k]) continue;
      let pts = '';
      for (let i = 0; i < samples.length; i += step) {
        const y = fn(i);
        if (y != null) pts += `${this.x(samples[i].t).toFixed(1)},${clampY(y)} `;
      }
      this.traces[k].setAttribute('points', pts);
    }
  }
}

const put = (n, k, v) => { if (n.__v?.[k] !== v) { n.setAttribute(k, v); (n.__v ??= {})[k] = v; } };

/**
 * Workout graph of the compact view (see docs/superpowers/specs/2026-11-20-compact-graph-layout-design.md).
 * Vertical: time runs down. Horizontal: time runs across. The bars fill the whole slot; there are no labels in
 * the drawing (Current and Next are cards beside it, see ride.js). Draws into `slot` at its measured pixel size
 * (so lines stay crisp) when the workout, the orientation or the slot size changes; update() only moves the
 * position line. The geometry is the pure segmentPoints() in compact.js.
 */
export class CompactGraph {
  constructor(slot, workout, { bounds }) {
    this.slot = slot;
    this.w = workout;
    this.bounds = bounds;
    this.orientation = 'v';
    this.at = 0;
    this.svg = null;
    // the drawing is out of the flow (position: absolute), so redrawing never changes the slot's size
    this.ro = new ResizeObserver(() => this.redraw());
    this.ro.observe(slot);
  }

  setWorkout(w) { this.w = w; this.redraw(); }
  setOrientation(o) { if (o !== this.orientation) { this.orientation = o; this.redraw(); } }
  destroy() { this.ro.disconnect(); }

  /** Rebuild the SVG for the current size, workout and orientation (nothing is drawn while the slot is hidden or tiny). */
  redraw() {
    const width = Math.floor(this.slot.clientWidth), height = Math.floor(this.slot.clientHeight);
    this.slot.replaceChildren();
    this.svg = null;
    if (width < 20 || height < 20) return;
    const v = this.orientation === 'v';
    const svg = el('svg', { width, height, viewBox: `0 0 ${width} ${height}`, class: 'cg-svg', 'aria-hidden': 'true' }, this.slot);
    const total = this.w.duration || 1, maxP = maxPOf(this.w.segments);
    const geo = { orientation: this.orientation, total, maxP, length: v ? height : width, breadth: v ? width : height };
    this.segEls = this.w.segments.map((s) => {
      const g = el('g', { class: 'cg-seg' }, svg);
      paintSegment(g, segmentPoints(s, geo), zoneBands(s, this.bounds), (band) => {
        // the band's slice along the time axis: y in the vertical layout, x in the horizontal one
        const t0 = ((s.start + band.from * s.duration) / total) * (v ? height : width);
        const t1 = ((s.start + band.to * s.duration) / total) * (v ? height : width);
        return v ? { x: 0, y: t0, width, height: t1 - t0 } : { x: t0, y: 0, width: t1 - t0, height };
      });
      return g;
    });
    const ftp = 1 / maxP;
    if (v) el('line', { class: 'cg-ftp', x1: ftp * width, x2: ftp * width, y1: 0, y2: height }, svg);
    else el('line', { class: 'cg-ftp', x1: 0, x2: width, y1: height - ftp * height, y2: height - ftp * height }, svg);
    this.nextLine = el('line', { class: 'cg-next', ...(v ? { x1: 0, x2: width } : { y1: 0, y2: height }) }, svg);
    this.pos = el('line', { class: 'cg-pos', ...(v ? { x1: 0, x2: width } : { y1: 0, y2: height }) }, svg);
    this.svg = svg;
    this.g = { v, width, height, total };
    this.idx = -1;
    this.update(this.at);
  }

  /** Position line, finished segments and the line where the next segment starts. `at`: seconds into the workout. */
  update(at) {
    this.at = at;
    if (!this.svg) return;
    const { v, width, height, total } = this.g, segs = this.w.segments;
    let idx = segs.findIndex((s) => at < s.start + s.duration);
    if (idx < 0) idx = segs.length - 1;
    if (idx !== this.idx) {
      this.idx = idx;
      this.segEls.forEach((p, i) => { p.classList.toggle('done', i < idx); p.classList.toggle('cur', i === idx); });
    }
    const length = v ? height : width;
    const pos = Math.max(0, Math.min(1, at / total)) * length;
    const ns = segs[idx + 1] ? (segs[idx + 1].start / total) * length : null;
    put(this.pos, v ? 'y1' : 'x1', pos.toFixed(1)); put(this.pos, v ? 'y2' : 'x2', pos.toFixed(1));
    put(this.nextLine, 'visibility', ns === null ? 'hidden' : 'visible');
    if (ns !== null) { put(this.nextLine, v ? 'y1' : 'x1', ns.toFixed(1)); put(this.nextLine, v ? 'y2' : 'x2', ns.toFixed(1)); }
  }
}

const SUP = '⁰¹²³⁴⁵⁶⁷⁸⁹';
/** Digits as Unicode superscript, for compact labels. */
const toSup = (n) => String(n).split('').map((d) => SUP[+d]).join('');

/** True unless the system asks for reduced motion. */
export const motionOK = () => !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/** Ring gauge: outer = target, inner = actual, blue tick = FTP. The arcs glide to new values
 *  (a light spring, ~0.45 s) unless reduced motion is on; then they jump. */
export class Gauge {
  /** `compact`: one arc for the actual power and a short tick for the target (no target arc, inner track or FTP tick). */
  constructor(container, { compact = false } = {}) {
    this.c = container;
    const S = 200, cx = 100, cy = 100;
    this.cx = cx; this.cy = cy;
    this.start = 135; this.sweep = 270;
    const svg = el('svg', { viewBox: `0 0 ${S} ${S}`, class: 'gauge-svg' }, container);
    this.svg = svg;
    if (compact) {
      el('path', { d: this.arc(80, 0, 1), class: 'g-track' }, svg);
      this.actual = el('path', { d: '', class: 'g-actual' }, svg);
      this.tick = el('line', { class: 'g-tick' }, svg);
      return;
    }
    el('path', { d: this.arc(86, 0, 1), class: 'g-track' }, svg);
    this.innerTrack = el('path', { d: this.arc(68, 0, 1), class: 'g-track inner' }, svg);
    this.target = el('path', { d: '', class: 'g-target' }, svg);
    this.actual = el('path', { d: '', class: 'g-actual' }, svg);
    this.ftpTick = el('line', { class: 'g-ftp' }, svg);
  }

  /** Point on the gauge arc at radius r and fraction f (0 = start, 1 = end of the sweep). */
  pt(r, f) {
    const a = ((this.start + this.sweep * f) * Math.PI) / 180;
    return [this.cx + r * Math.cos(a), this.cy + r * Math.sin(a)];
  }

  /** SVG path of the arc between two fractions. */
  arc(r, f0, f1) {
    f1 = Math.max(f0 + 0.0001, Math.min(1, f1));
    const [x0, y0] = this.pt(r, f0), [x1, y1] = this.pt(r, f1);
    const large = this.sweep * (f1 - f0) > 180 ? 1 : 0;
    return `M${x0.toFixed(2)},${y0.toFixed(2)} A${r},${r} 0 ${large} 1 ${x1.toFixed(2)},${y1.toFixed(2)}`;
  }

  /** New target and actual power; the arcs animate towards them in step(). */
  update({ target, actual, ftp, bounds }) {
    this.cfg = { ftp, bounds };
    this.goal = { target: target || 0, actual: actual || 0 };
    if (!motionOK() || !this.cur) {
      this.cur = { ...this.goal }; this.vel = { target: 0, actual: 0 };
      if (this.raf) { cancelAnimationFrame(this.raf); this.raf = null; }
      return this.paint();
    }
    if (!this.raf) { this.last = performance.now(); this.raf = requestAnimationFrame((ts) => this.step(ts)); }
  }

  /** One animation frame: ease the shown values towards the latest update(). */
  step(now) {
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    let moving = false;
    for (const k of ['target', 'actual']) {
      const g = this.goal[k], x = this.cur[k], v = this.vel[k];
      this.vel[k] = v + (90 * (g - x) - 16 * v) * dt; // spring k 90, damping 16
      this.cur[k] = x + this.vel[k] * dt;
      if (Math.abs(g - this.cur[k]) < 0.3 && Math.abs(this.vel[k]) < 0.3) { this.cur[k] = g; this.vel[k] = 0; } else moving = true;
    }
    this.paint();
    this.raf = moving ? requestAnimationFrame((ts) => this.step(ts)) : null;
  }

  /** Draw the arcs and the FTP tick for the currently shown values. */
  paint() {
    const { ftp, bounds } = this.cfg, { target, actual } = this.cur, goal = this.goal;
    const max = Math.max(ftp * 1.5, goal.target * 1.1, goal.actual * 1.05) || 1;
    if (this.tick) {
      if (actual >= 0.5) {
        this.actual.setAttribute('d', this.arc(80, 0, actual / max));
        this.actual.style.stroke = zoneColor((goal.actual || actual) / ftp, bounds);
      } else this.actual.setAttribute('d', '');
      const [x0, y0] = this.pt(70, target / max), [x1, y1] = this.pt(92, target / max);
      Object.entries({ x1: x0, y1: y0, x2: x1, y2: y1 }).forEach(([k, v]) => this.tick.setAttribute(k, target >= 0.5 ? v : 0));
      return;
    }
    if (target >= 0.5) {
      this.target.setAttribute('d', this.arc(86, 0, target / max));
      this.target.style.stroke = zoneColor((goal.target || target) / ftp, bounds);
    } else this.target.setAttribute('d', '');
    if (actual >= 0.5) {
      this.actual.setAttribute('d', this.arc(68, 0, actual / max));
      this.actual.style.stroke = zoneColor((goal.actual || actual) / ftp, bounds);
    } else this.actual.setAttribute('d', '');
    const [x0, y0] = this.pt(76, ftp / max), [x1, y1] = this.pt(96, ftp / max);
    Object.entries({ x1: x0, y1: y0, x2: x1, y2: y1 }).forEach(([k, v]) => this.ftpTick.setAttribute(k, v));
  }
}

/** Circular segment progress. */
export class ProgressRing {
  constructor(container) {
    this.g = new Gauge(container);
    this.g.svg.classList.add('progress-svg');
    // a progress ring has a single line: segment progress (the watt gauge's inner
    // "actual power" track, FTP tick and actual arc don't belong here)
    this.g.ftpTick.remove();
    this.g.actual.remove();
    this.g.innerTrack.remove();
  }
  /** Progress of the current segment (0–1) in the zone colour. */
  update(frac, color) {
    this.g.target.setAttribute('d', frac > 0 ? this.g.arc(86, 0, frac) : '');
    this.g.target.style.stroke = color;
  }
}
