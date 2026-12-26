<script setup lang="ts">
// The home page in English, German and French: <HomePage lang="en" /> in index.md, de/index.md, fr/index.md.
// All text comes from ../home-i18n/<lang>.json (same keys in each); layout and links live here once.
// Messages may use `code` and **bold**; they are escaped first, then those two marks become tags.
import { onMounted, ref } from 'vue'
import { withBase } from 'vitepress'
import WorkoutHero from './WorkoutHero.vue'
import Shot from './Shot.vue'
import TeaCup from './TeaCup.vue'
import en from '../home-i18n/en.json'
import de from '../home-i18n/de.json'
import fr from '../home-i18n/fr.json'

type Lang = 'en' | 'de' | 'fr'
const props = defineProps<{ lang: Lang }>()
const all = { en, de, fr }
const m = all[props.lang]

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const rich = (s: string, bold = 'b') =>
  esc(s)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, bold === 'hl' ? '<span class="hl">$1</span>' : '<b>$1</b>')
const h = (path: string) => withBase(path)

const languages = [
  { code: 'en', label: 'English', href: '/' },
  { code: 'de', label: 'Deutsch', href: '/de/' },
  { code: 'fr', label: 'Français', href: '/fr/' },
]
// Legal pages: German readers get the German ones, everyone else the English ones (the French site has none).
const legal =
  props.lang === 'de'
    ? [
        { t: 'Impressum', href: '/de/impressum' },
        { t: 'Datenschutz', href: '/de/datenschutz' },
        { t: 'Nutzungsbedingungen', href: '/de/nutzungsbedingungen' },
      ]
    : [
        { t: 'Legal notice (Impressum)', href: '/legal-notice' },
        { t: 'Privacy', href: '/privacy' },
        { t: 'Terms of use', href: '/terms' },
      ]
const docs = [
  { t: 'Guide', href: '/guide/app-tour' },
  { t: 'How it works', href: '/how-it-works/erg' },
  { t: 'Devices & services', href: '/connections/devices' },
  { t: 'Reference', href: '/reference/keyboard' },
  { t: 'Troubleshooting', href: '/help/troubleshooting' },
  { t: 'FAQ', href: '/help/faq' },
  { t: 'Development', href: '/development/' },
]
const alsoLinks = ['/connections/devices', '/guide/riders', '/connections/garmin', '/getting-started/first-ride']
const startLinks = ['/getting-started/library', '/features', '/getting-started/first-ride']
const dl = 'M12 4v12M7 11l5 5 5-5M5 20h14'

// Detail view: a click (or Enter/Space) on a screenshot opens the same image, larger, in a native <dialog>.
// No library and nothing extra to download: the file is already loaded, and the dialog shows it up to its full size.
const root = ref<HTMLElement | null>(null)
const dlg = ref<HTMLDialogElement | null>(null)
const zoomSrc = ref('')
const zoomAlt = ref('')
let opener: HTMLElement | null = null
const open = (frame: HTMLElement) => {
  const imgs = [...frame.querySelectorAll('img')] as HTMLImageElement[]
  const img = imgs.find((i) => getComputedStyle(i).display !== 'none') ?? imgs[0] // the one for the current theme
  if (!img || !dlg.value) return
  opener = frame
  zoomSrc.value = img.currentSrc || img.src
  zoomAlt.value = img.alt
  dlg.value.showModal()
}
const closed = () => opener?.focus()
onMounted(() => {
  root.value?.querySelectorAll<HTMLElement>('.shot .frame').forEach((f) => {
    f.tabIndex = 0
    f.setAttribute('role', 'button')
    f.setAttribute('aria-label', m.zoom.open)
    f.addEventListener('click', () => open(f))
    f.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault()
        open(f)
      }
    })
  })
})
</script>

<template>
  <div ref="root" class="zt-home zh-home" :lang="lang">
    <dialog ref="dlg" class="zh-zoom" @click="dlg?.close()" @close="closed">
      <img v-if="zoomSrc" :src="zoomSrc" :alt="zoomAlt" />
      <button type="button" class="zh-zoom-x" :aria-label="m.zoom.close" @click.stop="dlg?.close()">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
      </button>
    </dialog>
    <nav class="zh-lang" :aria-label="m.langLabel">
      <a
        v-for="l in languages"
        :key="l.code"
        :href="h(l.href)"
        :lang="l.code"
        :hreflang="l.code"
        :aria-current="l.code === lang ? 'true' : undefined"
        >{{ l.label }}</a
      >
    </nav>

    <section class="zh-hero">
      <h1 v-html="rich(m.hero.h1, 'hl')" />
      <div class="zh-hero-row">
        <p class="lead">{{ m.hero.lead }}</p>
        <div class="cta">
          <a class="zt-btn primary" :href="h('/download')"
            ><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path :d="dl" /></svg> {{ m.hero.download }}</a
          >
          <a class="zt-btn" href="#ride">{{ m.hero.seeRide }}</a>
        </div>
      </div>
      <WorkoutHero :labels="m.profile" />
    </section>

    <ul class="zh-facts" :aria-label="m.factsLabel">
      <li v-for="f in m.facts" :key="f" v-html="rich(f)" />
      <li><b>English · Deutsch · Français</b></li>
    </ul>

    <section id="ride" class="zh-sec zh-ride">
      <h2>{{ m.ride.h2 }}</h2>
      <p class="lead">{{ m.ride.lead }}</p>
      <Shot name="ride" :bar="false" :alt="m.ride.alt" />
      <div class="zh-three">
        <div v-for="i in m.ride.items" :key="i.h"><h3>{{ i.h }}</h3><p>{{ i.p }}</p></div>
      </div>
      <a class="zh-more" :href="h('/guide/riding')">{{ m.ride.more1 }}</a><a class="zh-more" :href="h('/how-it-works/erg')">{{ m.ride.more2 }}</a>
    </section>

    <section class="zt-support zh-support zh-support-mid">
      <TeaCup />
      <div>
        <h2>{{ m.support.h2 }}</h2>
        <p>{{ m.support.p }}</p>
        <p class="zh-via">{{ m.support.via }}</p>
      </div>
      <div class="cta">
        <a class="zt-btn primary" href="https://buymeacoffee.com/steffenr" rel="noopener"><span class="zh-cup" aria-hidden="true">🍵</span> {{ m.support.coffee }}</a>
        <a class="zt-btn" href="https://github.com/steffenr/zwo-trainer" rel="noopener"><span class="zh-star" aria-hidden="true">★</span> {{ m.support.star }}</a>
      </div>
    </section>

    <section class="zh-sec">
      <h2>{{ m.build.h2 }}</h2>
      <p class="lead" v-html="rich(m.build.lead)" />

      <div class="zh-row">
        <div class="zh-copy">
          <h3>{{ m.build.plan.h }}</h3>
          <p>{{ m.build.plan.p }}</p>
          <a class="zh-more" :href="h('/guide/plan-builder')">{{ m.build.plan.link }}</a>
        </div>
        <Shot name="planner" :bar="false" :alt="m.build.plan.alt" />
      </div>

      <div class="zh-row flip">
        <div class="zh-copy">
          <h3>{{ m.build.workout.h }}</h3>
          <p v-html="rich(m.build.workout.p)" />
          <a class="zh-more" :href="h('/guide/workout-builder')">{{ m.build.workout.link }}</a>
        </div>
        <Shot name="builder" :bar="false" :alt="m.build.workout.alt" />
      </div>

      <div class="zh-row">
        <div class="zh-copy">
          <h3>{{ m.build.ai.h }}</h3>
          <p>{{ m.build.ai.p }}</p>
          <a class="zh-more" :href="h('/connections/mcp')">{{ m.build.ai.link }}</a>
        </div>
        <div class="zh-stack">
          <Shot name="settings-ai" :bar="false" :alt="m.build.ai.alt2" />
          <Shot name="home-ai" :bar="false" :alt="m.build.ai.alt" />
        </div>
      </div>
    </section>

    <section class="zh-sec">
      <h2>{{ m.around.h2 }}</h2>
      <p class="lead">{{ m.around.lead }}</p>

      <div class="zh-row flip">
        <div class="zh-copy">
          <h3>{{ m.around.folder.h }}</h3>
          <p v-html="rich(m.around.folder.p)" />
          <a class="zh-more" :href="h('/getting-started/library')">{{ m.around.folder.link }}</a>
        </div>
        <div class="zh-crop"><Shot name="home" :bar="false" :alt="m.around.folder.alt" /></div>
      </div>

      <div class="zh-row">
        <div class="zh-copy">
          <h3>{{ m.around.compact.h }}</h3>
          <p>{{ m.around.compact.p }}</p>
          <a class="zh-more" :href="h('/guide/compact-view')">{{ m.around.compact.link }}</a>
        </div>
        <Shot name="compact" :bar="false" :alt="m.around.compact.alt" />
      </div>

      <div class="zh-row flip">
        <div class="zh-copy">
          <h3>{{ m.around.ftp.h }}</h3>
          <p>{{ m.around.ftp.p }}</p>
          <a class="zh-more" :href="h('/guide/ftp-tests')">{{ m.around.ftp.link1 }}</a><a class="zh-more" :href="h('/how-it-works/ftp-evaluation')">{{ m.around.ftp.link2 }}</a>
        </div>
        <Shot name="test-20min" :bar="false" :alt="m.around.ftp.alt" />
      </div>
    </section>

    <section class="zh-sec">
      <h2>{{ m.also.h2 }}</h2>
      <ul class="zh-list">
        <li v-for="(i, n) in m.also.items" :key="i.t">
          <b>{{ i.t }}</b><span>{{ i.p }} <a :href="h(alsoLinks[n])">{{ i.link }}</a></span>
        </li>
      </ul>
    </section>

    <section id="compare" class="zh-sec">
      <h2>{{ m.fit.h2 }}</h2>
      <p class="lead">{{ m.fit.lead }}</p>
      <div class="zh-fit">
        <div>
          <h3>{{ m.fit.getH }}</h3>
          <ul><li v-for="g in m.fit.get" :key="g" v-html="rich(g)" /></ul>
        </div>
        <div class="no">
          <h3>{{ m.fit.leaveH }}</h3>
          <ul><li v-for="g in m.fit.leave" :key="g">{{ g }}</li></ul>
          <a class="zh-more" :href="h('/help/faq')">{{ m.fit.faq }}</a>
        </div>
      </div>
    </section>

    <section class="zh-sec">
      <h2>{{ m.start.h2 }}</h2>
      <div class="zh-start">
        <a v-for="(i, n) in m.start.items" :key="i.t" :href="h(startLinks[n])"><strong>{{ i.t }}</strong><span>{{ i.p }}</span><em>{{ i.go }}</em></a>
      </div>
    </section>

    <section class="zh-end">
      <div>
        <h2>{{ m.end.h2 }}</h2>
        <p>{{ m.end.p }}</p>
      </div>
      <div class="cta">
        <a class="zt-btn primary" :href="h('/download')"
          ><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path :d="dl" /></svg> {{ m.end.download }}</a
        >
        <a class="zt-btn" :href="h('/getting-started/install')">{{ m.end.install }}</a>
      </div>
    </section>

    <section class="zt-support zh-support">
      <TeaCup />
      <div>
        <h2>{{ m.support.h2 }}</h2>
        <p>{{ m.support.p }}</p>
        <p class="zh-via">{{ m.support.via }}</p>
      </div>
      <div class="cta">
        <a class="zt-btn primary" href="https://buymeacoffee.com/steffenr" rel="noopener"><span class="zh-cup" aria-hidden="true">🍵</span> {{ m.support.coffee }}</a>
        <a class="zt-btn" href="https://github.com/steffenr/zwo-trainer" rel="noopener"><span class="zh-star" aria-hidden="true">★</span> {{ m.support.star }}</a>
      </div>
    </section>

    <nav class="zh-docs" :aria-label="m.docs.label">
      <ul>
        <li v-for="d in docs" :key="d.href"><a :href="h(d.href)">{{ d.t }}</a></li>
      </ul>
      <p v-if="lang !== 'en'" class="zh-note">{{ m.docs.note }}</p>
    </nav>
    <ul class="zh-legal">
      <li v-for="l in legal" :key="l.href"><a :href="h(l.href)">{{ l.t }}</a></li>
    </ul>
  </div>
</template>
