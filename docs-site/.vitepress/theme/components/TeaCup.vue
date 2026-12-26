<script setup lang="ts">
// A mug of tea with a teabag tag and the zwoTrainer logo (stepped zone blocks) on it, as inline SVG (about 1.5 KB, no
// image to load). Steam rises slowly (CSS only). The logo blocks use the app's five zone colours, as the real icon does.
const zones = ['var(--z1)', 'var(--z2)', 'var(--z3)', 'var(--z4)', 'var(--z5)']
const size = 5
const step = 6.5
const left = 78
const bottom = 117
</script>

<template>
  <svg class="zh-tea" viewBox="30 0 160 150" aria-hidden="true" focusable="false">
    <path class="steam s1" d="M82 42 C72 32 92 24 82 12" />
    <path class="steam s2" d="M102 42 C92 30 114 22 102 8" />
    <path class="steam s3" d="M122 42 C112 34 132 26 122 16" />
    <path class="line" d="M52 60 H144 V110 Q144 130 124 130 H72 Q52 130 52 110 Z" />
    <path class="line handle" d="M144 72 H156 Q176 72 176 92 Q176 112 154 112 H144" />
    <ellipse class="line" cx="98" cy="60" rx="46" ry="7" />
    <ellipse class="tea" cx="98" cy="61" rx="41" ry="4.8" />
    <path class="string" d="M116 61 C122 52 128 52 132 60 L132 86" />
    <rect class="tag" x="124" y="86" width="16" height="12" rx="2" />
    <g class="logo">
      <template v-for="(c, col) in zones" :key="col">
        <rect
          v-for="row in col + 1"
          :key="row"
          :x="left + col * step"
          :y="bottom - row * step + (step - size)"
          :width="size"
          :height="size"
          rx="1.6"
          :style="{ fill: c }"
        />
      </template>
    </g>
  </svg>
</template>

<style>
:root { --zt-tea: #8a4b1f; }
.dark { --zt-tea: #c9823f; }
.zh-tea { display: block; width: clamp(110px, 14vw, 160px); height: auto; overflow: visible; flex: none; }
.zh-tea .line, .zh-tea .tag { stroke: var(--vp-c-text-1); stroke-width: 2.5; stroke-linejoin: round; stroke-linecap: round; }
.zh-tea .line { fill: var(--vp-c-bg); }
.zh-tea .handle { fill: none; }
.zh-tea .tea { fill: var(--zt-tea); }
.zh-tea .string { fill: none; stroke: var(--vp-c-text-2); stroke-width: 1.6; stroke-linecap: round; }
.zh-tea .tag { fill: var(--vp-c-brand-1); stroke-width: 2; }
.zh-tea .steam { fill: none; stroke: var(--vp-c-text-3); stroke-width: 2.5; stroke-linecap: round; opacity: .55; }
@media (prefers-reduced-motion: no-preference) {
  .zh-tea .steam { animation: zh-steam 4.2s ease-in-out infinite; }
  .zh-tea .s2 { animation-delay: -1.4s; }
  .zh-tea .s3 { animation-delay: -2.8s; }
  @keyframes zh-steam { 0% { opacity: 0; transform: translateY(8px); } 35% { opacity: .6; } 100% { opacity: 0; transform: translateY(-10px); } }
}
</style>
