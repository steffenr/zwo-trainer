import { h } from 'vue'
import DefaultTheme from 'vitepress/theme'
import type { Theme } from 'vitepress'
import Shot from './components/Shot.vue'
import Z from './components/Z.vue'
import Zones from './components/Zones.vue'
import HomePage from './components/HomePage.vue'
import LangSync from './components/LangSync.vue'
import { setupMermaidZoom } from './mermaid-zoom'
import './custom.css'
import './home.css'

export default {
  extends: DefaultTheme,
  // LangSync keeps <html lang> at a page's `lang:` front matter (German and French home pages, German legal pages)
  Layout: () => h(DefaultTheme.Layout, null, { 'layout-bottom': () => h(LangSync) }),
  enhanceApp({ app }) {
    // <Shot name="ride" alt="…" />: a screenshot pair from public/img (dark and light), the page shows its own theme
    app.component('Shot', Shot)
    // <Z n="4" />: a zone tag in the zone's fixed colour; <Zones />: the logo's stepped blocks
    app.component('Z', Z)
    app.component('Zones', Zones)
    // <HomePage lang="en|de|fr" />: the home page, text from home-i18n/<lang>.json
    app.component('HomePage', HomePage)
    // Mermaid diagrams open in a zoomable, pannable full-screen view.
    setupMermaidZoom()
  },
} satisfies Theme
