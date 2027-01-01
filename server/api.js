// The desk's API: what Mux Bot calls (TEAM.md in muxbot-templates) and what
// the desk's own pages call. Every answer is JSON; a bad request says why.

import { DeskError, SCHEMA, TEAM, checkKeys, isoTime } from './desk.js'

const MOST_BODY = 256 * 1024

async function readBody(req) {
  let size = 0
  const chunks = []
  for await (const chunk of req) {
    size += chunk.length
    if (size > MOST_BODY) throw new DeskError(413, 'The request is too large.')
    chunks.push(chunk)
  }
  if (!size) return {}
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')) } catch { throw new DeskError(400, 'The body is not valid JSON.') }
}

function send(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
  res.end(JSON.stringify(body ?? { schema: SCHEMA }))
}

// Why: another web page open in the browser must not drive the desk (TEAM.md).
function checkCaller(req) {
  const origin = req.headers.origin
  if (origin) {
    let host
    try { host = new URL(origin).host } catch { host = null }
    if (host !== req.headers.host) throw new DeskError(403, 'Only the desk\'s own pages and Mux Bot may call it.')
  }
  if (req.method === 'POST' && !/^application\/json\b/i.test(req.headers['content-type'] ?? '')) {
    throw new DeskError(415, 'Send the body as JSON.')
  }
}

/** Handles /api/… and returns true, or returns false for anything else. */
export async function handleApi(desk, req, res, now = () => Date.now() / 1000) {
  const url = new URL(req.url, 'http://desk')
  if (!url.pathname.startsWith('/api/')) return false
  const parts = url.pathname.slice('/api/'.length).split('/')
  const route = `${req.method} ${parts[0]}`
  try {
    checkCaller(req)
    if (route === 'GET team' && parts.length === 1) return send(res, 200, TEAM), true
    if (route === 'POST tick' && parts.length === 1) {
      const body = await readBody(req)
      const problems = checkKeys(body, { schema: true, at: true })
      const at = Date.parse(isoTime(body.at)) / 1000
      if (body.schema !== SCHEMA) problems.push(`schema: must be ${SCHEMA}`)
      if (Number.isNaN(at)) problems.push('at: an ISO 8601 time')
      if (problems.length) throw new DeskError(400, problems.join('; '))
      // Never a tick ahead of this machine's own clock.
      return send(res, 200, { schema: SCHEMA, through: await desk.tick(Math.min(at, now())) }), true
    }
    if (route === 'GET brief' && parts.length === 2) return send(res, 200, await desk.brief(parts[1])), true
    if (route === 'POST answer' && parts.length === 2) return await desk.answer(parts[1], await readBody(req)), send(res, 200), true
    if (route === 'GET dashboard' && parts.length === 1) return send(res, 200, desk.dashboard()), true

    if (route === 'GET settings' && parts.length === 1) return send(res, 200, desk.settings()), true
    if (route === 'GET prompts' && parts.length === 1) return send(res, 200, await desk.prompts()), true
    if (route === 'POST settings' && parts.length === 1) {
      const body = await readBody(req)
      const problems = checkKeys(body, { strategy: true })
      if (problems.length) throw new DeskError(400, problems.join('; '))
      return send(res, 200, await desk.proposeSettings(body.strategy)), true
    }
    if (route === 'POST prompts' && parts.length === 2) {
      const body = await readBody(req)
      const problems = checkKeys(body, { text: true })
      if (problems.length) throw new DeskError(400, problems.join('; '))
      return send(res, 200, await desk.proposePrompt(parts[1], body.text)), true
    }
    if (route === 'GET pending' && parts.length === 1) return send(res, 200, desk.pending()), true
    if (route === 'POST pending' && parts.length === 3 && ['apply', 'discard'].includes(parts[2])) {
      await desk[parts[2]](parts[1])
      return send(res, 200), true
    }
    if (route === 'POST replay' && parts.length === 1) {
      const body = await readBody(req)
      const problems = checkKeys(body, { schema: true, change: true })
      if (body.schema !== SCHEMA) problems.push(`schema: must be ${SCHEMA}`)
      if (problems.length) throw new DeskError(400, problems.join('; '))
      return send(res, 200, desk.replay(body.change)), true
    }
    throw new DeskError(404, `No ${req.method} ${url.pathname}.`)
  } catch (e) {
    if (e instanceof DeskError) return send(res, e.status, { schema: SCHEMA, error: e.message }), true
    console.error(e)
    return send(res, 500, { schema: SCHEMA, error: 'The desk hit a problem; its console has the details.' }), true
  }
}
