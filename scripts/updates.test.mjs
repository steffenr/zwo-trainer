import test from 'node:test';
import assert from 'node:assert/strict';

const card = {}, button = {};
const elements = { '#modal': new EventTarget(), '#update-card': card, '#update-card [data-u="install"]': button };
globalThis.location = { search: '' };
globalThis.document = { documentElement: { dataset: {} }, querySelector: selector => elements[selector] };
globalThis.window = { matchMedia: () => ({ matches: true }), __TAURI__: { core: {} } };
const install = () => card.onclick({ target: { closest: () => ({ dataset: { u: 'install' } }) } });
const offer = (version) => ({ version, current: '1.11.1' });

test('a second check cannot install a version the card has not offered yet', async () => {
  const { checkUpdate } = await import('../ui/js/updates.js?checking');
  let pending, download, finish;
  window.__TAURI__.core.invoke = async (cmd) => {
    if (cmd === 'update_install') { download = pending; return; }
    // Like updater.rs, replace Pending before the new check result reaches the card.
    pending = pending ? '1.11.3' : '1.11.2';
    if (pending === '1.11.3') await new Promise(resolve => { finish = resolve; });
    return offer(pending);
  };
  await checkUpdate(true);
  const checking = checkUpdate(true);
  assert.match(card.innerHTML, /1\.11\.2 is available/);
  install();
  assert.equal(download, undefined, '1.11.2 is still displayed');
  assert.equal(button.disabled, true);
  finish();
  await checking;
  assert.match(card.innerHTML, /1\.11\.3 is available/);
  assert.equal(button.disabled, false);
  install();
  assert.equal(download, '1.11.3');
});

test('a check during installation cannot replace the download or its progress', async () => {
  const { checkUpdate } = await import('../ui/js/updates.js?installing');
  let checks = 0;
  window.__TAURI__.core.invoke = async (cmd) => {
    if (cmd === 'update_install') return new Promise(() => {});
    return offer(++checks === 1 ? '1.11.2' : '1.11.3');
  };
  await checkUpdate(true);
  install();
  await checkUpdate(true);
  assert.equal(checks, 1);
  assert.match(card.innerHTML, /Downloading zwoTrainer 1\.11\.2/);
});

test('a check that clears the pending update also retires the old offer', async () => {
  const { checkUpdate } = await import('../ui/js/updates.js?cleared');
  window.__TAURI__.core.invoke = async () => offer('1.11.2');
  await checkUpdate(true);
  window.__TAURI__.core.invoke = async () => null;
  await checkUpdate(true);
  assert.equal(card.hidden, true);
});
