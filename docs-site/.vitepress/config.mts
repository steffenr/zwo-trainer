import { readFileSync } from 'node:fs'
import { defineConfig } from 'vitepress'
import { withMermaid } from 'vitepress-plugin-mermaid'

// This is the whole website, published at https://zwotrainer.cc/ on netcup webhosting (pages.yml builds and uploads it).
// Screenshots (public/img/<name>-{dark,light}.webp) are written by scripts/shots/run.mjs; the fonts are vendored
// in .vitepress/theme/fonts/, so the site loads nothing from another host.

// The app version for the installer file names on the download and install pages. Cargo.toml is its
// single source of truth (scripts/sync-version.mjs). Filling it in before markdown renders keeps the
// pre-rendered HTML and the client-side page chunks in step: patching only the built HTML left the
// placeholder in the chunk that VitePress renders on in-site navigation.
const version = readFileSync(new URL('../../src-tauri/Cargo.toml', import.meta.url), 'utf8').match(
  /^\[package\][\s\S]*?^version = "([^"]+)"/m,
)?.[1]
if (!version) throw new Error('no [package] version in src-tauri/Cargo.toml')

export default withMermaid(
  defineConfig({
    title: 'zwoTrainer',
    titleTemplate: ':title · zwoTrainer',
    description:
      'Documentation for zwoTrainer: ride Zwift .zwo workouts on a Bluetooth smart trainer in ERG mode, build plans and workouts offline, record FIT files.',
    lang: 'en',
    // A page's `lang:` front matter (the German and French home pages, the German legal pages) goes into <html lang>.
    transformHtml(code, _id, ctx) {
      const lang = ctx.pageData.frontmatter?.lang
      return typeof lang === 'string' ? code.replace(/<html lang="[^"]*"/, `<html lang="${lang}"`) : code
    },
    base: '/',
    cleanUrls: true,
    lastUpdated: true,
    appearance: true,
    head: [
      ['link', { rel: 'icon', href: '/icon.svg', type: 'image/svg+xml' }],
      ['meta', { name: 'theme-color', content: '#007690' }],
    ],
    themeConfig: {
      logo: { src: '/icon.svg', alt: '' },
      siteTitle: 'zwo<b>Trainer</b>',
      nav: [
        { text: 'Features', link: '/features' },
        { text: 'Get started', link: '/getting-started/install', activeMatch: '/getting-started/' },
        { text: 'Guide', link: '/guide/app-tour', activeMatch: '/guide/' },
        { text: 'How it works', link: '/how-it-works/erg', activeMatch: '/how-it-works/' },
        { text: 'Devices & services', link: '/connections/devices', activeMatch: '/connections/' },
        { text: 'Help', link: '/help/troubleshooting', activeMatch: '/help/' },
        { text: 'Download', link: '/download' },
        {
          text: 'More',
          items: [
            { text: 'Reference', items: [
              { text: 'Keyboard shortcuts', link: '/reference/keyboard' },
              { text: 'ZWO files', link: '/reference/zwo-format' },
              { text: 'Your data', link: '/reference/data' },
            ] },
            { text: 'Project', items: [
              { text: 'Development', link: '/development/' },
              { text: 'Thanks', link: '/about/thanks' },
            ] },
            { text: 'Legal', items: [
              { text: 'Legal notice (Impressum)', link: '/legal-notice' },
              { text: 'Privacy', link: '/privacy' },
              { text: 'Terms of use', link: '/terms' },
            ] },
          ],
        },
      ],
      sidebar: {
        '/development/': [
          {
            text: 'Development',
            items: [
              { text: 'Build from source', link: '/development/' },
              { text: 'Architecture', link: '/development/architecture' },
              { text: 'Testing and checks', link: '/development/testing' },
              { text: 'Screenshots and website', link: '/development/screenshots' },
              { text: 'Writing these docs', link: '/development/docs' },
              { text: 'Releasing', link: '/development/releasing' },
            ],
          },
          {
            text: 'Generator internals',
            items: [
              { text: 'Workout builder', link: '/development/workout-builder' },
              { text: 'Plan builder', link: '/development/plan-builder' },
            ],
          },
          { text: 'Back to the user guide', link: '/' },
        ],
        '/': [
          {
            text: 'Getting started',
            items: [
              { text: 'Install', link: '/getting-started/install' },
              { text: 'Your first ride', link: '/getting-started/first-ride' },
              { text: 'The workouts folder', link: '/getting-started/library' },
            ],
          },
          {
            text: 'Using zwoTrainer',
            items: [
              { text: 'A tour of the app', link: '/guide/app-tour' },
              { text: 'Follow a plan', link: '/guide/plans' },
              { text: 'Create a plan', link: '/guide/plan-builder' },
              { text: 'Workout library', link: '/guide/workouts' },
              { text: 'Create a workout', link: '/guide/workout-builder' },
              { text: 'FTP tests', link: '/guide/ftp-tests' },
              { text: 'Riding a workout', link: '/guide/riding' },
              { text: 'Compact view', link: '/guide/compact-view' },
              { text: 'Ride history', link: '/guide/history' },
              { text: 'Riders', link: '/guide/riders' },
              { text: 'Settings', link: '/guide/settings' },
            ],
          },
          {
            text: 'How it works',
            items: [
              { text: 'ERG and trainer control', link: '/how-it-works/erg' },
              { text: 'Zones, intensity and TSS', link: '/how-it-works/zones' },
              { text: 'How FTP is measured', link: '/how-it-works/ftp-evaluation' },
              { text: 'Virtual shifting', link: '/how-it-works/virtual-shifting' },
              { text: 'Recording and FIT files', link: '/how-it-works/recording' },
              { text: 'How plans are generated', link: '/how-it-works/plan-generator' },
              { text: 'How workouts are generated', link: '/how-it-works/workout-generator' },
              { text: 'Profile sync', link: '/how-it-works/sync' },
              { text: 'Updates', link: '/how-it-works/updates' },
            ],
          },
          {
            text: 'Devices & services',
            items: [
              { text: 'Trainers, power, heart rate', link: '/connections/devices' },
              { text: 'Controllers', link: '/connections/controllers' },
              { text: 'Garmin Connect', link: '/connections/garmin' },
              { text: 'Strava', link: '/connections/strava' },
              { text: 'Intervals.icu and COROS', link: '/connections/intervals-coros' },
              { text: 'AI assistants (MCP)', link: '/connections/mcp' },
            ],
          },
          {
            text: 'Reference',
            items: [
              { text: 'Keyboard shortcuts', link: '/reference/keyboard' },
              { text: 'ZWO files', link: '/reference/zwo-format' },
              { text: 'Your data', link: '/reference/data' },
            ],
          },
          {
            text: 'Help',
            items: [
              { text: 'Troubleshooting', link: '/help/troubleshooting' },
              { text: 'FAQ', link: '/help/faq' },
              { text: 'Pitfalls', link: '/help/pitfalls' },
              { text: 'Glossary', link: '/help/glossary' },
            ],
          },
          {
            text: 'Project',
            collapsed: true,
            items: [
              { text: 'Development', link: '/development/' },
              { text: 'Thanks', link: '/about/thanks' },
            ],
          },
        ],
      },
      outline: { level: [2, 3], label: 'On this page' },
      socialLinks: [
        { icon: 'github', link: 'https://github.com/steffenr/zwo-trainer' },
        {
          icon: {
            svg: '<svg viewBox="0 0 32 32" xmlns="http://www.w3.org/2000/svg"><title>Buy me a coffee</title><path d="M9.197 0l-1.619 3.735h-2.407v3.359h0.921l0.943 5.975h-1.473l1.948 10.973 1.249-0.015 1.256 7.973h11.891l0.083-0.531 1.172-7.443 1.188 0.015 1.943-10.973h-1.407l0.937-5.975h1.011v-3.359h-2.557l-1.625-3.735zM9.901 1.073h12.057l1.025 2.375h-14.115zM6.235 4.803h19.525v1.228h-19.525zM6.839 14.136h18.183l-1.568 8.823-7.536-0.079-7.511 0.079z"/></svg>',
          },
          link: 'https://buymeacoffee.com/steffenr',
          ariaLabel: 'Buy me a coffee',
        },
      ],
      search: { provider: 'local' },
      editLink: {
        pattern: 'https://github.com/steffenr/zwo-trainer/edit/develop/docs-site/:path',
        text: 'Suggest a change on GitHub',
      },
      docFooter: { prev: 'Previous', next: 'Next' },
      footer: {
        message:
          'Free and open source under the <a href="https://github.com/steffenr/zwo-trainer/blob/develop/LICENSE">MIT License</a>. Zwift, Garmin, Strava, Intervals.icu and COROS are trademarks of their owners; zwoTrainer isn\'t affiliated with them.',
        copyright: '© 2026 SteffenR',
      },
    },
    markdown: {
      theme: { light: 'github-light', dark: 'github-dark' },
      // <version> (or &lt;version&gt; in raw HTML) in the source becomes the app version.
      config: (md) => {
        md.core.ruler.before('normalize', 'app-version', (state) => {
          state.src = state.src.replaceAll('&lt;version&gt;', version).replaceAll('<version>', version)
        })
      },
    },
    // Diagram colours come from custom.css, so both themes match the app.
    mermaid: {
      // A system font is available at once, so Mermaid measures labels with the font it draws them in
      // (Archivo loads later and would leave clipped labels).
      fontFamily: 'ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
      flowchart: { padding: 14, curve: 'basis' },
    },
    vite: {
      // Mermaid pulls in CommonJS-only packages; pre-bundling them keeps the dev server working.
      optimizeDeps: { include: ['mermaid'] },
      // Mermaid ships as one large chunk, loaded only on pages with a diagram.
      build: { chunkSizeWarningLimit: 2500 },
    },
  }),
)
