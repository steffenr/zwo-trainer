// Lay out the offline card in phone pixels and export at six times that resolution.
import { zoneColor } from '../render.js';

const SCALE = 6;
const INSET = 20, WIDTH = 320, BASE = 335, HEIGHT = 205;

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

function drawProfile(ctx, { samples, ftp, bounds, style }) {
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
  ctx.lineWidth = 1.5;
  ctx.lineJoin = 'round';
  const step = WIDTH / trace.length;
  trace.forEach((power, i) => {
    if (power == null) return;
    if (trace[i - 1] == null) ctx.moveTo(INSET + i * step, y(power));
    ctx.lineTo(INSET + (i + 0.5) * step, y(power));
    if (trace[i + 1] == null) ctx.lineTo(INSET + (i + 1) * step, y(power));
  });
  ctx.stroke();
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

function drawTitle(ctx, { title, style, locale }) {
  ctx.fillStyle = style.text;
  ctx.font = `800 34px ${style.font}`;
  const fits = (s) => ctx.measureText(s).width <= WIDTH;
  if (fits(title)) {
    ctx.fillText(title, INSET, 99, 272);
    return;
  }
  for (const size of [27, 24, 21, 18]) {
    ctx.font = `800 ${size}px ${style.font}`;
    if (fits(title)) {
      ctx.fillText(title, INSET, 99);
      return;
    }
    const [first, rest] = titleLines(title, locale, fits);
    let second = rest;
    if (!fits(rest)) {
      if (size > 18) continue;
      const [short] = titleLines(rest, locale, (s) => fits(s + '…'));
      second = short + '…';
    }
    ctx.fillText(first, INSET, 82, WIDTH);
    ctx.fillText(second, INSET, 113, WIDTH);
    break;
  }
}

function drawCard(ctx, image, icon) {
  const { style, date, metrics } = image;
  ctx.fillStyle = style.bg;
  ctx.fillRect(0, 0, 360, 450);
  ctx.drawImage(icon, INSET, INSET, 26, 26);
  ctx.font = `400 16px ${style.font}`;
  ctx.fillStyle = style.text;
  ctx.fillText('zwo', 52, 39);
  const offset = ctx.measureText('zwo').width;
  ctx.font = `700 16px ${style.font}`;
  ctx.fillStyle = style.accent;
  ctx.fillText('Trainer', 52 + offset, 39);
  ctx.font = `700 13px ${style.font}`;
  ctx.fillStyle = style['text-2'];
  ctx.textAlign = 'right';
  ctx.fillText(date, INSET + WIDTH, 38, 155);
  ctx.textAlign = 'left';
  drawTitle(ctx, image);
  if (image.samples.length) drawProfile(ctx, image);
  if (image.note) {
    ctx.fillStyle = style['text-2'];
    ctx.font = `700 13px ${style.font}`;
    ctx.textAlign = 'center';
    ctx.fillText(image.note, 180, 355, WIDTH);
  }
  const valueY = image.samples.length ? 391 : 235;
  metrics.forEach(([label, value], i) => {
    const pos = metrics.length === 1 ? 0.5 : i / (metrics.length - 1);
    // Duration is often much wider than TSS, so give the middle metric a little more room.
    const x = metrics.length === 3 && i === 1 ? 194 : INSET + pos * WIDTH;
    const width = metrics.length === 3 ? [98, 96, 68][i] : 145;
    ctx.textAlign = pos === 0 ? 'left' : pos === 1 ? 'right' : 'center';
    ctx.fillStyle = style.text;
    ctx.font = `750 27px ${style.num}`;
    ctx.fillText(value, x, valueY, width);
    ctx.fillStyle = style['text-2'];
    ctx.font = `700 13px ${style.font}`;
    ctx.fillText(label, x, valueY + 23, width);
  });
}

export async function renderSummaryImage(image) {
  const icon = new Image();
  icon.src = 'icon.svg';
  await icon.decode();
  const canvas = document.createElement('canvas');
  canvas.width = 360 * SCALE;
  canvas.height = 450 * SCALE;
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
