<script setup lang="ts">
// The home page's signature: a workout profile like the app's chart, drawn in the app's zone colours.
// Five example workouts, two normal and three hard; one is picked at random in the browser (a reload gives another
// view, the button steps to the next). Every workout draws a simulated heart-rate line that is revealed exactly
// as fast as the playhead moves (same 24 s loop in home.css), so it always shows what the workout has reached.
// Bar height = % of FTP. Zone by the app's own limits (≤55 Z1, ≤75 Z2, ≤90 Z3, ≤105 Z4, above Z5).
// Pure SVG + CSS; the only script is the pick. Nothing is stored: a reload simply draws again.
import { computed, onMounted, ref } from 'vue'

const props = defineProps<{
  labels: {
    meta: string
    aria: string
    warm: string
    cool: string
    hr: string
    shuffle: string
    mains: Record<'endurance' | 'sweet' | 'threshold' | 'vo2' | 'sprint', string>
  }
}>()

type Seg = { min: number; from: number; to: number }
type Workout = { id: keyof typeof props.labels.mains; name: string; hard: boolean; warm: number; cool: number; segs: Seg[] }

const step = (min: number, pct: number): Seg => ({ min, from: pct, to: pct })
const ramp = (min: number, from: number, to: number): Seg => ({ min, from, to })
const repeat = (n: number, work: Seg, rest: Seg, last = false): Seg[] =>
  Array.from({ length: n }, (_, i) => (last && i === n - 1 ? [work] : [work, rest])).flat()

const workouts: Workout[] = [
  {
    id: 'endurance', name: 'Endurance Ride', hard: false, warm: 8, cool: 7,
    segs: [ramp(8, 45, 70), step(10, 70), step(1, 85), step(9, 70), step(1, 85), step(9, 70), step(1, 85), step(9, 70), ramp(7, 65, 40)],
  },
  {
    id: 'sweet', name: 'Sweet Spot 3x12', hard: false, warm: 10, cool: 13,
    segs: [ramp(10, 40, 70), ...repeat(3, step(12, 90), step(5, 55), true), ramp(13, 70, 40)],
  },
  {
    id: 'threshold', name: 'Threshold 2x20', hard: true, warm: 10, cool: 10,
    segs: [ramp(10, 40, 75), step(3, 90), step(3, 55), ...repeat(2, step(20, 100), step(6, 50), true), ramp(10, 65, 40)],
  },
  {
    id: 'vo2', name: 'VO2max 5x4', hard: true, warm: 10, cool: 10,
    segs: [ramp(10, 40, 75), ...repeat(5, step(4, 120), step(4, 50), true), ramp(10, 65, 40)],
  },
  {
    id: 'sprint', name: 'Sprint Intervals 10x30s', hard: true, warm: 12, cool: 10,
    segs: [ramp(12, 40, 75), step(2, 90), step(3, 55), ...repeat(10, step(0.5, 170), step(3.5, 50), true), ramp(10, 65, 40)],
  },
]

const W = 1000
const BASE = 190
const TOP = 12
const gap = 3
const zone = (p: number) => (p <= 55 ? 1 : p <= 75 ? 2 : p <= 90 ? 3 : p <= 105 ? 4 : 5)

// Simulated heart rate (a made-up rider, not measured): target from power, first-order lag, slow drift when hard.
const HR_CURVE: [number, number][] = [[0, 78], [50, 112], [70, 128], [90, 148], [100, 158], [120, 176], [170, 188]]
const hrTarget = (p: number) => {
  for (let i = 1; i < HR_CURVE.length; i++) {
    const [p1, h1] = HR_CURVE[i]
    if (p <= p1) {
      const [p0, h0] = HR_CURVE[i - 1]
      return h0 + ((h1 - h0) * (p - p0)) / (p1 - p0)
    }
  }
  return HR_CURVE[HR_CURVE.length - 1][1]
}
const powerAt = (segs: Seg[], sec: number) => {
  let t = 0
  for (const s of segs) {
    const len = s.min * 60
    if (sec < t + len) return s.from + ((s.to - s.from) * (sec - t)) / len
    t += len
  }
  return segs[segs.length - 1].to
}

function build(w: Workout) {
  const total = w.segs.reduce((s, x) => s + x.min, 0)
  const maxPct = Math.max(...w.segs.flatMap((s) => [s.from, s.to]))
  const scale = Math.min(1.5, (BASE - TOP) / maxPct)
  let t = 0
  const bars = w.segs.map((s, i) => {
    const x0 = (t / total) * W
    t += s.min
    const x1 = (t / total) * W
    const g = Math.min(gap, (x1 - x0) * 0.35)
    const a = x0 + (i ? g / 2 : 0)
    const b = x1 - (i < w.segs.length - 1 ? g / 2 : 0)
    return {
      i,
      zone: zone(Math.max(s.from, s.to)), // a ramp takes the zone of its upper end, as in the app
      points: `${a},${BASE} ${a},${BASE - s.from * scale} ${b},${BASE - s.to * scale} ${b},${BASE}`,
    }
  })
  let hr = ''
  {
    let h = 82
    let drift = 0
    const pts: string[] = []
    const secs = Math.round(total * 60)
    for (let sec = 0; sec <= secs; sec++) {
      const p = powerAt(w.segs, sec)
      const target = hrTarget(p) + drift
      h += (target - h) / (target > h ? 35 : 55)
      drift = Math.min(7, Math.max(0, drift + (p > 80 ? 0.006 : -0.003)))
      if (sec % 6 === 0) {
        const y = BASE - ((h - 70) / (195 - 70)) * (BASE - TOP)
        pts.push(`${((sec / secs) * W).toFixed(1)},${y.toFixed(1)}`)
      }
    }
    hr = pts.join(' ')
  }
  const main = total - w.warm - w.cool
  const pct = (min: number) => `${(min / total) * 100}%`
  return {
    w,
    total,
    bars,
    hr,
    ftpY: BASE - 100 * scale,
    spans: [
      { label: props.labels.warm, left: pct(0), width: pct(w.warm) },
      { label: props.labels.mains[w.id], left: pct(w.warm), width: pct(main) },
      { label: props.labels.cool, left: pct(w.warm + main), width: pct(w.cool) },
    ],
  }
}

// Server render and the first client render draw nothing; the pick happens once the page is in the browser.
const idx = ref<number | null>(null)
onMounted(() => {
  idx.value = Math.floor(Math.random() * workouts.length)
})
const next = () => {
  idx.value = (((idx.value ?? 0) + 1) % workouts.length)
}
const m = computed(() => (idx.value === null ? null : build(workouts[idx.value])))
const meta = computed(() => (m.value ? props.labels.meta.replace('{min}', String(Math.round(m.value.total))) : ''))
const aria = computed(() =>
  m.value ? props.labels.aria.replace('{name}', m.value.w.name).replace('{main}', props.labels.mains[m.value.w.id]) : '',
)
</script>

<template>
  <figure class="zh-profile" :aria-label="aria || undefined">
    <div class="zh-profile-head">
      <span class="zh-profile-name">
        {{ m?.w.name }}
        <button v-if="m" type="button" class="zh-shuffle" :aria-label="labels.shuffle" :title="labels.shuffle" @click="next">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M20 11a8 8 0 0 0-14.3-4.6M4 5v4h4M4 13a8 8 0 0 0 14.3 4.6M20 19v-4h-4" />
          </svg>
        </button>
      </span>
      <span v-if="m?.hr" class="zh-hr-key"><i aria-hidden="true" />{{ labels.hr }}</span>
      <span class="zh-profile-meta">{{ meta }}</span>
    </div>
    <div v-if="m" :key="m.w.id" class="zh-stage">
      <svg class="zh-chart" :viewBox="`0 0 ${W} ${BASE + 10}`" preserveAspectRatio="none" aria-hidden="true">
        <line class="zh-ftp" x1="0" :x2="W" :y1="m.ftpY" :y2="m.ftpY" />
        <polygon
          v-for="s in m.bars"
          :key="s.i"
          class="zh-bar"
          :class="`z${s.zone}`"
          :points="s.points"
          :style="{ animationDelay: `${Math.min(s.i, 14) * 60}ms` }"
        />
        <polyline v-if="m.hr" class="zh-hr" :points="m.hr" pathLength="1" />
        <rect class="zh-done" x="0" :y="BASE + 2" :width="W" height="5" rx="2.5" />
        <line class="zh-head" x1="0" x2="0" y1="6" :y2="BASE + 8" />
      </svg>
      <div class="zh-spans" aria-hidden="true">
        <span v-for="s in m.spans" :key="s.label" :style="{ left: s.left, width: s.width }"><b>{{ s.label }}</b></span>
      </div>
    </div>
    <div v-else class="zh-stage zh-stage-ph" aria-hidden="true" />
  </figure>
</template>
