// Single-workout names adapted from steffenr/zwo-workout-builder. See docs-site/development/workout-builder.md.
import { hash } from './rng.js';

const SERIES = {
  recovery: ['Easy Spin', 'Soft Pedal', 'Coffee Spin', 'Leg Flush', 'Recovery Roll', 'Lazy River', 'Spin Down', 'Gentle Glide'],
  endurance: ['Long Road', 'Base Miles', 'Aerobic Engine', 'Diesel Ride', 'Valley Miles', 'Endless Road', 'Fjord Cruise', 'Steady Miles', 'Long Haul', 'Backroads'],
  tempo: ['Tempo Train', 'Long Pull', 'Rolling Thunder', 'Steady Push', 'Drumbeat', 'Iron Rhythm', 'Even Keel', 'Metronome'],
  sweetspot: ['Golden Zone', 'Sweet Stack', 'Honey Pot', 'Sugar Mountain', 'Sweet Climb', 'Amber Hour', 'Butter Zone', 'Sweet Spot Builder'],
  threshold: ['Red Line', 'Edge Walker', 'Knife Edge', 'Threshold Ladder', 'Iron Hour', 'Limit Pusher', 'Hot Seat', 'Firewall'],
  vo2max: ['Lung Opener', 'Oxygen Debt', 'Big Engine', 'Air Hunger', 'Sky High', 'Heart Pounder', 'Thin Air', 'Redline Lungs'],
  anaerobic: ['Punch Card', 'Acid Test', 'Matchbox', 'Kicker', 'Red Mist', 'Short Fuse', 'Attack Mode', 'Gap Jumper'],
  sprint: ['Final Kick', 'Launch Pad', 'Lightning Legs', 'Jump Start', 'Gate Opener', 'Rocket Fuel', 'Finish Line', 'Snap'],
};

export function workoutName({ category, label, seed }, durMin, previous) {
  if (category === 'endurance' || category === 'recovery') {
    label += `${/\d+x/.test(label) ? ',' : ''} ${durMin}min`;
  }
  const choices = SERIES[category];
  const first = hash(`${seed}|${category}`) % choices.length;
  // Each category has more series than the three suggestions in a batch.
  for (let i = 0; i < choices.length; i++) {
    const series = choices[(first + i) % choices.length];
    const name = `${series}: ${label}`;
    if (!previous.some((r) => r.name === name)) return { name, series, label };
  }
}
