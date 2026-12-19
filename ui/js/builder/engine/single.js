// Single-workout subset of steffenr/zwo-workout-builder. See docs-site/development/workout-builder.md.
import { makeRng, clamp, hash } from './rng.js';
import { compose } from './compose.js';
import { fromLibrary } from './library.js';

export function makeWorkout(ctx, req) {
  let made = null;
  const libAllowed = req.category !== 'endurance' && req.category !== 'recovery';
  if (libAllowed && req.source !== 'composed') {
    const tryLib = req.source === 'library' || req.rng() < 0.5;
    if (tryLib) {
      made = fromLibrary(ctx.library, {
        ...req, rules: ctx.rules, maxScore: req.source === 'library' ? 1.4 : 0.7,
      });
    }
  }
  if (!made) made = compose({ ...req, rules: ctx.rules });
  return { ...made, category: req.category };
}

export const GOALS = {
  fitness: {
    label: 'General fitness', tag: 'Fitness',
    phases: { base: ['sweetspot', 'tempo'], build: ['sweetspot', 'vo2max', 'threshold'], peak: ['vo2max', 'threshold', 'sweetspot'] },
  },
  ftp: {
    label: 'Raise FTP', tag: 'FTP Builder',
    phases: { base: ['sweetspot', 'tempo'], build: ['threshold', 'sweetspot', 'vo2max'], peak: ['threshold', 'vo2max'] },
  },
  fondo: {
    label: 'Gran fondo / long rides', tag: 'Gran Fondo', longRide: true,
    phases: { base: ['tempo', 'sweetspot'], build: ['sweetspot', 'threshold'], peak: ['threshold', 'sweetspot', 'vo2max'] },
  },
  climbing: {
    label: 'Climbing', tag: 'Climbing',
    phases: { base: ['sweetspot', 'tempo'], build: ['threshold', 'sweetspot', 'vo2max'], peak: ['vo2max', 'threshold'] },
  },
  racing: {
    label: 'Road racing / crits', tag: 'Race Ready',
    phases: { base: ['sweetspot', 'tempo'], build: ['vo2max', 'threshold', 'anaerobic'], peak: ['anaerobic', 'vo2max', 'sprint'] },
  },
  tt: {
    label: 'Time trial', tag: 'Time Trial',
    phases: { base: ['sweetspot', 'tempo'], build: ['threshold', 'sweetspot'], peak: ['threshold', 'vo2max'] },
  },
  triathlon: {
    label: 'Triathlon (bike leg)', tag: 'Triathlon Bike', longRide: true,
    phases: { base: ['tempo', 'sweetspot'], build: ['sweetspot', 'threshold'], peak: ['threshold', 'tempo'] },
  },
  gravel: {
    label: 'Gravel / MTB', tag: 'Gravel & MTB', longRide: true,
    phases: { base: ['sweetspot', 'tempo'], build: ['vo2max', 'threshold', 'anaerobic'], peak: ['anaerobic', 'vo2max', 'threshold'] },
  },
  maintain: {
    label: 'Maintain fitness', tag: 'Maintenance', noPeriodization: true,
    phases: { base: ['sweetspot', 'vo2max', 'threshold'], build: ['sweetspot', 'vo2max', 'threshold'], peak: ['sweetspot', 'vo2max', 'threshold'] },
  },
};

export const RIDER_TYPES = {
  allrounder: { label: 'All-rounder' },
  climber: { label: 'Climber', flags: { climbing: true } },
  sprinter: { label: 'Sprinter / puncheur', flags: { race: true } },
  rouleur: { label: 'Rouleur / time-triallist', flags: { tt: true } },
  diesel: { label: 'Diesel / endurance', flags: {} },
};

export const WEAKNESSES = {
  sprint: { label: 'Sprint', category: 'sprint' },
  punch: { label: 'Short climbs / attacks', category: 'anaerobic' },
  vo2: { label: '3–8 min efforts', category: 'vo2max' },
  threshold: { label: 'Holding threshold', category: 'threshold' },
  endurance: { label: 'Long-ride endurance', category: 'endurance' },
};

// ---------------------------------------------------------------- athlete
export function athleteModel(p) {
  const wkg = p.ftp && p.weight ? p.ftp / p.weight : 2.8;
  const sW = wkg < 2 ? 1 : wkg < 2.6 ? 2 : wkg < 3.2 ? 3 : wkg < 3.9 ? 4 : 5;
  const h = p.hours ?? 4;
  const sH = h < 3 ? 1 : h < 5 ? 2 : h < 8 ? 3 : h < 11 ? 4 : 5;
  const sY = [1, 2, 3, 4.5][p.years ?? 1];
  const level = clamp(Math.round(0.4 * sW + 0.35 * sH + 0.25 * sY), 1, 5);
  const labels = ['', 'Beginner', 'Developing', 'Intermediate', 'Advanced', 'Very advanced'];
  return {
    wkg: Math.round(wkg * 100) / 100,
    level,
    levelLabel: labels[level],
    // unstructured riding is roughly 50 TSS per hour; structured training a bit more
    startTss: Math.max(100, Math.round(h * 52)),
    intensity: p.intensity ?? 3,
  };
}

/** Where in the library's easy→hard range a session sits (0..1). */
export function sessionX(ath, prog) {
  return clamp(0.35 + 0.12 * (ath.level - 3) + 0.1 * (ath.intensity - 3) + 0.5 * prog, 0, 1);
}

const BASE_LEVEL = { recovery: 1, endurance: 2, tempo: 3, sweetspot: 3, threshold: 4, vo2max: 4, anaerobic: 4, sprint: 3, test: 3 };
export function levelTargets(ath, category) {
  const targetLevel = clamp(Math.round(BASE_LEVEL[category] + 0.5 * (ath.level - 3) + 0.3 * (ath.intensity - 3)), 1, 5);
  const maxLevel = clamp(ath.level + 1 + (ath.intensity >= 4 ? 1 : 0), 2, 5);
  return { targetLevel, maxLevel };
}

// ---------------------------------------------------------------- key-session lists
export function resolveStyle(input) {
  if (input.style && input.style !== 'auto') return input.style;
  if (input.goal === 'racing' || input.goal === 'gravel') return (input.hours ?? 4) >= 8 ? 'polarized' : 'pyramidal';
  const avail = (input.days || []).reduce((a, d) => a + d.minutes, 0) / 60;
  return avail < 5 ? 'sweetspot' : 'pyramidal';
}

export function keyList(input, phase, style) {
  const goal = GOALS[input.goal] || GOALS.fitness;
  let L = [...goal.phases[phase]];
  if (style === 'polarized') {
    L = L.map((c) => (c === 'tempo' || c === 'sweetspot' ? (phase === 'base' ? 'threshold' : 'vo2max') : c));
    if (!L.includes('vo2max')) L.push('vo2max');
  } else if (style === 'sweetspot') {
    if (phase !== 'peak') L = L.map((c) => (c === 'vo2max' || c === 'anaerobic' || c === 'sprint' ? 'threshold' : c === 'tempo' ? 'sweetspot' : c));
    if (!L.includes('sweetspot')) L.unshift('sweetspot');
  }
  // goals decided on 3–8 min efforts keep VO2max work from the build phase on, whatever the style
  if (phase !== 'base' && ['climbing', 'racing', 'gravel'].includes(input.goal) && !L.includes('vo2max')) L.push('vo2max');
  if (phase !== 'base') {
    for (const w of input.weaknesses || []) {
      const c = WEAKNESSES[w]?.category;
      if (c && c !== 'endurance' && !L.includes(c)) L.push(c);
    }
  }
  return [...new Set(L)];
}

// ---------------------------------------------------------------- single workouts
/**
 * input: { ftp, weight, hours, years, intensity, goal, category ('auto' or a type), durMin,
 *          riderType, weaknesses, cadence, source, seed }
 * Returns 3 options.
 */
export function buildSingle(input, ctx) {
  const ath = athleteModel(input);
  const seed = input.seed ?? hash(JSON.stringify({ ...input, seed: undefined }));
  const rider = RIDER_TYPES[input.riderType] || RIDER_TYPES.allrounder;
  const flags = {
    ...rider.flags,
    climbing: input.goal === 'climbing' || rider.flags?.climbing,
    race: input.goal === 'racing' || rider.flags?.race,
    tt: input.goal === 'tt' || rider.flags?.tt,
    cadence: !!input.cadence,
  };
  let cats;
  if (!input.category || input.category === 'auto') {
    const focus = (input.weaknesses || []).map((w) => WEAKNESSES[w]?.category).filter(Boolean);
    const L = [...new Set([...focus, ...keyList(input, 'build', resolveStyle(input))])];
    cats = [L[0], L[1] || L[0], L[2] || L[0]];
  } else cats = [input.category, input.category, input.category];
  const used = new Set();
  const out = [];
  const sources = input.source === 'composed' ? ['composed', 'composed', 'composed']
    : input.source === 'library' ? ['library', 'library', 'library'] : ['library', 'composed', 'composed'];
  let lastFormat;
  for (let i = 0; i < 3; i++) {
    const optionSeed = `${seed}|opt${i}`;
    const lv = levelTargets(ath, cats[i]);
    const variant = cats[i] === 'endurance' && i === 2 ? { tempoInserts: true } : {};
    const wo = makeWorkout(ctx, {
      category: cats[i], durMin: input.durMin, x: sessionX(ath, 0.5), flags: { ...flags, ...variant }, rng: makeRng(optionSeed),
      source: sources[i], used, ...lv, avoidFormat: lastFormat, role: 'single',
    });
    lastFormat = wo.format;
    out.push({ ...wo, seed: optionSeed });
  }
  return out;
}
