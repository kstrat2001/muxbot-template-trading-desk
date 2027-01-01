// One small server: the desk's API and, around it, its pages through Vite.
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer as createVite } from 'vite'
import { Desk } from './desk.js'
import { handleApi } from './api.js'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const port = Number(process.env.PORT ?? 5173)
const host = process.env.HOST ?? '127.0.0.1'
const hmrPort = process.env.VITE_HMR_PORT ? Number(process.env.VITE_HMR_PORT) : undefined

const desk = new Desk({
  // Why: a folder darkmux keeps per project comes later; data/ is git-ignored.
  dataDir: process.env.DESK_DATA_DIR ?? path.join(root, 'data'),
  rolesDir: path.join(root, '.darkmux', 'roles'),
})
await desk.load()

const vite = await createVite({
  root,
  server: { middlewareMode: true, hmr: hmrPort ? { port: hmrPort } : undefined },
  appType: 'spa',
})

http.createServer(async (req, res) => {
  if (await handleApi(desk, req, res)) return
  vite.middlewares(req, res)
}).listen(port, host, () => console.log(`Trading desk on http://${host}:${port}`))
