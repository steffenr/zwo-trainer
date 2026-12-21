// Lay out the offline card in phone pixels and export at six times that resolution.
import { zoneColor } from '../render.js';

const SCALE = 6;
const INSET = 20, WIDTH = 320, BASE = 335, HEIGHT = 205;

/** Keep peaks even when multiple seconds land in one output pixel. The trace retains every point. */
function profile(samples) {
  const columns = new Array(WIDTH * SCALE).fill(0);
  const trace = [];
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
    const from = Math.floor(i * columns.length / samples.length);
    const to = Math.floor((i + 1) * columns.length / samples.length);
    for (let x = from; x < Math.max(from + 1, to); x++) columns[x] = Math.max(columns[x], tp ?? 0);
    max = Math.max(max, tp ?? 0, trace[i] ?? 0);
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
  ctx.font = `800 34px ${style.font}`;
  ctx.fillStyle = style.text;
  ctx.fillText(image.title, INSET, 99, 272);
  drawProfile(ctx, image);
  metrics.forEach(([label, value], i) => {
    const pos = metrics.length === 1 ? 0.5 : i / (metrics.length - 1);
    // Duration is often much wider than TSS, so give the middle metric a little more room.
    const x = metrics.length === 3 && i === 1 ? 194 : INSET + pos * WIDTH;
    const width = metrics.length === 3 ? [98, 96, 68][i] : 145;
    ctx.textAlign = pos === 0 ? 'left' : pos === 1 ? 'right' : 'center';
    ctx.fillStyle = style.text;
    ctx.font = `750 27px ${style.num}`;
    ctx.fillText(value, x, 391, width);
    ctx.fillStyle = style['text-2'];
    ctx.font = `700 13px ${style.font}`;
    ctx.fillText(label, x, 414, width);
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
