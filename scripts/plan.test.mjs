import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { expand, stats } from '../ui/js/builder/model.js';
import { reservation, buildPlan, sharedSession, swapSession } from '../ui/js/builder/engine/plan.js';
import { plannedProtocol } from '../ui/js/tests.js';

test('reserve the full FTP protocol including conditional ramp cool-down in quarter hours', () => {
  for (const [ftp, expected] of [[250, [30, 60, 75]], [300, [45, 60, 75]], [400, [45, 75, 75]]]) {
    assert.deepEqual(['ramp', 'ramp-lite', '20min'].map((id) => reservation(id, ftp)), expected);
  }
  assert.equal(reservation('ramp', 79), Infinity);
  assert.equal(reservation('ramp-lite', 59), Infinity);
  assert.equal(reservation('20min', 50), 75);
});

const data = JSON.parse(readFileSync(new URL('../ui/js/builder/engine/data.json', import.meta.url)));
const input = {
  goal: 'ftp', ftp: 250, hours: 5, years: 2, weeks: 12, seed: 25, intensity: 3, style: 'auto',
  days: [{ day: 2, minutes: 60 }, { day: 4, minutes: 45 }, { day: 6, minutes: 120, outdoor: true }],
};

test('a repeatable FTP plan keeps actual weekdays, includes outdoor load and eases off every fourth week', () => {
  const plan = buildPlan(input, data);
  assert.deepEqual(buildPlan({ ...input, days: input.days.toReversed() }, data), plan);
  assert.notDeepEqual(buildPlan({ ...input, seed: 26 }, data).weeks[0].sessions[0].blocks, plan.weeks[0].sessions[0].blocks);
  assert.equal(plan.name, 'FTP Builder 12wk');
  assert.equal(plan.weeks.length, 12);
  assert.deepEqual(plan.weeks.filter((w) => w.kind === 'recovery'), [plan.weeks[3], plan.weeks[7], plan.weeks[11]]);
  assert.deepEqual([0, 5, 10].map((i) => plan.weeks[i].phase), ['base', 'build', 'peak']);
  assert.deepEqual(plan.weeks[0].sessions.map((s) => s.day), [2, 4, 6]);
  assert.equal(plan.weeks[0].sessions[0].category, 'sweetspot');
  assert.equal(plan.weeks[5].sessions[0].category, 'threshold');
  const ride = plan.weeks[0].sessions[2];
  assert.ok(ride.outdoor && !ride.blocks.length);
  assert.equal(ride.minutes, 120);
  assert.equal(ride.tss, 110);
  assert.ok(plan.weeks[3].sessions.at(-1).tss < ride.tss);
});

test('even on four or five weeks every selected test replaces an indoor ride in full, including a long-day fallback', () => {
  const days = [{ day: 1, minutes: 30, outdoor: true }, { day: 4, minutes: 75 }, { day: 7, minutes: 30 }];
  for (const weeks of [4, 5]) {
    for (const [protocol, minutes] of [['ramp', 30], ['ramp-lite', 47], ['20min', 75]]) {
      for (const [tests, expected] of [['off', []], ['beginning', [1]], ['end', [weeks]], ['both', [1, weeks]]]) {
        const plan = buildPlan({ ...input, days, protocol, weeks, tests }, data);
        const found = [];
        for (const [i, week] of plan.weeks.entries()) {
          for (const s of week.sessions.filter((s) => s.category === 'test')) {
            found.push(i + 1);
            assert.equal(s.protocol, protocol);
            assert.equal(s.minutes, minutes);
            assert.ok(!s.outdoor && (s.day === 4 || (s.day === 7 && protocol === 'ramp')));
            const { segments } = expand(s.blocks);
            assert.equal(segments[0].type, 'warmup');
            assert.ok(segments.every((seg) => !seg.texts.length));
            assert.equal(segments.at(-1).type, 'cooldown');
            if (protocol === '20min') {
              assert.deepEqual(segments.filter((seg) => seg.type === 'maxeffort').map((seg) => seg.duration), [300, 1200]);
            } else {
              assert.equal(segments.at(-1).duration, 300);
              assert.equal(segments.at(-2).p0, protocol === 'ramp' ? 2 : 1.8);
            }
          }
        }
        assert.deepEqual(found, expected);
      }
    }
  }
  assert.throws(() => buildPlan({ ...input, tests: 'both', protocol: '20min' }, data), RangeError);
  const six = buildPlan({ ...input, weeks: 6, tests: 'end' }, data);
  assert.equal(six.weeks.at(-1).kind, 'recovery');
  assert.equal(six.weeks.at(-1).sessions.find((s) => s.protocol).protocol, 'ramp');
});

test('scheduled ramps require the full shared progression for the tagged protocol', () => {
  for (const [protocol, other] of [['ramp', 'ramp-lite'], ['ramp-lite', 'ramp']]) {
    const plan = buildPlan({ ...input, ftp: 300, tests: 'beginning', protocol }, data);
    const session = plan.weeks[0].sessions.find((s) => s.protocol);
    const { segments } = expand(sharedSession(session).blocks);
    const wrong = `zwoTrainer:test:${other}`;
    const tags = [`zwoTrainer:test:${protocol}`];
    assert.equal(plannedProtocol({ tags: [wrong], segments }), undefined);
    assert.equal(plannedProtocol({ tags: [wrong, ...tags], segments })?.id, protocol);
    for (const index of [1, 5, segments.length - 2]) {
      assert.equal(plannedProtocol({ tags, segments: segments.toSpliced(index, 1) }), undefined);
    }
  }
});

test('reject invalid lengths, days, missing indoor rides and unsupported protocol choices', () => {
  for (const weeks of [3, 5.5, 17]) assert.throws(() => buildPlan({ ...input, weeks }, data), RangeError);
  for (const days of [[], [input.days[2]], [{ day: 1, minutes: 0 }], [input.days[0], input.days[0]],
    ...[15, 40, 315, NaN].map((minutes) => [{ day: 1, minutes }]),
    ...[0, 3.5, 8].map((day) => [{ day, minutes: 30 }])]) {
    assert.throws(() => buildPlan({ ...input, days }, data), RangeError);
  }
  assert.throws(() => buildPlan({ ...input, tests: 'middle' }, data), RangeError);
  assert.throws(() => buildPlan({ ...input, tests: 'end', protocol: '8min' }, data), RangeError);
});

test('progress starts near a lighter training history and gives back easy days before dropping a key ride', () => {
  const days = [1, 2, 4, 6, 7].map((day) => ({ day, minutes: day === 6 ? 180 : 90 }));
  const beginner = buildPlan({ ...input, days, years: 0, hours: 2, intensity: 1 }, data);
  const trained = buildPlan({ ...input, days, years: 3, hours: 12, intensity: 5 }, data);
  const load = (week) => week.sessions.reduce((n, s) => n + s.tss, 0);
  assert.ok(load(beginner.weeks[0]) < 160);
  assert.ok(load(trained.weeks[0]) > 300);
  assert.ok(load(beginner.weeks[10]) > load(beginner.weeks[0]));
  assert.ok(load(beginner.weeks[3]) < load(beginner.weeks[2]));
  assert.ok(beginner.weeks[0].sessions.length < days.length);
  assert.ok(beginner.weeks.every((week) => week.sessions.some((s) => !s.outdoor)));
});

test('hard days keep an easy day between them, even when that means a shorter slot or one hard ride fewer', () => {
  const next = (day) => day % 7 + 1;
  const slots = (minutes) => minutes.map((m, i) => ({ day: i + 1, minutes: m }));
  for (const [name, days] of [
    ['only Saturday off', slots([60, 60, 60, 60, 60, 0, 120])],
    ['longest weekday slots side by side', slots([45, 90, 90, 45, 0, 0, 150])],
    ['three weekdays, two of them adjacent', slots([0, 60, 60, 0, 60, 0, 120])],
  ]) {
    for (const goal of ['ftp', 'racing', 'tt']) {
      for (const intensity of [2, 3, 4, 5]) {
        for (const hours of [3, 6, 9]) {
          const { weeks } = buildPlan({ ...input, goal, intensity, hours, days, weeks: 8, tests: 'both' }, data);
          for (const [i, { sessions }] of weeks.entries()) {
            const hard = sessions.filter((s) => s.role === 'key' || s.protocol).map((s) => s.day);
            const long = sessions.find((s) => s.role === 'long')?.day;
            const where = `${name}, ${goal}, intensity ${intensity}, ${hours} h, week ${i + 1}: ${hard}`;
            assert.ok(hard.length, where);
            assert.ok(!hard.some((day) => hard.includes(next(day))), where);
            assert.ok(!hard.includes(next(long)), where);
          }
        }
      }
    }
  }
});

test('a week with room for three spaced hard rides keeps all three', () => {
  const days = [1, 2, 3, 4, 5, 6, 7].map((day) => ({ day, minutes: day === 7 ? 120 : 60 }));
  const { weeks } = buildPlan({ ...input, days, hours: 7, intensity: 4 }, data);
  assert.deepEqual(weeks[4].sessions.filter((s) => s.role === 'key').map((s) => s.day), [2, 4, 6]);
});

test('maintenance holds ordinary weeks near the initial load and keeps recovery weeks lighter', () => {
  const days = [1, 3, 5, 7].map((day) => ({ day, minutes: 120 }));
  const { weeks } = buildPlan({ ...input, goal: 'maintain', hours: 3, days }, data);
  const load = (week) => week.sessions.reduce((n, s) => n + s.tss, 0);
  const initial = load(weeks[0]);
  for (const week of weeks) {
    if (week.kind === 'recovery') assert.ok(load(week) < initial);
    else assert.ok(Math.abs(load(week) - initial) <= initial * .2, `${load(week)} vs ${initial}`);
  }
});

test('swapping one ride preserves purpose, time and difficulty, leaves the reviewed plan untouched and excludes tests and outdoor rides', () => {
  const request = { ...input, tests: 'end' };
  const plan = JSON.parse(JSON.stringify(buildPlan(request, data)));
  const before = structuredClone(plan);
  const original = plan.weeks[0].sessions[0];
  const next = swapSession(request, data, 0, original);
  assert.notDeepEqual(next.blocks, original.blocks);
  assert.notEqual(next.name, original.name);
  for (const key of ['category', 'day', 'minutes']) assert.equal(next[key], original[key]);
  assert.ok(Math.abs(next.intensity - original.intensity) <= .05);
  const measured = stats(expand(next.blocks), request.ftp);
  assert.equal(next.intensity, measured.intensity);
  assert.equal(next.tss, measured.tss);
  assert.equal(swapSession(request, data, 0, plan.weeks[0].sessions[2]), null);
  assert.equal(swapSession(request, data, 11, plan.weeks[11].sessions.find((s) => s.protocol)), null);
  assert.deepEqual(plan, before);
});

test('all goals and lengths respect rest days and ceilings and use the same TSS and IF as the editor', () => {
  const days = [0, 30, 45, 0, 60, 300, 75].map((minutes, i) => ({ day: i + 1, minutes, outdoor: i === 6 }));
  for (const goal of ['fitness', 'ftp', 'fondo', 'climbing', 'racing', 'tt', 'triathlon', 'gravel', 'maintain']) {
    for (let weeks = 4; weeks <= 16; weeks++) {
      const style = ['auto', 'polarized', 'pyramidal', 'sweetspot'][weeks % 4];
      const plan = buildPlan({ ...input, style, goal, weeks, days, seed: weeks, hours: 10,
        tests: 'both', cadence: true, weaknesses: ['sprint', 'punch'], riderType: 'rouleur' }, data);
      assert.equal(plan.weeks.length, weeks);
      for (const week of plan.weeks) {
        if (goal === 'maintain') assert.equal(week.phase, 'build');
        assert.equal(week.sessions.filter((s) => s.outdoor).length, 1);
        assert.ok(week.sessions.some((s) => !s.outdoor));
        for (const s of week.sessions) {
          assert.ok(s.minutes >= 30 && s.minutes <= days[s.day - 1].minutes);
          if (s.outdoor) continue;
          const workout = expand(s.blocks);
          assert.equal(workout.duration, s.minutes * 60);
          const metrics = stats(workout, input.ftp);
          assert.equal(s.tss, metrics.tss);
          assert.equal(s.intensity, metrics.intensity);
          if (!s.protocol && style === 'polarized') assert.ok(!['tempo', 'sweetspot'].includes(s.category));
        }
      }
    }
  }
});

test('a sole indoor slot can always carry both tests, and an identical workout with a new title is no swap', () => {
  const request = { ...input, weeks: 4, tests: 'both', days: [{ day: 7, minutes: 30 }] };
  const ctx = { library: [], rules: data.rules };
  const { weeks } = buildPlan(request, ctx);
  assert.deepEqual(weeks.map((w) => w.sessions.map((s) => s.category)), [['test'], ['sweetspot'], ['threshold'], ['test']]);
  assert.equal(swapSession(request, ctx, 1, weeks[1].sessions[0]), null);
});

test('reject invalid rider or style inputs before they can produce unusable targets', () => {
  for (const invalid of [{ ftp: 0 }, { ftp: 601 }, { weight: -1 }, { intensity: 6 }, { years: 5 }, { hours: NaN }, { style: 'unknown' }]) {
    assert.throws(() => buildPlan({ ...input, ...invalid }, data), RangeError);
  }
});
