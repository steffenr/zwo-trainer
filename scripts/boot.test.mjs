import test from 'node:test';
import assert from 'node:assert/strict';
import { TILE_COUNT, litTiles } from '../ui/js/boot.js';

test('each startup step lights more of the logo', () => {
  assert.ok(litTiles('profile') < litTiles('sync'));
  assert.ok(litTiles('sync') < litTiles('library'));
});

test('the library step follows the last known workout count', () => {
  assert.equal(litTiles('library', 0, 2000), 5);
  assert.equal(litTiles('library', 1000, 2000), 10);
  assert.equal(litTiles('library', 2000, 2000), TILE_COUNT);
  assert.equal(litTiles('library', 9000, 2000), TILE_COUNT, 'a library that grew stays within the logo');
});

test('without a known count the logo keeps filling and never completes early', () => {
  assert.ok(litTiles('library', 500) > litTiles('library', 0));
  assert.ok(litTiles('library', 1e6) < TILE_COUNT);
});

test('index.html has one tile per step of the logo', async () => {
  const { readFile } = await import('node:fs/promises');
  const html = await readFile(new URL('../ui/index.html', import.meta.url), 'utf8');
  assert.equal(html.match(/<rect class="z\d"/g)?.length, TILE_COUNT);
});
