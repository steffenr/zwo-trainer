// Lay out the offline card in phone pixels and export at six times that resolution.
import { fmtDur, zoneColor } from '../render.js';

const SCALE = 6, SIDE = 360;
const INSET = 20, WIDTH = 320, BASE = 244, HEIGHT = 134;
// The title shrinks on one line from LARGEST to ONE_LINE. Longer ones take two lines, from TWO_LINES to SMALLEST.
const LARGEST = 34, ONE_LINE = 17, TWO_LINES = 20, SMALLEST = 16;

/** Keep peaks even when multiple seconds land in one output pixel. The trace retains every point. */
function profile(samples) {
  const columns = new Array(WIDTH * SCALE).fill(0);
  const trace = [];
  const gaps = new Map();
  let max = 1, sum = 0, count = 0;
  for (let i = 0; i < samples.length; i++) {
    const { p, tp } = samples[i];
    if (p == null) {
      count = sum = 0;
      trace.push(null);
    } else {
      sum += p;
      if (count === 3) sum -= samples[i - 3].p;
      else count++;
      trace.push(sum / count);
    }
    const fill = tp ?? p;
    const from = Math.floor(i * columns.length / samples.length);
    const to = Math.floor((i + 1) * columns.length / samples.length);
    for (let x = from; x < Math.max(from + 1, to); x++) {
      if (fill == null) {
        if (!gaps.has(x)) gaps.set(x, columns[x]);
      } else columns[x] = Math.max(columns[x], fill);
    }
    max = Math.max(max, fill ?? 0, trace[i] ?? 0);
  }
  // Reserve one pixel per gap. Move a shared peak to the adjacent filled
  // column on its side of the dropout when the chart is compressed.
  for (const [x, before] of gaps) {
    if (!columns[x]) continue;
    const side = before === columns[x] ? -1 : 1;
    const neighbor = [x + side, x - side].find(i => columns[i] != null && !gaps.has(i));
    if (neighbor != null) columns[neighbor] = Math.max(columns[neighbor], columns[x]);
    columns[x] = 0;
  }
  return { max, trace, columns };
}

/** Target zones (measured power where there is no target) with the actual power line, or a note that none was recorded. */
function drawProfile(ctx, { samples, ftp, bounds, note, style }) {
  const { max, trace, columns } = profile(samples);
  const y = (power) => BASE - HEIGHT * power / max;
  for (let i = 0; i < columns.length; i++) {
    const power = columns[i];
    if (!power) continue;
    ctx.fillStyle = zoneColor(power / ftp, bounds);
    ctx.fillRect(INSET + i / SCALE, y(power), 1 / SCALE, BASE - y(power));
  }
  ctx.beginPath();
  ctx.strokeStyle = style.trace;
  ctx.lineWidth = 0.75;
  ctx.lineJoin = 'round';
  const step = WIDTH / trace.length;
  trace.forEach((power, i) => {
    if (power == null) return;
    if (trace[i - 1] == null) ctx.moveTo(INSET + i * step, y(power));
    ctx.lineTo(INSET + (i + 0.5) * step, y(power));
    if (trace[i + 1] == null) ctx.lineTo(INSET + (i + 1) * step, y(power));
  });
  ctx.stroke();
  if (!note) return;
  ctx.font = `500 12px ${style.font}`;
  ctx.fillStyle = style.text;
  ctx.textAlign = 'center';
  ctx.fillText(note, SIDE / 2, BASE + 19);
  ctx.textAlign = 'left';
}

// Wrap at word boundaries when possible, and keep combined characters together on hard breaks.
function titleLines(title, locale, fits) {
  const segments = new Intl.Segmenter(locale, { granularity: 'grapheme' });
  let first = '';
  for (const { segment } of segments.segment(title)) {
    if (!fits(first + segment)) break;
    first += segment;
  }
  const split = first.lastIndexOf(' ');
  if (split > 0 && title[first.length] !== ' ') first = first.slice(0, split);
  return [first, title.slice(first.length).trimStart()];
}

/** Largest title that fits: { size, lines }. `measure(text, size)` returns its width in phone pixels. */
export function fitTitle(title, locale, measure) {
  for (let size = LARGEST; size >= ONE_LINE; size -= 0.5) {
    if (measure(title, size) <= WIDTH) return { size, lines: [title] };
  }
  for (let size = TWO_LINES; ; size -= 0.5) {
    const fits = (s) => measure(s, size) <= WIDTH;
    const [first, rest] = titleLines(title, locale, fits);
    if (fits(rest)) return { size, lines: [first, rest] };
    if (size <= SMALLEST) {
      const [short] = titleLines(rest, locale, (s) => fits(s + '…'));
      return { size, lines: [first, short + '…'] };
    }
  }
}

/**
 * The two text rows: always the workout name, then its time and the plan it belongs to, or what kind of ride it
 * is. The time is the planned one; a test ends when the rider does, so it shows the time ridden.
 */
export function imageHeading({ title, plan, test, segments, duration, ridden, labels }) {
  const free = segments.every((s) => s.p0 == null && s.type !== 'maxeffort' && s.erg !== false);
  const kind = test ? labels.test : free ? labels.free : labels.structured;
  const time = fmtDur(Math.max(60, test && !plan ? ridden : duration));
  return { title, subtitle: `${time} · ${plan ? plan.name : kind}` };
}

function drawHeading(ctx, { title, subtitle, style, locale }) {
  const font = (weight, size) => { ctx.font = `${weight} ${size}px ${style.font}`; };
  const measure = (weight) => (text, size) => {
    font(weight, size);
    return ctx.measureText(text).width;
  };
  const { size, lines } = fitTitle(title, locale, measure(800));
  font(800, size);
  ctx.fillStyle = style.text;
  if (lines.length === 1) ctx.fillText(title, INSET, 74 - (LARGEST - size) * 0.3); // stay centred in the row
  else lines.forEach((line, i) => ctx.fillText(line, INSET, 59.5 + i * 20.5));
  // A plan session names its plan here, which can be long too.
  const width = measure(500);
  let small = 14, text = subtitle;
  while (small > 11 && width(text, small) > WIDTH) small -= 0.5;
  if (width(text, small) > WIDTH) text = titleLines(text, locale, (s) => width(s + '…', small) <= WIDTH)[0] + '…';
  font(500, small);
  ctx.fillText(text, INSET, 98);
}

/** Up to six values in rows of three (four as two and two), separated by hairlines. */
function drawMetrics(ctx, { metrics, samples, style }) {
  const perRow = metrics.length === 4 ? 2 : 3;
  const rows = [];
  for (let i = 0; i < metrics.length; i += perRow) rows.push(metrics.slice(i, i + perRow));
  const first = !samples.length ? 210 : rows.length > 1 ? 280 : 304;
  ctx.textAlign = 'center';
  rows.forEach((row, r) => {
    const y = first + r * 51, cell = WIDTH / row.length;
    row.forEach(([label, value], i) => {
      const x = INSET + (i + 0.5) * cell;
      ctx.fillStyle = style.text;
      ctx.font = `750 22px ${style.num}`;
      ctx.fillText(value, x, y, cell - 14);
      ctx.font = `500 12px ${style.font}`;
      ctx.fillText(label, x, y + 16, cell - 14);
      ctx.fillStyle = style.muted;
      if (i) ctx.fillRect(INSET + i * cell - 0.25, y - 18, 0.5, 35);
    });
    if (r) ctx.fillRect(INSET, y - 26.5, WIDTH, 0.5);
  });
  ctx.textAlign = 'left';
}

function drawCard(ctx, image, icon) {
  const { style, date } = image;
  ctx.fillStyle = style.bg;
  ctx.fillRect(0, 0, SIDE, SIDE);
  ctx.drawImage(icon, INSET, 15, 26, 26);
  ctx.font = `400 16px ${style.font}`;
  ctx.fillStyle = style.text;
  ctx.fillText('zwo', 52, 34);
  const offset = ctx.measureText('zwo').width;
  ctx.font = `700 16px ${style.font}`;
  ctx.fillStyle = style.accent;
  ctx.fillText('Trainer', 52 + offset, 34);
  ctx.font = `600 13px ${style.font}`;
  ctx.fillStyle = style.text;
  ctx.textAlign = 'right';
  ctx.fillText(date, INSET + WIDTH, 33, 155);
  ctx.textAlign = 'left';
  drawHeading(ctx, image);
  if (image.samples.length) drawProfile(ctx, image);
  drawMetrics(ctx, image);
}

export async function renderSummaryImage(image) {
  const icon = new Image();
  icon.src = 'icon.svg';
  await icon.decode();
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SIDE * SCALE;
  const ctx = canvas.getContext('2d', { alpha: false });
  try {
    ctx.scale(SCALE, SCALE);
    drawCard(ctx, image, icon);
    return await new Promise((resolve, reject) => canvas.toBlob(
      (png) => png ? resolve(png) : reject(new Error('PNG encoding failed')), 'image/png'));
  } finally {
    canvas.width = canvas.height = 0;
  }
}
