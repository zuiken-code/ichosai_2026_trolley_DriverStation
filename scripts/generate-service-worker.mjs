import { readFile, writeFile } from 'node:fs/promises'

const indexHtml = await readFile(new URL('../dist/index.html', import.meta.url), 'utf8')
const assetUrls = [...indexHtml.matchAll(/(?:src|href)="([^"]+)"/g)]
  .map((match) => match[1])
  .filter((url) => !url.startsWith('http'))

const basePath = new URL(assetUrls[0], 'https://driverstation.invalid').pathname.replace(/[^/]*$/, '')
const appShell = [...new Set([basePath, ...assetUrls])]
const cacheVersion = Buffer.from(appShell.join('|')).toString('base64url').slice(0, 16)

const serviceWorker = `const CACHE_NAME = 'trolley-driver-station-${cacheVersion}'
const APP_SHELL = ${JSON.stringify(appShell)}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL)).then(() => self.skipWaiting()),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  )
})

self.addEventListener('fetch', (event) => {
  const request = event.request
  const url = new URL(request.url)

  // Robot API requests are intentionally never cached: they must reflect live hardware state.
  if (request.method !== 'GET' || url.origin !== self.location.origin) {
    return
  }

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          const copy = response.clone()
          void caches.open(CACHE_NAME).then((cache) => cache.put(request, copy))
          return response
        })
        .catch(() => caches.match(request).then((cached) => cached || caches.match(APP_SHELL[0]))),
    )
    return
  }

  event.respondWith(
    caches.match(request).then((cached) => {
      const network = fetch(request)
        .then((response) => {
          if (response.ok) {
            const copy = response.clone()
            void caches.open(CACHE_NAME).then((cache) => cache.put(request, copy))
          }
          return response
        })
        .catch(() => cached)
      return cached || network
    }),
  )
})
`

await writeFile(new URL('../dist/sw.js', import.meta.url), serviceWorker)
