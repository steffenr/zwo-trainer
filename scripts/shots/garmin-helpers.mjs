// Simulated short ride through the same controls used by riders.
import assert from 'node:assert/strict';

export async function uploadShortRide(s, button) {
  await button('Details').click();
  await button('Start workout').click();
  await button('Start').click();
  await s.tick(2000);
  await button('End workout').click();
  await button('Save as done').click();
  await s.click('[data-act=short-up]');
}

export const checkContrast = async el => {
  const ratio = await el.evaluate(button => {
    const luminance = rgb => rgb.match(/\d+/g).slice(0, 3).map(Number).reduce((sum, n, i) => {
      const c = n / 255;
      return sum + [0.2126, 0.7152, 0.0722][i] * (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
    }, 0);
    let background = button;
    while (getComputedStyle(background).backgroundColor === 'rgba(0, 0, 0, 0)') background = background.parentElement;
    const fg = luminance(getComputedStyle(button).color), bg = luminance(getComputedStyle(background).backgroundColor);
    return (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05);
  });
  assert.ok(ratio >= 4.5, 'Insufficient contrast: ' + ratio);
};
