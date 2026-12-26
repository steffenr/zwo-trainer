// The website screenshots: one entry per image pair docs-site/public/img/<name>-{dark,light}.webp.
//
//   name      file name in docs-site/public/img (without -dark/-light.webp)
//   about     one line for --list
//   viewport  [width, height] in CSS px (default 1600 × 1000)
//   scale     device pixel ratio (default 1; dialogs and cards use 2)
//   free      watts the virtual rider pushes when ERG is off (free ride, all-out efforts); default 200
//   rider(p)  optional: change the sample rider (rider.mjs) before the app boots
//   run(s)    drive the app; return a selector / locator to capture that element, or nothing for the viewport
//
// `s` (see helpers() in run.mjs): open(hash, params), click(selector, n), key(k), tick(ms) (fake clock),
// emit(event, payload) (fake Rust events), resize(w, h), wait(selector), page (Playwright page), theme.
// Saved devices auto-connect to the mock's virtual trainer / strap / controller (mock.js), which holds
// every ERG target. Ride shots fast-forward with ?speed=N: tick(ms) of fake time = N × ms of ride time.

export const SSS = 'sweet-spot-sessions/Sweet_Spot_3x12.zwo';
const VO2 = 'base-builder-6wk/Week05_Day05_VO2_Ladder.zwo';
const TEMPO = 'base-builder-6wk/Week02_Day03_Tempo_Surges.zwo';
/** Fake ms from opening a workout until auto-start has started the ride clock. */
const START = 1250;

/** Start a workout from the Workouts list (rider mode 'workouts') and ride until `rideSeconds`. */
export async function rideTo(s, file, rideSeconds, speed = 10) {
  await s.open('', { speed: String(speed) });
  await s.click(`.wrow[data-file="${file}"] [data-act="ride-free"], .wrow[data-file="${file}"] [data-act="start"]`);
  await s.tick((rideSeconds * 1000) / speed + START); // pedalling starts the ride after about START ms
}

/** Start a built-in FTP test from the FTP Tests page (rider mode 'tests') and ride until `rideSeconds`. */
export async function testTo(s, id, rideSeconds, speed = 20) {
  await s.open('', { speed: String(speed) });
  await s.click(`[data-act="start-test"][data-test="${id}"]`);
  await s.tick((rideSeconds * 1000) / speed + START);
}

const mode = (m, more) => (p) => { p.settings.mode = m; more?.(p); };

// The summary offers a manual attachment. History shows that same ride after attaching it.
const manualPhoto = mode('workouts', (p) => {
  p.history.shift(); // Replace today's sample ride with Tempo Surges.
  Object.assign(p.settings.garmin, { autoImage: false, imageNoticeSeen: true });
});

async function finishTempo(s) {
  await rideTo(s, TEMPO, 45 * 60 + 30, 30);
  await s.wait('#modal[open] .summary-image img');
  await s.wait('#modal [data-act=garmin-photo]');
}

export default [
  // ---------------------------------------------------------------- screens (1600 × 1000 frames)
  { name: 'home', about: 'Plans home: active plan, up next, plan cards', async run(s) { await s.open(); } },
  {
    name: 'home-queued', about: 'Home with a queued workout',
    rider: (p) => { p.nextWorkout = { file: SSS, at: '2026-10-19T13:30:00+02:00' }; },
    async run(s) { await s.open(); },
  },
  {
    name: 'home-ai', about: 'Plan cards on Home: an AI-generated plan (create_plan over MCP) and the plan filter',
    viewport: [1200, 900], scale: 2,
    library: (lib) => { lib.plans.find((p) => p.name.startsWith('Climb Prep')).source = 'ai'; },
    async run(s) {
      await s.open();
      return '.section:has(#plan-grid)';
    },
  },
  {
    name: 'settings-ai', about: 'Settings → App → AI assistants: the three opt-in boxes (all ticked) and Copy setup',
    viewport: [1400, 1400], scale: 2,
    async run(s) {
      await s.open();
      await s.click('#btn-settings');
      await s.click('#tab-app');
      for (const n of ['mcpOn', 'mcpWrite', 'mcpEdit']) await s.page.locator(`#modal [name=${n}]`).check();
      // the group is a heading, a form and a summary row without a wrapper: wrap them so one element can be shot
      await s.page.evaluate(() => {
        const form = document.querySelector('#modal [name=mcpOn]').closest('.form');
        const head = form.previousElementSibling;
        const sum = form.nextElementSibling;
        const wrap = document.createElement('div');
        wrap.id = 'shot-mcp';
        wrap.style.cssText = 'padding:22px 24px;background:var(--surface);border-radius:14px';
        head.before(wrap);
        wrap.append(head, form, sum);
      });
      return '#shot-mcp';
    },
  },
  {
    name: 'planner', about: 'Offline plan preview with indoor and outdoor load, recovery weeks and workout profiles',
    async run(s) {
      await s.open('#/planner');
      await s.page.locator('[name=hours]').fill('5');
      await s.click('[data-act=next]');
      await s.page.getByRole('radio', { name: /Raise FTP/ }).check();
      await s.click('[data-act=next]');
      await s.page.getByRole('radio', { name: 'Saturday · Outdoor' }).check();
      const add = s.page.getByRole('button', { name: 'Saturday · +15 min' });
      await add.click();
      await add.click();
      await s.click('[data-act=next]');
      await s.wait('[data-act=save-plan]');
    },
  },
  {
    name: 'planner-rider', about: 'Plan setup step 1: FTP, weight, weekly-hours slider with its ⓘ open, structured-training pills',
    async run(s) {
      await s.open('#/planner');
      await s.page.locator('[name=hours]').fill('5');
      await s.page.getByRole('button', { name: 'More about Hours per week' }).click();
      return '.pl-setup';
    },
  },
  {
    name: 'planner-goal', about: 'Plan setup step 2: goals, plan length until an event, Advanced with training style ⓘ and rider-type pills',
    viewport: [1600, 1500],
    async run(s) {
      await s.open('#/planner');
      await s.click('[data-act=next]');
      await s.page.getByRole('radio', { name: /Raise FTP/ }).check();
      await s.page.getByRole('radio', { name: 'Until an event' }).check();
      await s.page.locator('[name=eventDate]').fill('2027-01-31');
      await s.page.getByText('Advanced', { exact: true }).click();
      await s.page.getByRole('button', { name: 'More about Training style' }).click();
      await s.page.locator('[name=riderType][value=climber]').check();
      return '.pl-setup';
    },
  },
  {
    name: 'planner-week', about: 'Plan setup step 3: training week, FTP test and test protocol pills',
    async run(s) {
      await s.open('#/planner');
      await s.click('[data-act=next]');
      await s.click('[data-act=next]');
      await s.page.getByRole('radio', { name: 'Saturday · Outdoor' }).check();
      await s.page.locator('[name=tests][value=beginning]').check();
      return '.pl-setup';
    },
  },
  {
    name: 'planner-session', about: 'Plan preview: a workout\'s details after Swap for another, with Undo',
    viewport: [1400, 1000], scale: 2,
    async run(s) {
      await s.open('#/planner');
      await s.page.locator('[name=hours]').fill('5');
      await s.click('[data-act=next]');
      await s.click('[data-act=next]');
      await s.click('[data-act=next]');
      await s.wait('[data-act=save-plan]');
      await s.click('[data-act=inspect]');
      await s.click('#modal [data-act=dlg-swap]');
      await s.wait('#modal [data-act=dlg-undo]');
      return '#modal';
    },
  },
  { name: 'plan', about: 'Plan page of Base Builder 6wk with weeks, progress and description', async run(s) { await s.open('#/plan/base-builder-6wk'); } },
  {
    name: 'builder', about: 'Create workout with type, duration, intensity and three suggestions', rider: mode('workouts'),
    async run(s) {
      await s.open('#/builder');
      await s.click('[data-act=generate]');
      await s.wait('[data-act=use]');
    },
  },
  {
    name: 'builder-advanced', about: 'Create workout → Advanced: goal, rider type and structured-training pills, hours slider, an open ⓘ',
    rider: mode('workouts'),
    async run(s) {
      await s.open('#/builder');
      await s.page.getByText('Advanced', { exact: true }).click();
      await s.page.locator('[name=goal][value=climbing]').check();
      await s.page.locator('[name=riderType][value=climber]').check();
      await s.page.getByRole('button', { name: 'More about Rider type' }).click();
      return '.b-generator';
    },
  },
  {
    name: 'builder-editor', about: 'Workout editor: chart, block list and a step with the cadence select', rider: mode('workouts'),
    async run(s) {
      await s.open('#/builder');
      await s.click('[data-act=generate]');
      await s.wait('[data-act=use]');
      await s.click('[data-act=use]');
      await s.wait('[data-field=cadence]');
      await s.page.locator('.b-block').nth(2).click();
      await s.page.locator('[data-field=cadence]').selectOption('95');
    },
  },
  {
    name: 'workouts', about: 'Workout library with Custom Workouts, plans and collections', rider: mode('workouts'),
    async run(s) {
      await s.open('#/builder');
      await s.click('[data-act=generate]');
      await s.click('[data-act=use]');
      await s.click('[data-act=save]');
      await s.wait('[data-group=custom]');
      await s.click('[data-folder=""]');
      await s.tick(4000); // Let the save toast disappear.
    },
  },
  { name: 'tests', about: 'FTP Tests page: current FTP, trend, protocols', rider: mode('tests'), async run(s) { await s.open(); } },
  {
    name: 'ride', about: 'Ride screen mid-workout (Sweet Spot 3x12, first interval)',
    rider: mode('workouts'),
    async run(s) { await rideTo(s, SSS, 18 * 60 + 15); },
  },
  {
    name: 'test-20min', about: '20-minute FTP test during the 20-minute effort, real gears',
    free: 282, rider: mode('tests', (p) => { p.settings.shifting = { mode: 'gears', difficulty: 'medium' }; }),
    async run(s) { await testTo(s, '20min', 54 * 60 + 15); },
  },
  {
    name: 'test-20min-vs', about: '20-minute FTP test on virtual gears (gear 19 of 24)',
    rider: mode('tests', (p) => { p.settings.shifting = { mode: 'virtual', difficulty: 'medium', startGear: 19 }; }),
    async run(s) { await testTo(s, '20min', 54 * 60 + 15); },
  },
  // ---------------------------------------------------------------- compact view (960 × 200 window at 2×)
  {
    name: 'compact', about: 'Compact ride view next to a video (960 × 200 window: live block and workout graph)',
    scale: 2, rider: mode('workouts'),
    async run(s) {
      await rideTo(s, SSS, 18 * 60 + 44);
      await s.click('#btn-compact');
      await s.resize(960, 200);
      await s.tick(600);
    },
  },
  // ---------------------------------------------------------------- dialogs and cards (2×)
  {
    name: 'preview-card', about: 'Workout details dialog (VO2 Ladder, opened from Workouts)',
    viewport: [1400, 1000], scale: 2, rider: mode('workouts'),
    async run(s) { await s.open(); await s.click(`.wrow[data-file="${VO2}"]`); return '#modal'; },
  },
  {
    name: 'history-card', about: 'Ride history with a local image and a Garmin upload',
    viewport: [1000, 1000], scale: 2, rider: manualPhoto,
    async run(s) {
      await finishTempo(s);
      await s.click('#modal [data-act=garmin-photo]');
      await s.page.getByRole('link', { name: 'Garmin photo attached' }).waitFor();
      await s.click('#modal [data-act=home]');
      await s.click('#btn-history');
      await s.wait('.hlist [data-act=h-image]');
      return '.hlist';
    },
  },
  {
    name: 'devices-card', about: 'Devices popover with battery levels',
    viewport: [1400, 1000], scale: 2,
    async run(s) { await s.open(); await s.click('#btn-devices'); return '#popover'; },
  },
  {
    name: 'summary-card', about: 'Ride summary with a workout image and a verified Garmin activity',
    viewport: [1400, 1000], scale: 2, rider: manualPhoto,
    async run(s) {
      await finishTempo(s);
      return '#modal';
    },
  },
  {
    name: 'settings-card', about: 'Settings → Rider tab',
    viewport: [1400, 1400], scale: 2,
    async run(s) { await s.open(); await s.click('#btn-settings'); await s.click('[data-tab="rider"]'); return '#modal'; },
  },
  {
    name: 'riding-card', about: 'Settings → Riding tab (sounds, ride behaviour, virtual shifting)',
    viewport: [1400, 1400], scale: 2,
    async run(s) { await s.open(); await s.click('#btn-settings'); await s.click('[data-tab="riding"]'); return '#modal'; },
  },
  {
    name: 'sync-card', about: 'Settings → Connections tab (profile sync, Garmin)',
    viewport: [1400, 1400], scale: 2,
    async run(s) { await s.open(); await s.click('#btn-settings'); await s.click('[data-tab="sync"]'); return '#modal'; },
  },
  {
    name: 'garmin-card', about: 'Garmin Connect settings with automatic workout photos',
    viewport: [1400, 1400], scale: 2,
    async run(s) {
      await s.open();
      await s.click('#btn-settings');
      await s.click('[data-tab="sync"]');
      return '#pane-sync .svc:has([name=autoImage])';
    },
  },
];
