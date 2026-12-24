// Offline weekly planning adapted from steffenr/zwo-workout-builder. See docs-site/development/workout-builder.md.
import { expand, fromEngine, single, stats } from '../model.js';
import { GOALS, RIDER_TYPES, athleteModel, levelTargets, keyList, makeWorkout, resolveStyle, sessionX } from './single.js';
import { clamp, makeRng } from './rng.js';
import { workoutName } from './naming.js';
import { protocolById, sharedRampPower } from '../../tests.js';

const testNames = { ramp: 'Ramp Test', 'ramp-lite': 'Ramp Test Lite', '20min': '20-Minute Test' };

const validFtp = (ftp) => Number.isInteger(ftp) && ftp >= 50 && ftp <= 600;

function testSegments(protocol, ftp) {
  if (!Object.hasOwn(testNames, protocol) || !validFtp(ftp)) {
    throw new RangeError('Invalid FTP test');
  }
  const { segments } = protocolById(protocol).build(ftp);
  if (protocol !== '20min') {
    // Budget the same five minutes Ride.rampCooldown adds on early failure.
    const easy = segments[0].p0;
    segments.push({ type: 'cooldown', duration: 300, p0: easy, p1: easy * .8 });
  }
  return segments;
}

export function reservation(protocol, ftp) {
  const segments = testSegments(protocol, ftp);
  // A full ramp can exceed the editor's 500% FTP limit in the planning preview.
  if (segments.some((s) => s.p0 > 5)) return Infinity;
  return Math.ceil(segments.reduce((n, s) => n + s.duration, 0) / 900) * 15;
}

function testSession(day, protocol, ftp) {
  const blocks = testSegments(protocol, ftp).map(({ type, duration, p0, p1, cadence = null }) => {
    if (type === 'ramp-step') type = 'steady';
    if (type === 'effort') {
      type = 'maxeffort';
      p0 = p1 = null;
    }
    return single({ type, duration, p0, p1, cadence, texts: [] });
  });
  return { day, outdoor: false, category: 'test', protocol, name: testNames[protocol], ...measured(blocks, ftp) };
}

// Fixed watts divided by the planning FTP would disclose it in the ZWO and load estimates.
export function sharedSession(session) {
  const { protocol, blocks } = session;
  if (protocol !== 'ramp' && protocol !== 'ramp-lite') return session;
  const steps = blocks.length - 2;
  const relative = blocks.map(({ steps: [step] }, i) => {
    const power = sharedRampPower(protocol, i > steps ? 0 : i, steps);
    return single({ ...step, p0: power, p1: i > steps ? power * .8 : power });
  });
  return { ...session, ...measured(relative, 250) };
}

// Prefer a rested day and preserve the long ride unless it's the only slot that fits.
function chooseTestDay(days, longDay, late, minutes) {
  let best = null;
  for (const slot of days) {
    if (slot.outdoor || slot.minutes < minutes) continue;
    const prev = days.find((d) => nextDay(d.day) === slot.day);
    let score = !prev ? 3 : prev.day === longDay ? -4 : prev.outdoor ? -2 : 1;
    if (slot.day === longDay) score -= 10;
    if (nextDay(slot.day) === longDay) score -= .5;
    score += (late ? .3 : -.3) * slot.day;
    if (!best || score > best.score) best = { score, day: slot.day };
  }
  if (!best) throw new RangeError('No indoor slot fits the FTP test');
  return best.day;
}

function keyCount(nIndoor, nTotal, ath, style, kind, buildUp = 0) {
  if (kind === 'recovery') return Math.min(1, nIndoor);
  const table = [0, 1, 1, 2, 2, 2, 3, 3];
  let k = table[Math.min(7, nTotal)];
  if (ath.intensity >= 4 && ath.level >= 3) k += 1;
  if (ath.intensity <= 2 || ath.level <= 1) k -= 1;
  // with only two rides a week, both can be quality sessions
  if (nTotal <= 2 && ath.intensity >= 3 && ath.level >= 2) k = nTotal;
  if (style === 'polarized') k = Math.min(k, 2);
  // riders who currently train far below their available time: one key session in the
  // first block, at most two afterwards, until volume has caught up
  if (buildUp) k = Math.min(k, buildUp);
  k = Math.min(k, 3);
  return clamp(k, 1, Math.max(1, nIndoor - (nIndoor >= 3 ? 1 : 0)));
}

// ---------------------------------------------------------------- week skeleton
function phaseOf(w, N, goal) {
  if (goal.noPeriodization) return 'build';
  const f = (w - 1) / (N - 1);
  return f < 0.4 ? 'base' : f < 0.8 ? 'build' : 'peak';
}

// Day numbers 1..7 (Mon..Sun) wrap around: Sunday's long ride is followed by Monday.
const nextDay = (d) => (d % 7) + 1;
const adjacent = (a, b) => nextDay(a) === b || nextDay(b) === a;

function chooseKeyDays(indoor, K, longDay, level = 3, testDay = null) {
  const cands = indoor.filter((s) => s.day !== longDay && s.day !== testDay);
  // A key session on legs tired from the long ride loses quality and stacks fatigue;
  // only very experienced riders get it as a deliberate weekend block.
  const afterLongPenalty = level >= 4 ? 3 : 6;
  let best = null;
  const combos = (arr, k, start = 0, acc = []) => {
    if (acc.length === k) { score(acc); return; }
    for (let i = start; i < arr.length; i++) combos(arr, k, i + 1, [...acc, arr[i]]);
  };
  const score = (sel) => {
    const days = sel.map((s) => s.day).sort((a, b) => a - b);
    let sc = sel.reduce((a, s) => a + Math.min(s.minutes, 90) / 10, 0);
    for (let i = 0; i < days.length; i++) for (let j = i + 1; j < days.length; j++) if (adjacent(days[i], days[j])) sc -= 6; // more than the 4.5 a 90 min slot gains over 45 min
    if (longDay) {
      for (const d of days) {
        if (d === nextDay(longDay)) sc -= afterLongPenalty;
        else if (nextDay(d) === longDay) sc -= 1;
      }
    }
    for (const s of sel) if (s.minutes < 45) sc -= 3;
    // Prefer to keep hard rides away from either side of the test.
    if (testDay) for (const d of days) if (adjacent(d, testDay)) sc -= 8;
    if (!best || sc > best.sc) best = { sc, sel };
  };
  combos(cands, Math.min(K, cands.length));
  const picked = best ? best.sel.map((s) => s.day) : [];
  // A third hard day (the test counts) is only worth it with an easy day around it. Two stay:
  // a week with few riding days may have no better place for them.
  const hard = testDay ? [...picked, testDay] : picked;
  const crowded = hard.some((d) => hard.includes(nextDay(d))) || (longDay && picked.includes(nextDay(longDay)));
  return hard.length > 2 && crowded ? chooseKeyDays(indoor, K - 1, longDay, level, testDay) : picked;
}

const round5 = (x) => Math.max(5, Math.round(x / 5) * 5);

// Keep the first key ride on the main focus, then rotate the least-used categories per phase.
function categories(list, count, usage, light) {
  const picks = [];
  while (picks.length < count) {
    let category = list[0];
    if (!light && (count === 1 || (picks.length && list.length > 1))) {
      const pool = count === 1 ? list : list.slice(1);
      const fresh = pool.filter((c) => !picks.includes(c));
      const score = (c) => (usage[c] || 0) / (c === list[0] ? 2 : 1);
      category = (fresh.length ? fresh : pool).toSorted((a, b) => score(a) - score(b))[0];
    }
    if (!light) usage[category] = (usage[category] || 0) + 1;
    picks.push(category);
  }
  return picks;
}

function measured(blocks, ftp) {
  const workout = expand(blocks);
  const { tss, intensity } = stats(workout, ftp);
  return { minutes: workout.duration / 60, blocks, tss, intensity };
}

function generate(input, ctx, week, slot, seed, used, avoidFormat) {
  const { category, minutes, x, role } = slot;
  const { goal, riderType, weaknesses, cadence } = input;
  const rider = RIDER_TYPES[riderType]?.flags;
  const base = phaseOf(week, input.weeks, GOALS[goal]) === 'base';
  const inserts = !base && role === 'long';
  const flags = {
    climbing: goal === 'climbing' || rider?.climbing,
    race: goal === 'racing' || goal === 'gravel' || rider?.race,
    tt: goal === 'tt' || goal === 'triathlon' || rider?.tt,
    triathlon: goal === 'triathlon', cadence,
    torque: category === 'endurance' && base && goal === 'climbing',
    tempoInserts: inserts && (GOALS[goal].longRide || goal === 'tt' || weaknesses?.includes('endurance')),
    sprintsInLong: inserts && goal === 'racing',
  };
  const made = makeWorkout(ctx, { category, durMin: minutes, x, flags, rng: makeRng(seed),
    used, avoidFormat, ...levelTargets(athleteModel(input), category) });
  const { name } = workoutName({ ...made, seed }, minutes, [slot]);
  return { ...slot, outdoor: false, name, format: made.format, ...measured(fromEngine(made.blocks), input.ftp) };
}

function fitWeek(sessions, days, target, light, make) {
  const total = () => sessions.reduce((sum, s) => sum + s.tss, 0);
  const ceiling = (s) => days.find((d) => d.day === s.day).minutes;
  const easy = sessions.filter((s) => s.role === 'easy');
  target = Math.min(target, total() + easy.reduce((n, s) => n + (ceiling(s) - s.minutes) * .75, 0));
  const resize = (s, minutes) => Object.assign(s, make({ ...s, minutes }));
  if (!light) {
    for (const s of easy) {
      while (total() < target * .95 && s.minutes < ceiling(s)) resize(s, Math.min(ceiling(s), s.minutes + 15));
    }
  }

  // Trim aerobic volume before key workouts. Leave outdoor estimates and whole tests untouched.
  const floors = light ? { easy: 30, long: 40, key: 30 } : { easy: 40, long: 60, key: 45 };
  for (const [role, min] of Object.entries(floors)) {
    const rides = sessions.filter((s) => s.role === role);
    while (total() > target * 1.05 && rides.some((s) => s.minutes > min)) {
      for (const s of rides) if (s.minutes > min) resize(s, Math.max(min, round5(s.minutes * .9)));
    }
  }
  while (total() > target * 1.15) {
    const removable = sessions.filter((s) => s.role === 'easy' || s.role === 'recovery');
    if (!removable.length) break;
    const excess = total() - target;
    const drop = removable.sort((a, b) => Math.abs(excess - a.tss) - Math.abs(excess - b.tss))[0];
    sessions.splice(sessions.indexOf(drop), 1);
  }
  return target;
}

export function swapSession(input, ctx, weekIndex, session) {
  if (session.outdoor || session.protocol) return null;
  const previous = JSON.stringify(session.blocks);
  const used = new Set();
  for (let attempt = 0; attempt < 12; attempt++) {
    const seed = `${input.seed}|swap|${weekIndex}|${session.day}|${session.name}|${attempt}`;
    const next = generate(input, ctx, weekIndex + 1, session, seed, used, session.format);
    if (Math.abs(next.intensity - session.intensity) <= .05 && JSON.stringify(next.blocks) !== previous) return next;
  }
  return null;
}

function validate(input) {
  const { weeks: count, tests = 'off', style: preference = 'auto',
    ftp, weight, years = 1, hours = 4, intensity = 3 } = input;
  if (!validFtp(ftp) || (weight != null && (!Number.isFinite(weight) || weight < 30 || weight > 200)) ||
      !Number.isFinite(hours) || hours < 0 || hours > 168 || ![0, 1, 2, 3].includes(years) ||
      ![1, 2, 3, 4, 5].includes(intensity)) throw new RangeError('Invalid rider settings');
  if (!['auto', 'polarized', 'pyramidal', 'sweetspot'].includes(preference) ||
      !Number.isInteger(count) || count < 4 || count > 16 || !Object.hasOwn(GOALS, input.goal) ||
      !['off', 'beginning', 'end', 'both'].includes(tests)) throw new RangeError('Invalid plan settings');
  if (!Array.isArray(input.days) || new Set(input.days.map((d) => d.day)).size !== input.days.length ||
      input.days.some(({ day, minutes }) => !Number.isInteger(day) || day < 1 || day > 7 ||
        (minutes !== 0 && (!Number.isInteger(minutes) || minutes < 30 || minutes > 300 || minutes % 15 !== 0)))) {
    throw new RangeError('Invalid weekly schedule');
  }
  if (!input.days.some((d) => d.minutes && !d.outdoor)) throw new RangeError('At least one indoor day is required');
}

export function buildPlan(input, ctx) {
  validate(input);
  const { weeks: count, seed, tests = 'off', protocol = 'ramp', ftp } = input;
  const opening = tests === 'both' || tests === 'beginning';
  const closing = tests === 'both' || tests === 'end';
  const goal = GOALS[input.goal];
  const ath = athleteModel(input);
  const style = resolveStyle(input);
  const days = input.days.filter((d) => d.minutes > 0).sort((a, b) => a.day - b.day);
  const indoor = days.filter((d) => !d.outdoor);
  const longest = days.reduce((a, b) => a.minutes >= b.minutes ? a : b);
  const used = new Set(), lastFormat = {}, usage = {};
  const capacity = days.reduce((sum, d) => sum + d.minutes / 60 * 50, 0);
  const building = ath.startTss < .6 * capacity;
  const ramp = Math.min(.1, .03 + .01 * ath.intensity + (building ? .03 : 0));
  const weeks = [], loads = [];
  const finalRecovery = closing && count >= 6 && count % 4 > 1;
  const loadWeeks = count - Math.floor(count / 4) - Number(finalRecovery);
  for (let week = 1; week <= count; week++) {
    const light = week % 4 === 0 || (week === count && finalRecovery);
    const kind = light ? 'recovery' : 'load';
    const phase = phaseOf(week, count, goal);
    const progress = light ? .05 : goal.noPeriodization ? .5 : loads.length / (loadWeeks - 1);
    const recent = loads.slice(-3);
    const target = light ? .55 * recent.reduce((a, b) => a + b, 0) / recent.length
      : loads.length && !goal.noPeriodization ? loads.at(-1) * (1 + ramp) : ath.startTss;
    const buildUp = building && target < .6 * capacity ? (week <= 4 || goal.noPeriodization ? 1 : 2) : 0;
    const keys = keyCount(indoor.length, days.length, ath, style, kind, buildUp);
    const hasLong = (days.length >= 3 || goal.longRide) && (indoor.length > keys || longest.outdoor);
    const longDay = hasLong ? longest.day : null;
    const testWeek = (opening && week === 1) || (closing && week === count);
    const testDay = testWeek ? chooseTestDay(days, longDay, week === count, reservation(protocol, ftp)) : null;
    const keyDays = chooseKeyDays(indoor, testDay ? keys - 1 : keys, longDay, ath.level, testDay);
    const focus = categories(keyList(input, phase, style), keyDays.length, usage[phase] ||= {}, light);

    const make = (s) => generate(input, ctx, week, s, `${seed}|w${week}|d${s.day}`, used, lastFormat[s.category]);
    const sessions = days.map(({ day, minutes, outdoor }) => {
      if (outdoor) {
        const rate = light ? 55 * .75 : 55;
        return { day, minutes, outdoor, category: 'endurance', name: 'Outdoor ride', blocks: [],
          tss: Math.round(minutes / 60 * rate), intensity: Math.sqrt(rate / 100) };
      }
      if (day === testDay) return testSession(day, protocol, ftp);
      const recover = (keyDays.includes(day - 1) || day - 1 === testDay) && (ath.level <= 3 || ath.intensity <= 2 || light);
      const role = keyDays.includes(day) ? 'key' : day === longDay ? 'long' : recover ? 'recovery' : 'easy';
      const category = role === 'key' ? focus.shift() : role === 'recovery' ? 'recovery' : 'endurance';
      const x = sessionX(ath, category === 'endurance' ? progress * .6 : progress);
      if (role === 'recovery') minutes = Math.min(minutes, 45);
      if (role === 'easy') minutes = Math.min(minutes, 60 + 15 * ath.level + (input.weaknesses?.includes('endurance') ? 30 : 0));
      if (light) minutes = Math.max(30, round5(minutes * .75));
      return make({ day, minutes, role, category, x });
    });
    const load = fitWeek(sessions, days, target, light, make);
    if (!light) loads.push(load);
    for (const s of sessions) if (!s.outdoor) lastFormat[s.category] = s.format;
    weeks.push({ kind, phase, sessions });
  }
  return { name: `${goal.tag} ${count}wk`, weeks };
}
