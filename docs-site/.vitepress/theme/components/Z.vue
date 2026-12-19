<script setup lang="ts">
// A zone tag like the app's .ztag: black text on the zone's fixed fill. n = 1…5, or "free".
const props = defineProps<{ n: string | number }>()
const cls = String(props.n) === 'free' ? 'zf' : `z${props.n}`
const label = String(props.n) === 'free' ? 'Free' : `Z${props.n}`
</script>

<template><span class="zt" :class="cls"><slot>{{ label }}</slot></span></template>
