<script setup lang="ts">
// Screenshots are the website's own (site/img/<name>-dark.webp and -light.webp, scripted in scripts/shots/),
// published at /zwo-trainer/img/. The docs never keep copies.
const props = withDefaults(defineProps<{
  name: string
  alt: string
  caption?: string
  card?: boolean
  wide?: boolean
  bar?: boolean
}>(), { bar: true })
const src = (theme: 'dark' | 'light') => `/zwo-trainer/img/${props.name}-${theme}.webp`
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
