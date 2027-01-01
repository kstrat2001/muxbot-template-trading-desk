// The desk: its simulated account on sample prices, what the bots are asked
// and what they said, and the changes waiting for your Approve in Mux Bot.
// Everything it keeps is one file in the data folder.

import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { Engine } from './engine.js'
import { SAMPLE_COINS, SAMPLE_START, sampleBars, sampleFunding } from './sample-prices.js'
import { DEFAULT_STRATEGY, appetiteOf, engineSettings, strategyProblems } from './strategy.js'

export const SCHEMA = 1
export const RISK_NOTICE = "Every trade here is simulated: no real money is used and no order is placed. The prices are made up. Simulated results leave out costs a real account pays and don't predict future results. This isn't financial advice."
const HOUR = 3600
const DAY = 86400
const WARM_UP = 8 * DAY
const STARTING_BALANCE = 100_000
const MOST_HOURS_A_TICK = 24 * 90
const KEEP = { trades: 2000, equity: 10_000, feed: 200, answers: 50 }
// Kept well under the 1 MB dashboard and 64 KB brief limits (TEAM.md).
const QUOTED = 1000
const MOST_BRIEF = 64 * 1024

/** A time as sent, ISO 8601 with a zone, back as UTC; else null. */
export function isoTime(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:\d\d)$/.test(value)) return null
  const t = Date.parse(value)
  return Number.isNaN(t) ? null : new Date(t).toISOString()
}

export const TEAM = {
  schema: SCHEMA,
  bots: [
    { role: 'market-analyst', name: 'Market Analyst', does: 'Reads the prices after each check and says what moved.' },
    { role: 'risk-watch', name: 'Risk Watch', does: 'Says whether the desk is close to its limits and what to watch.' },
    { role: 'desk-reviewer', name: 'Reviewer', does: 'Looks back over the day’s trades once a day.' },
  ],
  steps: [
    { id: 'market', bot: 'market-analyst' },
    { id: 'risk', bot: 'risk-watch', after: ['market'] },
    { id: 'review', bot: 'desk-reviewer', every: 'day' },
  ],
  schedule: { every: 'hour' },
  dashboard: '/api/dashboard',
}

const stepOf = (id) => TEAM.steps.find((s) => s.id === id)
const botName = (role) => TEAM.bots.find((b) => b.role === role)?.name ?? role
const hourOf = (seconds) => Math.floor(seconds / HOUR) * HOUR
const iso = (seconds) => new Date(seconds * 1000).toISOString().replace('.000Z', 'Z')
const keepLast = (list, n) => (list.length > n ? list.slice(-n) : list)

export class DeskError extends Error {
  constructor(status, message) { super(message); this.status = status }
}

/** Runs a fresh engine over sample prices from `from` to `to` (seconds), warming up first. */
function replay(settings, from, to) {
  const engine = new Engine(settings, STARTING_BALANCE)
  engine.pause()
  const trades = []
  for (let t = Math.max(SAMPLE_START, from - WARM_UP); t < to; t += HOUR) {
    if (t === from) engine.resume()
    const made = engine.add(sampleBars(t), sampleFunding(), t)
    if (t >= from) trades.push(...made)
  }
  return { engine, trades }
}

export class Desk {
  constructor({ dataDir, rolesDir }) {
    this.file = path.join(dataDir, 'desk.json')
    this.dataDir = dataDir
    this.rolesDir = rolesDir
    this.state = null
  }

  async load() {
    let text
    try { text = await readFile(this.file, 'utf8') } catch (e) {
      if (e.code === 'ENOENT') return
      throw e
    }
    const state = JSON.parse(text)
    // Never started over on its own: a file it can't read stops the desk.
    if (state.schema !== SCHEMA) throw new Error(`${this.file}: schema ${state.schema} is not ${SCHEMA}`)
    this.state = state
    this.engine = Engine.restore(state.engine)
  }

  #saving = Promise.resolve()
  #writes = 0

  /** Saves one at a time, each the state as it is then, through its own temporary file. */
  save() {
    const write = async () => {
      await mkdir(this.dataDir, { recursive: true })
      const tmp = `${this.file}.${process.pid}.${++this.#writes}.tmp`
      this.state.engine = this.engine.state
      await writeFile(tmp, JSON.stringify(this.state))
      await rename(tmp, this.file)
    }
    const done = this.#saving.then(write, write)
    this.#saving = done.catch(() => {})
    return done
  }

  /** The first tick starts the desk at that hour, after a week of prices to learn from. */
  #start(now) {
    const startedAt = Math.max(hourOf(now), SAMPLE_START + WARM_UP)
    this.engine = new Engine(engineSettings(DEFAULT_STRATEGY), STARTING_BALANCE)
    this.engine.pause()
    this.state = {
      schema: SCHEMA, startedAt, through: startedAt - WARM_UP, strategy: { ...DEFAULT_STRATEGY },
      engine: this.engine.state, trades: [], equity: [], feed: [], answers: {}, asked: {}, pending: null,
    }
  }

  /** Runs every finished hour up to `now`, at most 90 days of them. Returns the last hour run. */
  async tick(now) {
    if (!this.state) this.#start(now)
    const st = this.state
    const last = hourOf(now) - HOUR // the newest bar that has closed
    let hours = 0
    while (st.through <= last && hours < MOST_HOURS_A_TICK) {
      const t = st.through
      if (t === st.startedAt) this.engine.resume()
      const trades = this.engine.add(sampleBars(t), sampleFunding(), t)
      if (t >= st.startedAt) {
        st.trades.push(...trades)
        st.equity.push([t + HOUR, Math.round(this.engine.value * 100) / 100])
      }
      st.through = t + HOUR
      hours += 1
    }
    st.trades = keepLast(st.trades, KEEP.trades)
    st.equity = keepLast(st.equity, KEEP.equity)
    await this.save()
    return iso(st.through)
  }

  #ready() {
    if (!this.state) throw new DeskError(409, 'The desk has not started yet: it starts at the first tick.')
    return this.state
  }

  #recentMoves(hours) {
    const st = this.state
    const now = sampleBars(st.through - HOUR)
    const then = sampleBars(st.through - HOUR * (hours + 1))
    return Object.keys(SAMPLE_COINS).map((coin) => {
      const change = now[coin] && then[coin] ? now[coin].close / then[coin].close - 1 : 0
      return { coin, price: now[coin]?.close, change }
    })
  }

  #figures() {
    const e = this.engine
    return {
      value: e.value,
      startingBalance: STARTING_BALANCE,
      largestFall: e.largestFall,
      lossLimitValue: e.lossLimitValue,
      held: Object.entries(e.account.holdings).map(([coin, h]) => ({ coin, size: h.size, averagePrice: h.averagePrice, price: e.prices[coin] })),
      status: e.status,
    }
  }

  /** The whole message for one run of a step, or a reason to skip it. */
  async brief(stepId) {
    const st = this.#ready()
    const step = stepOf(stepId)
    if (!step) throw new DeskError(404, `No step ${stepId}.`)
    const asked = st.asked[stepId]
    if (step.every === 'day' ? asked && Math.floor(asked / DAY) === Math.floor(st.through / DAY) : asked === st.through) {
      return { schema: SCHEMA, skip: step.every === 'day' ? 'Already reviewed today.' : 'Nothing new since the last check.' }
    }
    const before = st.asked[stepId]
    st.asked[stepId] = st.through
    const s = st.strategy
    const f = this.#figures()
    const pct = (x) => `${(x * 100).toFixed(2)}%`
    const usd = (x) => `$${x.toLocaleString('en-US', { maximumFractionDigits: 2 })}`
    const lines = [`Time: ${iso(st.through)}. All prices are made-up sample data and every trade is simulated.`]
    const held = f.held.length ? f.held.map((h) => `${h.coin}: ${h.size.toPrecision(4)} at ${usd(h.averagePrice)} paid, now ${usd(h.price)}`).join('; ') : 'nothing'
    const account = `Account value ${usd(f.value)} (started at ${usd(f.startingBalance)}), largest fall ${pct(f.largestFall)}, buying stops below ${usd(f.lossLimitValue)}. Held: ${held}.`
    const note = s.note.trim() ? ` The owner adds: "${s.note.trim()}"` : ''
    if (stepId === 'market') {
      lines.push('Task: say in two or three sentences what moved in the last hour and the last day, and what stands out.')
      lines.push('Moves: ' + this.#recentMoves(24).map((m) => `${m.coin} ${usd(m.price)} (${pct(m.change)} in 24 hours)`).join('; ') + '.')
      lines.push(account)
    } else if (stepId === 'risk') {
      const unclear = s.unclearNews === 'pause' ? 'say you would advise pausing new buys' : 'say the desk can carry on'
      lines.push(`Task: say whether the desk is close to its limits. Flag any coin that moved more than ${s.askMovePercent}% in a day; if you can't tell why, ${unclear}.${note} You only advise: you can't trade, pause or change a limit.`)
      lines.push('Moves: ' + this.#recentMoves(24).map((m) => `${m.coin} ${usd(m.price)} (${pct(m.change)} in 24 hours)`).join('; ') + '.')
      lines.push(`Limits: at most ${s.maxPerCoinPercent}% of the account in one coin, ${Math.round(s.maxHeldMultiple * 100)}% for all coins together, buying stops at a ${s.lossLimitPercent}% fall from the highest value.`)
      lines.push(account)
      const market = st.answers.market?.at(-1)
      if (market?.answer && market.through === st.through) lines.push(`Market Analyst said: ${market.answer.slice(0, QUOTED)}`)
    } else {
      const since = st.through - DAY
      const today = st.trades.filter((t) => t.time >= since)
      lines.push('Task: judge the last day’s trades against the limits, not by their gain, in a few sentences.')
      lines.push(`Trades in the last day: ${today.length ? today.map((t) => `${iso(t.time)} ${t.reason} ${t.coin} at ${usd(t.price)}${t.gain ? `, ${t.gain >= 0 ? 'gain' : 'loss'} ${usd(Math.abs(t.gain))}` : ''}`).join('; ') : 'none'}.`)
      lines.push(account)
    }
    const message = lines.join('\n')
    try {
      if (Buffer.byteLength(message) > MOST_BRIEF) throw new Error(`the ${stepId} brief is over 64 KB`)
      await this.save()
    } catch (e) {
      if (before === undefined) delete st.asked[stepId]
      else st.asked[stepId] = before
      throw e
    }
    return { schema: SCHEMA, message }
  }

  async answer(stepId, body) {
    const st = this.#ready()
    const step = stepOf(stepId)
    if (!step) throw new DeskError(404, `No step ${stepId}.`)
    const problems = checkKeys(body, { schema: true, at: true, status: true, answer: false, model: false })
    if (body.schema !== SCHEMA) problems.push(`schema: must be ${SCHEMA}`)
    if (!['done', 'failed', 'stopped'].includes(body.status)) problems.push('status: must be done, failed or stopped')
    if (body.status === 'done' && !(typeof body.answer === 'string' && body.answer.length <= 20_000)) problems.push('answer: text of at most 20,000 characters when done')
    if (body.status !== 'done' && 'answer' in body) problems.push('answer: only when done')
    const at = isoTime(body.at)
    if (!at) problems.push('at: an ISO 8601 time')
    if (problems.length) throw new DeskError(400, problems.join('; '))
    const entry = { at, through: st.through, status: body.status, ...(body.answer !== undefined && { answer: body.answer }), ...(body.model && { model: String(body.model).slice(0, 200) }) }
    st.answers[stepId] = keepLast([...(st.answers[stepId] ?? []), entry], KEEP.answers)
    if (body.status === 'done') st.feed = keepLast([...st.feed, { at, bot: step.bot, text: body.answer.slice(0, QUOTED) }], KEEP.feed)
    await this.save()
  }

  dashboard() {
    const st = this.state
    const sample = { schema: SCHEMA, title: 'Trading desk', sample: true, notice: RISK_NOTICE }
    if (!st) return { ...sample, figures: [], charts: [], tables: [], feed: [] }
    const f = this.#figures()
    const change = f.value / f.startingBalance - 1
    const from = st.through - 7 * DAY
    const coin = Object.keys(SAMPLE_COINS)[0]
    const candles = []
    for (let t = Math.max(st.startedAt - WARM_UP, from); t < st.through; t += HOUR) {
      const b = sampleBars(t)[coin]
      candles.push([t, b.open, b.high, b.low, b.close])
    }
    const trades = st.trades.slice(-100).reverse()
    return {
      ...sample,
      figures: [
        { id: 'value', label: 'Account value', value: round(f.value), unit: 'usd', change },
        { id: 'fall', label: 'Largest fall', value: -f.largestFall, unit: 'percent' },
        { id: 'limit', label: 'Room to the loss limit', value: round(f.value - f.lossLimitValue), unit: 'usd' },
        { id: 'held', label: 'Coins held', value: f.held.length, unit: 'count' },
      ],
      charts: [
        {
          id: 'account', title: 'Account value', unit: 'usd',
          series: [{ id: 'value', label: 'Account', kind: 'line', points: st.equity.slice(-24 * 60) }],
          lines: [{ value: round(f.lossLimitValue), label: 'Loss limit' }],
        },
        {
          id: 'price', title: coin, unit: 'usd',
          series: [{ id: coin, label: coin, kind: 'candles', points: candles }],
          markers: st.trades.filter((t) => t.coin === coin && t.time >= from)
            .map((t) => ({ t: t.time, series: coin, kind: t.reason.endsWith('Buy') ? 'buy' : 'sell', label: label(t) })),
        },
      ],
      tables: [
        {
          id: 'trades', title: 'Trades',
          columns: [
            { id: 'time', label: 'When', kind: 'time' },
            { id: 'coin', label: 'Coin', kind: 'text' },
            { id: 'what', label: 'What', kind: 'text' },
            { id: 'price', label: 'Price', kind: 'usd' },
            { id: 'result', label: 'Gain or loss', kind: 'usd' },
          ],
          rows: trades.map((t) => ({ time: iso(t.time), coin: t.coin, what: label(t), price: round(t.price), result: round(t.gain - t.fee) })),
        },
      ],
      feed: [...st.feed].reverse(),
    }
  }

  // ─── Settings, prompts and the changes waiting for Approve ──────────────

  settings() {
    const s = this.state?.strategy ?? DEFAULT_STRATEGY
    return { schema: SCHEMA, strategy: s, appetite: appetiteOf(s) }
  }

  async prompts() {
    const out = []
    for (const bot of TEAM.bots) {
      let text = ''
      try { text = await readFile(path.join(this.rolesDir, `${bot.role}.md`), 'utf8') } catch {}
      out.push({ role: bot.role, name: bot.name, text })
    }
    return { schema: SCHEMA, prompts: out }
  }

  pending() { return { schema: SCHEMA, change: this.state?.pending ?? null } }

  #noneWaiting() {
    const st = this.#ready()
    if (st.pending) throw new DeskError(409, 'A change is already waiting for Approve in Mux Bot.')
    return st
  }

  async proposeSettings(strategy) {
    const st = this.#noneWaiting()
    const problems = strategyProblems(strategy)
    if (problems.length) throw new DeskError(400, problems.join('; '))
    st.pending = {
      id: randomUUID(), title: 'Change the strategy', summary: summarize(st.strategy, strategy),
      settings: { before: st.strategy, after: strategy },
    }
    await this.save()
    return this.pending()
  }

  async proposePrompt(role, text) {
    const st = this.#noneWaiting()
    if (!TEAM.bots.some((b) => b.role === role)) throw new DeskError(400, `role: no bot ${role}`)
    if (typeof text !== 'string' || !text.trim() || text.length > 20_000) throw new DeskError(400, 'text: at most 20,000 characters, not empty')
    st.pending = {
      id: randomUUID(), title: `Change what ${botName(role)} is told`, summary: `A new prompt for ${botName(role)}.`,
      files: [{ path: `.darkmux/roles/${role}.md`, text }],
    }
    await this.save()
    return this.pending()
  }

  #pendingNamed(id) {
    const st = this.#ready()
    if (!st.pending || st.pending.id !== id) throw new DeskError(404, 'That change is no longer waiting.')
    return st
  }

  /** How the current and the proposed strategy would have done over the same two weeks. */
  replay(id) {
    const st = this.#pendingNamed(id)
    const to = st.through
    const from = Math.max(SAMPLE_START + WARM_UP, to - 14 * DAY)
    const result = (strategy) => {
      const { engine, trades } = replay(engineSettings(strategy), from, to)
      return { change: engine.value / STARTING_BALANCE - 1, largest_fall: engine.largestFall, trades: trades.length }
    }
    const after = st.pending.settings?.after ?? st.strategy
    return { schema: SCHEMA, from: iso(from), to: iso(to), current: result(st.strategy), proposed: result(after) }
  }

  async apply(id) {
    const st = this.#pendingNamed(id)
    if (st.pending.settings) {
      this.engine.change(engineSettings(st.pending.settings.after))
      st.strategy = st.pending.settings.after
    }
    st.pending = null
    await this.save()
  }

  async discard(id) {
    const st = this.#pendingNamed(id)
    st.pending = null
    await this.save()
  }
}

const round = (x) => Math.round(x * 100) / 100
const label = (t) => ({ firstBuy: 'Bought', laterBuy: 'Bought more', gain: 'Sold at a gain', trim: 'Trimmed', lossLimit: 'Sold at the loss limit', delisted: 'Sold' })[t.reason]

function summarize(before, after) {
  const names = { maxPerCoinPercent: 'Most in one coin', firstBuyDipPercent: 'Dip before the first buy', maxHeldMultiple: 'Most held in all', lossLimitPercent: 'Loss limit', askMovePercent: 'Risk Watch asks about moves over', unclearNews: 'When the news is unclear', note: 'Your note' }
  const changed = Object.keys(names).filter((k) => before[k] !== after[k]).map((k) => names[k])
  return changed.length ? `Changes: ${changed.join(', ')}.` : 'No values change.'
}

export function checkKeys(body, keys) {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return ['(body): must be a JSON object']
  const problems = []
  for (const key of Object.keys(body)) if (!(key in keys)) problems.push(`${key}: unknown key`)
  for (const [key, required] of Object.entries(keys)) if (required && !(key in body)) problems.push(`${key}: missing`)
  return problems
}
