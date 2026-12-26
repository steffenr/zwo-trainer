<script setup lang="ts">
// A page's `lang:` front matter (de/index.md, fr/index.md, the German legal pages) is written into <html lang> by the
// build (config.mts transformHtml). VitePress resets it to the site language in the browser, so set it again here,
// after VitePress has done its own update, on load and after every navigation.
import { onMounted, watch } from 'vue'
import { useData } from 'vitepress'

const { frontmatter, lang } = useData()
const apply = () => {
  const fm = frontmatter.value?.lang
  document.documentElement.lang = typeof fm === 'string' ? fm : lang.value
}
onMounted(() => {
  apply()
  setTimeout(apply, 0)
  watch([frontmatter, lang], () => setTimeout(apply, 0), { flush: 'post' })
})
</script>

<template><span hidden /></template>
