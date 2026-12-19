import DefaultTheme from 'vitepress/theme'
import type { Theme } from 'vitepress'
import Shot from './components/Shot.vue'
import Z from './components/Z.vue'
import Zones from './components/Zones.vue'
import './custom.css'

export default {
  extends: DefaultTheme,
  enhanceApp({ app }) {
    // <Shot name="ride" alt="…" />: a screenshot pair from public/img (dark and light), the page shows its own theme
    app.component('Shot', Shot)
    // <Z n="4" />: a zone tag in the zone's fixed colour; <Zones />: the logo's stepped blocks
    app.component('Z', Z)
    app.component('Zones', Zones)
  },
} satisfies Theme
