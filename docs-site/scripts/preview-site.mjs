// Serve the website and the built docs the way GitHub Pages publishes them:
//   /zwo-trainer/        → ../site/
//   /zwo-trainer/docs/   → .vitepress/dist/ (run `npm run build` first)
// Usage: npm run preview:site [-- --port 4173]
import { createServer } from 'node:http'
import { createReadStream, existsSync, statSync } from 'node:fs'
import { extname, join, normalize, resolve } from 'node:path'

const here = resolve(import.meta.dirname, '..')
const SITE = resolve(here, '../site')
const DOCS = resolve(here, '.vitepress/dist')
const i = process.argv.indexOf('--port')
const PORT = Number(i > 0 ? process.argv[i + 1] : 4173)
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml',
  '.webp': 'image/webp', '.png': 'image/png', '.woff2': 'font/woff2', '.json': 'application/json', '.ico': 'image/x-icon',
}

if (!existsSync(DOCS)) {
  console.error('No docs build found: run `npm run build` first.')
  process.exit(1)
}

/** Resolve a URL path inside root, the way Pages does: clean URLs, index.html for folders. */
function find(root, rel) {
  const base = normalize(join(root, rel))
  if (!base.startsWith(root)) return null
  for (const f of [base, `${base}.html`, join(base, 'index.html')]) {
    if (existsSync(f) && statSync(f).isFile()) return f
  }
  return null
}

createServer((req, res) => {
  const path = decodeURIComponent(new URL(req.url, 'http://x').pathname)
  if (path === '/') { res.writeHead(302, { Location: '/zwo-trainer/' }); return res.end() }
  let file = null
  if (path.startsWith('/zwo-trainer/docs/') || path === '/zwo-trainer/docs') file = find(DOCS, path.slice('/zwo-trainer/docs'.length))
  else if (path.startsWith('/zwo-trainer/')) file = find(SITE, path.slice('/zwo-trainer'.length))
  if (!file) {
    res.writeHead(404, { 'Content-Type': 'text/html' })
    const nf = join(DOCS, '404.html')
    return existsSync(nf) && path.startsWith('/zwo-trainer/docs') ? createReadStream(nf).pipe(res) : res.end('Not found')
  }
  res.writeHead(200, { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream' })
  createReadStream(file).pipe(res)
}).listen(PORT, () => console.log(`Website: http://localhost:${PORT}/zwo-trainer/\nDocs:    http://localhost:${PORT}/zwo-trainer/docs/`))
