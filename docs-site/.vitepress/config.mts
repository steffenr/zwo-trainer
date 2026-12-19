import { createReadStream, existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { defineConfig } from 'vitepress'
import { withMermaid } from 'vitepress-plugin-mermaid'

// The docs are published next to the website: site/ is the Pages root (https://steffenr.github.io/zwo-trainer/)
// and pages.yml copies this build into site/docs/. Screenshots are not copied into the docs: they are the
// website's own site/img/*.webp (scripted in scripts/shots/), served at /zwo-trainer/img/. In `npm run dev`
// the plugin below serves that folder under the same address.

const SITE = resolve(__dirname, '../../site')
const IMG = '/zwo-trainer/img/'

const siteImages = {
  name: 'zwo-site-images',
  configureServer(server) {
    server.middlewares.use((req, res, next) => {
      const url = (req.url ?? '').split('?')[0]
      if (!url.startsWith(IMG)) return next()
      const file = join(SITE, 'img', decodeURIComponent(url.slice(IMG.length)))
      if (!file.startsWith(join(SITE, 'img')) || !existsSync(file)) return next()
      res.setHeader('Content-Type', 'image/webp')
      createReadStream(file).pipe(res)
    })
  },
}

export default withMermaid(
  defineConfig({
    title: 'zwoTrainer',
    titleTemplate: ':title · zwoTrainer docs',
    description:
      'Documentation for zwoTrainer: ride Zwift .zwo workouts on a Bluetooth smart trainer in ERG mode, build plans and workouts offline, record FIT files.',
    lang: 'en',
    base: '/zwo-trainer/docs/',
    cleanUrls: true,
    lastUpdated: true,
    appearance: true,
    head: [
      ['link', { rel: 'icon', href: '/zwo-trainer/docs/icon.svg', type: 'image/svg+xml' }],
      ['meta', { name: 'theme-color', content: '#007690' }],
    ],
    themeConfig: {
      logo: { src: '/icon.svg', alt: '' },
      siteTitle: 'zwo<b>Trainer</b> <span class="docs-tag">docs</span>',
      nav: [
        { text: 'Get started', link: '/getting-started/install', activeMatch: '/getting-started/' },
        { text: 'Guide', link: '/guide/app-tour', activeMatch: '/guide/' },
        { text: 'How it works', link: '/how-it-works/erg', activeMatch: '/how-it-works/' },
        { text: 'Devices & services', link: '/connections/devices', activeMatch: '/connections/' },
        { text: 'Help', link: '/help/troubleshooting', activeMatch: '/help/' },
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
              { text: 'Website', link: 'https://steffenr.github.io/zwo-trainer/' },
              { text: 'Download', link: 'https://steffenr.github.io/zwo-trainer/download.html' },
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
          { text: 'Back to the user docs', link: '/' },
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
    },
    // Diagram colours come from custom.css, so both themes match the app.
    mermaid: {
      // A system font is available at once, so Mermaid measures labels with the font it draws them in
      // (Archivo loads later and would leave clipped labels).
      fontFamily: 'ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
      flowchart: { padding: 14, curve: 'basis' },
    },
    vite: {
      plugins: [siteImages],
      // Mermaid pulls in CommonJS-only packages; pre-bundling them keeps the dev server working.
      optimizeDeps: { include: ['mermaid'] },
      // Mermaid ships as one large chunk, loaded only on pages with a diagram.
      build: { chunkSizeWarningLimit: 2500 },
      // The fonts come from the website (site/fonts/), outside this folder.
      server: { fs: { allow: ['..'] } },
    },
  }),
)
