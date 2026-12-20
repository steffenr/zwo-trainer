import test from 'node:test';
import assert from 'node:assert/strict';

// parts.js imports core.js, which reads the platform, the dev URL and #modal at load.
// The row builders only produce markup, so a minimal DOM stub is enough to import it.
const el = () => ({ addEventListener() {}, classList: { add() {}, remove() {}, contains: () => false, toggle() {} }, dataset: {}, setAttribute() {}, removeAttribute() {}, querySelector: () => el(), querySelectorAll: () => [] });
globalThis.location = { search: '' };
globalThis.document = { body: el(), documentElement: el(), querySelector: () => el(), querySelectorAll: () => [] };
const { workoutRow } = await import('../ui/js/views/parts.js');
const { setState, setLibrary, setJustDone, indexHistory } = await import('../ui/js/core.js');

const planWorkout = { file: 'Plan A/W1_D2.zwo', title: 'Sweet Spot', duration: 3600, profile: [[600, 0.7, 0.8]], zone: 3, tss: 55, week: 1, day: 2 };
const single = { file: 'Singles/Free Ride.zwo', title: 'Free Ride', duration: 1800, profile: [], zone: 0, tss: null };
setLibrary({ plans: [{ id: 'Plan A', name: 'Plan A', kind: 'plan', workouts: [planWorkout] }], singles: [single], root: '' });
setState({ settings: { ftp: 250, zones: [55, 75, 90, 105] }, history: [{ file: single.file, at: new Date().toISOString(), status: 'done' }], plans: {}, favorites: [], activePlan: null });
indexHistory();
setJustDone(null);

const row = (w, o) => String(workoutRow(w, o));

test('workoutRow: the row and its buttons carry data-act / data-file', () => {
  const plain = row(planWorkout);
  assert.ok(plain.includes('data-act="preview" data-file="Plan A/W1_D2.zwo"'), plain);
  assert.ok(plain.includes('data-act="more" data-file="Plan A/W1_D2.zwo"'), plain);
  assert.ok(plain.includes('data-act="fav" data-file="Plan A/W1_D2.zwo"'), plain);
  const next = row(planWorkout, { isNext: true });
  assert.ok(next.includes('data-act="start-next"') && next.includes('data-act="skip-next"'), next);
  assert.ok(!next.includes('data-act="unskip"') && !next.includes('data-act="ride-free"'), next);
  assert.ok(row(planWorkout, { status: 'skipped' }).includes('data-act="unskip" data-file="Plan A/W1_D2.zwo"'));
  assert.ok(row(single, { free: true }).includes('data-act="ride-free" data-file="Singles/Free Ride.zwo"'));
});

test('workoutRow: the sub-line only appears when it adds something', () => {
  const title = (markup) => markup.match(/<div class="wt">.*?<\/div>/)?.[0] ?? '';
  assert.equal(title(row(planWorkout)), '<div class="wt"><span>Sweet Spot</span></div>');
  assert.ok(title(row(planWorkout, { note: 'Shortened 10 min' })).includes('<small>Shortened 10 min · W1 · D2</small>'));
  assert.ok(title(row(planWorkout, { showFolder: true })).includes('<small>Plan A · W1 · D2</small>'));
  assert.ok(title(row(planWorkout, { showFolder: true, note: 'Shortened' })).includes('<small>Shortened · Plan A · W1 · D2</small>'));
  // last ridden alone still gets its line, without the folder or a note
  assert.ok(title(row(single)).includes('<small>Last ridden today</small>'));
});

test('workoutRow: status column', () => {
  assert.ok(row(planWorkout, { status: 'done' }).includes('<span class="st done" title="Done">✓</span>'));
  setJustDone(planWorkout.file);
  assert.ok(row(planWorkout, { status: 'done' }).includes('class="st done just-done"'));
  setJustDone(null);
  assert.ok(row(planWorkout, { isNext: true }).includes('<span class="st next" title="Up next">●</span>'));
  assert.ok(row(planWorkout, { locked: true }).includes('<span class="st locked"'));
  assert.ok(row(planWorkout, { status: 'skipped' }).includes('<span class="st skipped"'));
  assert.ok(row(single).includes('<span class="st ridden"'));
  assert.ok(row(planWorkout).includes('<span class="st"></span>'));
});
