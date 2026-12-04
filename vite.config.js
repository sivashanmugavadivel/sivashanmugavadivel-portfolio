import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import fs from 'fs'
import path from 'path'
import process from 'process'
import { pathToFileURL } from 'url'
import { Buffer } from 'buffer'

/* ── Auto-scan public/gallery/ subfolders and write src/data/gallery.json ──
   Drop images into public/gallery/<category>/ — no manual JSON editing needed.
   Supported formats: jpg, jpeg, png, webp, avif, gif
*/
function galleryAutoScan() {
  const GALLERY_DIR = path.resolve('public/gallery')
  const OUT_FILE    = path.resolve('src/data/gallery.json')
  const IMG_EXT     = /\.(jpg|jpeg|png|webp|avif|gif)$/i

  function scan() {
    if (!fs.existsSync(GALLERY_DIR)) return

    const entries = []

    // Each subfolder = one category
    const categories = fs.readdirSync(GALLERY_DIR, { withFileTypes: true })
      .filter(d => d.isDirectory())
      .map(d => d.name)

    for (const category of categories) {
      const catDir = path.join(GALLERY_DIR, category)
      const files = fs.readdirSync(catDir).filter(f => IMG_EXT.test(f))

      for (const file of files) {
        const stat = fs.statSync(path.join(catDir, file))
        entries.push({
          filename: file,
          category,
          // caption defaults to filename without extension — user can override manually
          caption: path.basename(file, path.extname(file)).replace(/[-_]/g, ' '),
          date: stat.mtime.toISOString().slice(0, 10),
        })
      }
    }

    // Sort newest first
    entries.sort((a, b) => b.date.localeCompare(a.date))

    fs.writeFileSync(OUT_FILE, JSON.stringify(entries, null, 2))
    console.log(`[gallery] Scanned ${entries.length} images across ${categories.length} categories → gallery.json`)
  }

  return {
    name: 'gallery-auto-scan',
    buildStart() { scan() },
    configureServer(server) {
      scan()
      // Watch gallery dir and all subfolders (depth:1 = one level of subfolders)
      server.watcher.add(GALLERY_DIR)
      // Re-scan on: new image added, image deleted, new folder created, folder deleted
      const rescan = f => { if (f.startsWith(path.resolve(GALLERY_DIR))) scan() }
      server.watcher.on('add',       rescan)
      server.watcher.on('unlink',    rescan)
      server.watcher.on('addDir',    rescan)
      server.watcher.on('unlinkDir', rescan)
    },
  }
}

/* The emergency page reads its settings at build time (.env.local here, repository
   variables in CI). Without them the build still succeeds, so say so in the log rather
   than finding out from a scanned QR code. */
function emergencyConfigCheck() {
  return {
    name: 'emergency-config-check',
    apply: 'build',
    configResolved({ env, logger }) {
      if (!env.VITE_FIREBASE_API_KEY || !env.VITE_FIREBASE_PROJECT_ID) {
        logger.warn('[emergency] No Firebase settings: /emergency will say it isn’t set up yet (see Doc/EMERGENCY_PAGE.md).')
      }
      if (!env.VITE_GOOGLE_MAPS_API_KEY) {
        logger.warn('[emergency] No VITE_GOOGLE_MAPS_API_KEY: "Nearby help" will show Google Maps links only, no map.')
      }
    },
  }
}

/* SIVA AI (src/components/chat) — the Cloudflare Worker only answers requests
   from the live site's origin, so `pnpm dev` sends the chat to /api/siva-ai and
   this proxy forwards it with the site's Origin. Dev server only; builds call
   the Worker directly. */
const SITE_ORIGIN = 'https://sivashanmugavadivel.in'
const SIVA_AI_URL = 'https://siva-ai-backend.sshanmuga71.workers.dev/'

function sivaAiDevProxy(mode) {
  const target = new URL(loadEnv(mode, process.cwd(), 'VITE_').VITE_SIVA_AI_URL || SIVA_AI_URL)
  return {
    '/api/siva-ai': {
      target: target.origin,
      changeOrigin: true,
      rewrite: () => target.pathname,
      configure: (proxy) => {
        proxy.on('proxyReq', (proxyReq) => proxyReq.setHeader('Origin', SITE_ORIGIN))
      },
    },
  }
}

/* Google Photos albums (src/data/googlePhotos.js) — under `pnpm dev` the site
   asks /api/google-photos, and this runs the photos Worker's own code
   (cloudflare/google-photos/worker.js) to answer, so albums load locally
   before the Worker is deployed and Worker edits can be tried without one.
   Restart the dev server after editing the Worker; the module is loaded once.
   The file is imported only when the route is first hit, so a checkout without
   cloudflare/ still builds and serves — the route just answers 502. */
const PHOTOS_WORKER = path.resolve('cloudflare/google-photos/worker.js')

function googlePhotosDevApi() {
  let worker
  return {
    name: 'google-photos-dev-api',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/api/google-photos', async (req, res) => {
        try {
          worker ??= (await import(pathToFileURL(PHOTOS_WORKER).href)).default
          const search = new URL(req.url, 'http://localhost').search
          const out = await worker.fetch(
            new Request(`http://localhost/${search}`, { headers: { Origin: 'http://localhost' } }),
            {},
            { waitUntil: () => {} },
          )
          res.statusCode = out.status
          res.setHeader('Content-Type', out.headers.get('Content-Type') || 'application/json')
          res.end(Buffer.from(await out.arrayBuffer()))
        } catch (err) {
          res.statusCode = 502
          res.setHeader('Content-Type', 'application/json')
          res.end(JSON.stringify({ error: `Photos dev API: ${err.message}` }))
        }
      })
    },
  }
}

export default defineConfig(({ mode }) => ({
  plugins: [react(), galleryAutoScan(), emergencyConfigCheck(), googlePhotosDevApi()],
  base: '/',
  server: {
    proxy: sivaAiDevProxy(mode),
  },
  build: {
    rolldownOptions: {
      /* emergency.html is the QR / NFC landing page: its own entry, so it loads
         only the emergency module. GitHub Pages serves it at /emergency. */
      input: {
        main: path.resolve('index.html'),
        emergency: path.resolve('emergency.html'),
      },
    },
  },
}))
