// Start screen (the logo in #view, index.html): the app icon's tiles fill while the rider profile,
// the sync and the workout library load. The first route() replaces it. CSS shows it only when
// loading takes a moment.
import { t, fmtLocale } from './i18n/index.js';

export const TILE_COUNT = 15;
const COUNT_KEY = 'zt.workoutCount';   // last library size: the total for the next start

/** Tiles to light for a step; in the library step `read` of `total` workouts (0: not known yet). */
export function litTiles(step, read = 0, total = 0) {
  if (step === 'profile') return 2;
  if (step === 'sync') return 4;
  const share = total > 0 ? Math.min(1, read / total) : read / (read + 1000);
  return 5 + Math.floor(share * (TILE_COUNT - 5));
}

/** Drive the start screen. Every call is a no-op once a view has replaced it. */
export function bootScreen() {
  const total = Number(localStorage.getItem(COUNT_KEY)) || 0;
  const n = (v) => v.toLocaleString(fmtLocale());
  const show = (step, text, read = 0) => {
    const label = document.getElementById('boot-step');
    if (!label) return;
    label.textContent = text;
    const lit = litTiles(step, read, total);
    document.querySelectorAll('#boot rect').forEach((r, i) => r.classList.toggle('on', i < lit));
    document.getElementById('boot-count').textContent = !read ? ''
      : read <= total ? t('bootCountOf', { n: n(read), total: n(total) }) : t('bootCount', { n: n(read) });
  };
  show('profile', t('bootProfile'));
  return {
    sync: (where) => show('sync', t('bootSync', { where })),
    library: () => show('library', t('bootLibrary')),
    progress: (read) => show('library', t('bootLibrary'), read),
    remember: (count) => localStorage.setItem(COUNT_KEY, String(count)),
  };
}
