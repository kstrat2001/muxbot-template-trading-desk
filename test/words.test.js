import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { Desk, RISK_NOTICE } from '../server/desk.js'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
// Words that promise a result. The desk never uses them (PLAYBOOK.md's persona forbids them to the bot).
const PROMISES = /\b(profits?|profitable|proven|safe|safely|win rate|guaranteed?|risk-free)\b/i

test('what people read never promises a result', async () => {
  const files = ['README.md', 'DISCLAIMER.md', 'PLAYBOOK.md', ...(await readdir(path.join(root, 'src'))).map((f) => `src/${f}`),
    ...(await readdir(path.join(root, '.darkmux', 'roles'))).map((f) => `.darkmux/roles/${f}`), 'server/desk.js']
  for (const file of files) {
    const text = await readFile(path.join(root, file), 'utf8')
    assert.doesNotMatch(text, PROMISES, file)
  }
})

test('the dashboard always carries the risk notice and says its data is made up', async () => {
  const desk = new Desk({ dataDir: '/nonexistent', rolesDir: path.join(root, '.darkmux', 'roles') })
  const board = desk.dashboard()
  assert.equal(board.notice, RISK_NOTICE)
  assert.equal(board.sample, true)
  assert.match(RISK_NOTICE, /simulated/)
  assert.match(RISK_NOTICE, /financial advice/)
})

test('there is no code that could place an order or hold a key', async () => {
  for (const dir of ['server', 'src']) {
    for (const f of await readdir(path.join(root, dir))) {
      const text = await readFile(path.join(root, dir, f), 'utf8')
      assert.doesNotMatch(text, /\b(private[_ ]?key|api[_ ]?secret|wallet|placeOrder|\/exchange)\b/i, `${dir}/${f}`)
      assert.doesNotMatch(text, /https?:\/\/(?!127\.0\.0\.1|desk\b|\$\{)/, `${dir}/${f} reaches the network`)
    }
  }
})
