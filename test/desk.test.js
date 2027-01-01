import { test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { mkdtemp, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { Desk } from '../server/desk.js'
import { handleApi } from '../server/api.js'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const DARKMUX_ROLES = ['advisor', 'analyst', 'code-reviewer', 'coder', 'crawler', 'design-reviewer', 'pr-reviewer', 'radio-host', 'radio-router', 'researcher', 'reviewer', 'test-designer', 'tool-bench']
const NOW = Date.UTC(2026, 5, 1, 12, 30) / 1000

async function serve() {
  const dataDir = await mkdtemp(path.join(tmpdir(), 'desk-'))
  const desk = new Desk({ dataDir, rolesDir: path.join(root, '.darkmux', 'roles') })
  let now = NOW
  const server = http.createServer(async (req, res) => {
    if (!(await handleApi(desk, req, res, () => now))) { res.writeHead(404); res.end() }
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  const base = `http://127.0.0.1:${server.address().port}/api/`
  const call = async (p, body, headers = {}) => {
    const res = await fetch(base + p, body === undefined ? { headers } : {
      method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body),
    })
    return { status: res.status, body: await res.json() }
  }
  return { desk, dataDir, call, later: (s) => { now += s }, close: () => server.close() }
}

test('the team names roles the project ships', async () => {
  const d = await serve()
  const { body } = await d.call('team')
  for (const bot of body.bots) {
    const role = JSON.parse(await readFile(path.join(root, '.darkmux', 'roles', `${bot.role}.json`), 'utf8'))
    assert.equal(role.id, bot.role)
    assert.equal(role.extends, 'advisor')
    // Why: darkmux refuses a project role named like one of its own (darkmux #4057).
    assert.ok(!DARKMUX_ROLES.includes(bot.role), `${bot.role} is a darkmux role's name`)
    for (const key of ['tool_palette', 'role_family', 'prompt_path']) assert.ok(!(key in role), `${bot.role} sets ${key}`)
  }
  for (const step of body.steps) assert.ok(body.bots.some((b) => b.role === step.bot))
  d.close()
})

test('a tick runs the finished hours, once, and the loop goes round', async () => {
  const d = await serve()
  assert.equal((await d.call('brief/market')).status, 409, 'not started yet')
  const first = await d.call('tick', { schema: 1, at: new Date(NOW * 1000).toISOString() })
  assert.equal(first.body.through, '2026-06-01T12:00:00Z')
  const brief = await d.call('brief/market')
  assert.match(brief.body.message, /made-up sample data/)
  assert.ok((await d.call('brief/market')).body.skip, 'nothing new until the next hour')
  assert.equal((await d.call('answer/market', { schema: 1, at: '2026-06-01T12:30:05Z', status: 'done', answer: 'SAMPLE-A fell 2%.' })).status, 200)
  assert.match((await d.call('brief/risk')).body.message, /Market Analyst said: SAMPLE-A fell 2%/)
  assert.equal((await d.call('answer/risk', { schema: 1, at: 'x', status: 'maybe' })).status, 400)
  const board = (await d.call('dashboard')).body
  assert.equal(board.sample, true)
  assert.equal(board.feed[0].text, 'SAMPLE-A fell 2%.')
  assert.equal(board.charts[1].series[0].kind, 'candles')

  d.later(5 * 86400) // the Mac slept: the next tick catches up
  const caught = await d.call('tick', { schema: 1, at: new Date((NOW + 5 * 86400) * 1000).toISOString() })
  assert.equal(caught.body.through, '2026-06-06T12:00:00Z')
  assert.ok(board.figures.length === 4)
  d.close()
})

test('the same hours give the same desk, however the ticks fall', async () => {
  const a = await serve()
  const b = await serve()
  await a.call('tick', { schema: 1, at: new Date(NOW * 1000).toISOString() })
  await b.call('tick', { schema: 1, at: new Date(NOW * 1000).toISOString() })
  a.later(3 * 86400)
  await a.call('tick', { schema: 1, at: new Date((NOW + 3 * 86400) * 1000).toISOString() })
  for (let h = 1; h <= 72; h++) {
    b.later(3600)
    await b.call('tick', { schema: 1, at: new Date((NOW + h * 3600) * 1000).toISOString() })
  }
  assert.deepEqual(a.desk.state.trades, b.desk.state.trades)
  assert.ok(a.desk.state.trades.length > 0, 'it traded')
  a.close(); b.close()
})

test('a strategy change waits for Approve, with a replay', async () => {
  const d = await serve()
  await d.call('tick', { schema: 1, at: new Date(NOW * 1000).toISOString() })
  const strategy = (await d.call('settings')).body.strategy
  assert.equal((await d.call('settings', { strategy: { ...strategy, lossLimitPercent: 90 } })).status, 400)
  const { change } = (await d.call('settings', { strategy: { ...strategy, lossLimitPercent: 10 } })).body
  assert.match(change.summary, /Loss limit/)
  assert.equal((await d.call('settings')).body.strategy.lossLimitPercent, strategy.lossLimitPercent, 'not applied yet')
  const replay = (await d.call('replay', { schema: 1, change: change.id })).body
  assert.ok(Number.isFinite(replay.current.change) && Number.isFinite(replay.proposed.change))
  assert.equal((await d.call(`pending/${change.id}/apply`, {})).status, 200)
  assert.equal((await d.call('settings')).body.strategy.lossLimitPercent, 10)
  assert.equal((await d.call('pending')).body.change, null)
  d.close()
})

test('a prompt change is a file for Mux Bot to save', async () => {
  const d = await serve()
  await d.call('tick', { schema: 1, at: new Date(NOW * 1000).toISOString() })
  assert.equal((await d.call('prompts/nobody', { text: 'x' })).status, 400)
  const { change } = (await d.call('prompts/desk-reviewer', { text: 'Be brief.' })).body
  assert.deepEqual(change.files, [{ path: '.darkmux/roles/desk-reviewer.md', text: 'Be brief.' }])
  d.close()
})

test('requests from another site, or that are not JSON, are refused', async () => {
  const d = await serve()
  const at = new Date(NOW * 1000).toISOString()
  const other = await d.call('tick', { schema: 1, at }, { origin: 'https://example.com' })
  assert.equal(other.status, 403)
  assert.equal(other.body.schema, 1)
  assert.equal((await d.call('tick', { schema: 1, at }, { 'content-type': 'text/plain' })).status, 415)
  assert.equal((await d.call('team', undefined, { origin: 'https://example.com' })).status, 403)
  assert.equal((await d.call('nope')).body.schema, 1, 'errors carry the schema')
  d.close()
})

test('saves that overlap all land, and nothing asked is lost', async () => {
  const d = await serve()
  await d.call('tick', { schema: 1, at: new Date(NOW * 1000).toISOString() })
  const all = await Promise.all([
    d.call('brief/market'), d.call('brief/risk'), d.call('brief/review'),
    d.call('answer/market', { schema: 1, at: '2026-06-01T12:30:05Z', status: 'done', answer: 'Calm.' }),
    d.call('tick', { schema: 1, at: new Date(NOW * 1000).toISOString() }),
  ])
  for (const r of all) assert.equal(r.status, 200, JSON.stringify(r.body))
  const saved = JSON.parse(await readFile(path.join(d.dataDir, 'desk.json'), 'utf8'))
  assert.deepEqual(Object.keys(saved.asked).sort(), ['market', 'review', 'risk'])
  d.close()
})

test('Risk Watch gets the moves it is asked about, and only this check\'s analysis', async () => {
  const d = await serve()
  await d.call('tick', { schema: 1, at: new Date(NOW * 1000).toISOString() })
  await d.call('brief/market')
  await d.call('answer/market', { schema: 1, at: '2026-06-01T12:30:05Z', status: 'done', answer: 'Old news.' })
  d.later(3600)
  await d.call('tick', { schema: 1, at: new Date((NOW + 3600) * 1000).toISOString() })
  const risk = (await d.call('brief/risk')).body.message
  assert.match(risk, /Moves: SAMPLE-A/)
  assert.doesNotMatch(risk, /Old news/, 'the analyst has not answered this hour')
  d.close()
})

test('answers are kept in UTC and only a done run has an answer', async () => {
  const d = await serve()
  await d.call('tick', { schema: 1, at: new Date(NOW * 1000).toISOString() })
  assert.equal((await d.call('answer/market', { schema: 1, at: '2026-06-01T14:30:05+02:00', status: 'failed', answer: 'x' })).status, 400)
  assert.equal((await d.call('answer/market', { schema: 1, at: 1780000000, status: 'failed' })).status, 400)
  await d.call('answer/market', { schema: 1, at: '2026-06-01T14:30:05+02:00', status: 'done', answer: 'Calm.' })
  assert.equal((await d.call('dashboard')).body.feed[0].at, '2026-06-01T12:30:05.000Z')
  d.close()
})

test('a second change waits for the first', async () => {
  const d = await serve()
  await d.call('tick', { schema: 1, at: new Date(NOW * 1000).toISOString() })
  const { strategy } = (await d.call('settings')).body
  assert.equal((await d.call('settings', { strategy: { ...strategy, lossLimitPercent: 15 } })).status, 200)
  assert.equal((await d.call('prompts/desk-reviewer', { text: 'New prompt.' })).status, 409)
  assert.equal((await d.call('replay', { schema: 2, change: 'x' })).status, 400)
  d.close()
})
