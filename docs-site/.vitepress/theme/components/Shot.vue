<script setup lang="ts">
import { withBase } from 'vitepress'
// Screenshots: public/img/<name>-dark.webp and -light.webp, written by scripts/shots/run.mjs.
// Use <Shot name="ride" alt="…" />; the page shows the one matching its theme.
const props = withDefaults(defineProps<{
  name: string
  alt: string
  caption?: string
  card?: boolean
  wide?: boolean
  bar?: boolean
}>(), { bar: true })
const src = (theme: 'dark' | 'light') => withBase(`/img/${props.name}-${theme}.webp`)
</script>

<template>
  <figure class="shot" :class="{ card, wide }">
    <div class="frame">
      <div v-if="bar && !card" class="bar" aria-hidden="true"><i /><i /><i /></div>
      <img class="d" :src="src('dark')" :alt="alt" loading="lazy" decoding="async">
      <img class="l" :src="src('light')" :alt="alt" loading="lazy" decoding="async">
    </div>
    <figcaption v-if="caption">{{ caption }}</figcaption>
  </figure>
</template>
