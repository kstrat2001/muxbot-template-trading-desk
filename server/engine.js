// The desk's simulated trading: bars in, simulated trades and an account
// out. No network, clock, key, order code or model. The same bars and
// settings always give the same result. The rules are in README.md.

export const REASONS = ['firstBuy', 'laterBuy', 'gain', 'trim', 'lossLimit', 'delisted']
export const isBuy = (reason) => reason === 'firstBuy' || reason === 'laterBuy'

const SETTING_KEYS = ['barMinutes', 'averageDays', 'rangeDays', 'minimumDailyTraded', 'maximumCoins',
  'firstBuyBelowAverage', 'firstBuyShare', 'step', 'stepPerRange', 'stepPerHeld', 'turnUp', 'laterBuyShare',
  'gain', 'turnDown', 'maximumPerCoin', 'maximumHeld', 'trimFromHeldShare', 'trimBelowPaid', 'trimShare',
  'dailyTrimLoss', 'lossLimit', 'atLossLimit', 'feeRate', 'slippage', 'minimumOrder']

export class EngineProblem extends Error {
  constructor(kind, detail) {
    super(kind === 'settings' ? `settings that make no sense: ${detail.join(', ')}` : `${kind}: ${detail}`)
    this.kind = kind
    this.detail = detail
  }
}

/** The names of the settings that make no sense; empty when all do. */
export function settingsProblems(s) {
  const bad = []
  for (const key of Object.keys(s)) if (!SETTING_KEYS.includes(key)) bad.push(key)
  const check = (name, lo, hi, above = false) => {
    const v = s[name]
    if (typeof v !== 'number' || !Number.isFinite(v) || v < lo || v > hi || (above && v === lo)) bad.push(name)
  }
  if (!Number.isInteger(s.barMinutes) || s.barMinutes < 1 || 1440 % s.barMinutes !== 0) bad.push('barMinutes')
  check('averageDays', 0, 1000, true)
  if (!Number.isInteger(s.rangeDays) || s.rangeDays < 1 || s.rangeDays > 365) bad.push('rangeDays')
  check('minimumDailyTraded', 0, Number.MAX_VALUE)
  if (!Number.isInteger(s.maximumCoins) || s.maximumCoins < 1) bad.push('maximumCoins')
  check('firstBuyBelowAverage', 0, 0.9)
  check('firstBuyShare', 0, 1, true)
  check('step', 0, 0.9, true)
  check('stepPerRange', 0, 100)
  check('stepPerHeld', 0, 100)
  check('turnUp', 0, 0.5)
  check('laterBuyShare', 0, 10, true)
  check('gain', 0, 10, true)
  check('turnDown', 0, 0.5)
  check('maximumPerCoin', 0, 10, true)
  check('maximumHeld', 0, 10, true)
  check('trimFromHeldShare', 0, 1)
  check('trimBelowPaid', 0, 1)
  check('trimShare', 0, 1)
  check('dailyTrimLoss', 0, 1)
  check('lossLimit', 0, 1, true)
  if (!['hold', 'close'].includes(s.atLossLimit)) bad.push('atLossLimit')
  check('feeRate', 0, 0.05)
  check('slippage', 0, 0.2)
  check('minimumOrder', 0, Number.MAX_VALUE)
  return bad
}

const sortedKeys = (o) => Object.keys(o).sort()

/** Prices that can't be real are never traded on. */
export function isUsable(b) {
  return [b.open, b.high, b.low, b.close, b.volume].every(Number.isFinite) && b.low > 0 && b.volume >= 0
    && b.low <= Math.min(b.open, b.close) && b.high >= Math.max(b.open, b.close)
}

// ─── The account ─────────────────────────────────────────────────────────

const paid = (h) => h.size * h.averagePrice

function newAccount(balance) {
  return { startingBalance: balance, balance, holdings: {}, gainsTaken: 0, feesPaid: 0, fundingPaid: 0 }
}

/** The balance plus what's held at these prices; a coin with no price counts at what was paid. */
export function accountValue(a, prices) {
  let total = a.balance
  for (const coin of sortedKeys(a.holdings)) {
    const h = a.holdings[coin]
    total += h.size * ((prices[coin] ?? h.averagePrice) - h.averagePrice)
  }
  return total
}

/** What counts against the caps: what was paid or what it's worth, whichever is more. */
function heldCoin(a, coin, price) {
  const h = a.holdings[coin]
  return h ? Math.max(paid(h), h.size * (price ?? 0)) : 0
}

function heldAll(a, prices) {
  return sortedKeys(a.holdings).reduce((t, coin) => t + heldCoin(a, coin, prices[coin]), 0)
}

function accountBuy(a, coin, size, price, feeRate) {
  const fee = size * price * feeRate
  const h = a.holdings[coin] ?? { size: 0, averagePrice: 0, costs: 0 }
  const total = paid(h) + size * price
  h.size += size
  h.averagePrice = total / h.size
  h.costs += fee
  a.holdings[coin] = h
  a.balance -= fee
  a.feesPaid += fee
  return fee
}

function accountSell(a, coin, size, price, feeRate) {
  const h = a.holdings[coin]
  if (!h || !(size > 0)) return null
  // A sliver left over by rounding goes with the rest.
  const sold = size >= h.size * (1 - 1e-9) ? h.size : size
  const gain = sold * (price - h.averagePrice)
  const fee = sold * price * feeRate
  a.balance += gain - fee
  a.gainsTaken += gain
  a.feesPaid += fee
  if (sold === h.size) delete a.holdings[coin]
  else {
    h.costs *= 1 - sold / h.size
    h.size -= sold
  }
  return { size: sold, gain, fee }
}

function payFunding(a, coin, rate, price) {
  const h = a.holdings[coin]
  if (!h || !Number.isFinite(rate)) return
  const amount = h.size * price * rate
  h.costs += amount
  a.balance -= amount
  a.fundingPaid += amount
}

// ─── One coin's prices ───────────────────────────────────────────────────

const averageBars = (s) => Math.max(1, s.averageDays * 1440 / s.barMinutes)

function newTrack() {
  return { average: 0, barsSeen: 0, lastClose: 0, previousClose: 0, today: null, fullDays: [] }
}

function trackAdd(t, bar, day, s) {
  t.previousClose = t.lastClose
  t.lastClose = bar.close
  t.barsSeen += 1
  // A plain mean until there are enough bars, then an exponential one.
  t.average += (bar.close - t.average) * Math.max(1 / t.barsSeen, 2 / (averageBars(s) + 1))
  const d = t.today
  if (d && d.number === day) {
    d.high = Math.max(d.high, bar.high)
    d.low = Math.min(d.low, bar.low)
    d.close = bar.close
    d.traded += bar.volume
  } else {
    if (d) t.fullDays = [...t.fullDays, d].slice(-s.rangeDays)
    t.today = { number: day, high: bar.high, low: bar.low, close: bar.close, traded: bar.volume }
  }
}

const trackReady = (t, s) => t.barsSeen >= averageBars(s) && t.fullDays.length >= s.rangeDays
const mean = (xs) => (xs.length === 0 ? 0 : xs.reduce((a, b) => a + b, 0) / xs.length)
const dailyRange = (t) => mean(t.fullDays.map((d) => (d.high - d.low) / d.close))
const dailyTraded = (t) => mean(t.fullDays.map((d) => d.traded))

// ─── The engine ──────────────────────────────────────────────────────────

/**
 * Give it each bar in order and it keeps the simulated account. Its state is
 * plain JSON (`engine.state`), so it can be saved and picked up again.
 */
export class Engine {
  constructor(settings, startingBalance) {
    const problems = settingsProblems(settings)
    if (problems.length) throw new EngineProblem('settings', problems)
    if (!(Number.isFinite(startingBalance) && startingBalance > 0)) throw new EngineProblem('startingBalance', startingBalance)
    this.state = {
      settings: { ...settings }, account: newAccount(startingBalance), status: 'running', paused: false,
      lastTime: null, prices: {}, highestValue: startingBalance, largestFall: 0, slippagePaid: 0,
      tracks: {}, orders: {}, turns: {}, trimLoss: 0, trimDay: 0,
    }
  }

  static restore(state) {
    const engine = new Engine(state.settings, state.account.startingBalance)
    engine.state = structuredClone(state)
    return engine
  }

  get settings() { return this.state.settings }
  get account() { return this.state.account }
  get status() { return this.state.status }
  get prices() { return this.state.prices }
  get largestFall() { return this.state.largestFall }
  get highestValue() { return this.state.highestValue }
  get value() { return accountValue(this.account, this.prices) }
  /** The value at which buying stops for good. */
  get lossLimitValue() { return this.state.highestValue * (1 - this.settings.lossLimit) }

  pause() {
    this.state.paused = true
    this.#dropBuys()
  }

  resume() { this.state.paused = false }

  /** Trades by other settings from the next bar's close on; the bar length can't change. */
  change(next) {
    const problems = settingsProblems(next)
    if (next.barMinutes !== this.settings.barMinutes && !problems.includes('barMinutes')) problems.push('barMinutes')
    if (problems.length) throw new EngineProblem('settings', problems)
    this.state.settings = { ...next }
  }

  /** Runs one bar for every coin that has one and returns its trades; `funding` is each coin's rate due at `time`. */
  add(allBars, funding = {}, time) {
    const st = this.state
    if (time % (this.settings.barMinutes * 60) !== 0 || (st.lastTime !== null && time <= st.lastTime)) throw new EngineProblem('time', time)
    st.lastTime = time
    const day = Math.floor(time / 86400)
    if (day !== st.trimDay) { st.trimDay = day; st.trimLoss = 0 }
    const bars = {}
    for (const coin of sortedKeys(allBars)) if (isUsable(allBars[coin])) bars[coin] = allBars[coin]
    const coins = sortedKeys(bars)
    for (const coin of coins) st.prices[coin] = bars[coin].open

    if (st.status === 'wipedOut') {
      for (const coin of coins) st.prices[coin] = bars[coin].close
      return []
    }

    // Funding falls due as the bar opens, on what was held until then.
    for (const coin of coins) payFunding(st.account, coin, funding[coin] ?? 0, bars[coin].open)

    // At the open: orders that take the market price, sales first.
    const trades = []
    for (const coin of coins) this.#fillSaleAtOpen(coin, bars[coin], time, trades)
    for (const coin of coins) this.#fillBuy(coin, bars[coin], time, trades)

    // During the bar: the worst it could have been comes before any gain.
    const hitLimit = this.#checkLows(bars)
    if (st.status !== 'wipedOut' && !hitLimit) {
      for (const coin of coins) this.#fillGain(coin, bars[coin], time, trades)
    }

    for (const coin of coins) {
      st.prices[coin] = bars[coin].close
      st.tracks[coin] ??= newTrack()
      trackAdd(st.tracks[coin], bars[coin], day, this.settings)
    }
    if (st.status !== 'wipedOut') {
      if (this.value <= 0) this.#wipeOut()
      else {
        st.highestValue = Math.max(st.highestValue, this.value)
        this.#noteFall(this.value)
      }
    }
    this.#decide(coins, bars)
    return trades
  }

  /** A coin that stopped trading: what's held goes at `price`, less slippage and the fee. */
  delist(coin, price, time) {
    const st = this.state
    const trades = []
    const h = st.account.holdings[coin]
    if (h) this.#sell(coin, h.size, Math.max(0, price) * (1 - this.settings.slippage), 'delisted', time, trades)
    delete st.orders[coin]
    delete st.turns[coin]
    delete st.tracks[coin]
    delete st.prices[coin]
    if (this.value <= 0) this.#wipeOut()
    else this.#noteFall(this.value)
    return trades[0] ?? null
  }

  // Filling

  #fillSaleAtOpen(coin, bar, time, trades) {
    const st = this.state
    const order = st.orders[coin]
    if (!order || isBuy(order.reason) || order.price !== null) return
    delete st.orders[coin]
    const price = bar.open * (1 - this.settings.slippage)
    let size = order.amount
    const h = st.account.holdings[coin]
    if (order.reason === 'trim' && h) {
      // The price moved since it was decided: stay in today's allowance.
      const loss = h.averagePrice - price
      if (!(loss > 0)) return
      size = Math.min(size, this.#trimRoom / loss)
    }
    this.#sell(coin, size, price, order.reason, time, trades)
  }

  #fillBuy(coin, bar, time, trades) {
    const st = this.state
    const order = st.orders[coin]
    if (!order || !isBuy(order.reason)) return
    delete st.orders[coin]
    if (!this.#canBuy) return
    let price
    if (order.price !== null) {
      if (!(bar.low < order.price)) return
      price = Math.min(order.price, bar.open)
    } else {
      price = bar.open * (1 + this.settings.slippage)
    }
    const dollars = Math.min(order.amount, this.#room(coin, price))
    if (!(dollars > 0) || dollars < this.settings.minimumOrder) return
    const size = dollars / price
    const fee = accountBuy(st.account, coin, size, price, this.settings.feeRate)
    delete st.turns[coin]
    if (order.price === null) st.slippagePaid += size * bar.open * this.settings.slippage
    trades.push({ time, coin, reason: order.reason, size, price, fee, gain: 0 })
  }

  #fillGain(coin, bar, time, trades) {
    const st = this.state
    const order = st.orders[coin]
    if (!order || order.reason !== 'gain' || order.price === null || !(bar.high > order.price)) return
    delete st.orders[coin]
    this.#sell(coin, order.amount, Math.max(order.price, bar.open), 'gain', time, trades, false)
  }

  #sell(coin, size, price, reason, time, trades, slipped = true) {
    const st = this.state
    const sale = accountSell(st.account, coin, size, price, this.settings.feeRate)
    if (!sale) return
    if (reason === 'trim') st.trimLoss -= sale.gain
    if (slipped) st.slippagePaid += sale.size * price * this.settings.slippage / (1 - this.settings.slippage)
    if (!st.account.holdings[coin]) delete st.turns[coin]
    trades.push({ time, coin, reason, size: sale.size, price, fee: sale.fee, gain: sale.gain })
  }

  // The account's limits

  get #canBuy() { return this.state.status === 'running' && !this.state.paused }

  /** Dollars that may still be bought of a coin under both caps. */
  #room(coin, price) {
    const worth = Math.max(0, this.value)
    const a = this.account
    return Math.max(0, Math.min(worth * this.settings.maximumPerCoin - heldCoin(a, coin, price),
      worth * this.settings.maximumHeld - heldAll(a, this.prices)))
  }

  get #trimRoom() { return Math.max(0, Math.max(0, this.value) * this.settings.dailyTrimLoss - this.state.trimLoss) }

  /** Values the account at the bar's lows; true when that reached the loss limit for the first time. */
  #checkLows(bars) {
    const st = this.state
    const lows = { ...st.prices }
    for (const coin of Object.keys(bars)) lows[coin] = bars[coin].low
    const lowest = accountValue(st.account, lows)
    this.#noteFall(lowest)
    if (lowest <= 0) {
      this.#wipeOut()
      return true
    }
    if (st.status !== 'running' || lowest > this.lossLimitValue) return false
    st.status = 'lossLimitReached'
    return true
  }

  #noteFall(value) {
    this.state.largestFall = Math.min(1, Math.max(this.state.largestFall, 1 - value / this.state.highestValue))
  }

  #wipeOut() {
    const st = this.state
    st.account.holdings = {}
    st.account.balance = 0
    st.status = 'wipedOut'
    st.largestFall = 1
    st.orders = {}
    st.turns = {}
  }

  #dropBuys() {
    for (const coin of Object.keys(this.state.orders)) if (isBuy(this.state.orders[coin].reason)) delete this.state.orders[coin]
  }

  // Deciding

  /** The next bar's orders, from what's known at this bar's close. */
  #decide(coins, bars) {
    const st = this.state
    const s = this.settings
    for (const coin of coins) delete st.orders[coin]
    if (st.status === 'running' && this.value <= this.lossLimitValue) st.status = 'lossLimitReached'
    if (st.status === 'wipedOut') return

    if (st.status === 'lossLimitReached' && s.atLossLimit === 'close') {
      st.orders = {}
      for (const coin of sortedKeys(st.account.holdings)) {
        st.orders[coin] = { reason: 'lossLimit', amount: st.account.holdings[coin].size, price: null }
      }
      return
    }
    for (const coin of coins) {
      const h = st.account.holdings[coin]
      if (h) {
        const order = this.#decideHeld(h, coin, bars[coin])
        if (order) st.orders[coin] = order
      }
    }
    if (!this.#canBuy) {
      this.#dropBuys()
      return
    }
    // First buys only as far as there are places for new coins.
    for (const coin of Object.keys(st.orders)) if (st.orders[coin].reason === 'firstBuy') delete st.orders[coin]
    const places = Math.max(0, s.maximumCoins - Object.keys(st.account.holdings).length)
    for (const coin of this.#candidates().slice(0, places)) {
      st.orders[coin] = {
        reason: 'firstBuy',
        amount: Math.max(0, this.value) * s.maximumPerCoin * s.firstBuyShare,
        price: st.tracks[coin].average * (1 - s.firstBuyBelowAverage),
      }
    }
  }

  /** Coins not held that trade enough, the ones that move most first. */
  #candidates() {
    const st = this.state
    return Object.keys(st.tracks)
      .filter((c) => !st.account.holdings[c] && trackReady(st.tracks[c], this.settings) && dailyTraded(st.tracks[c]) >= this.settings.minimumDailyTraded)
      .sort((a, b) => dailyRange(st.tracks[b]) - dailyRange(st.tracks[a]) || (a < b ? -1 : a > b ? 1 : 0))
  }

  #decideHeld(h, coin, bar) {
    const st = this.state
    const s = this.settings
    const target = this.#sellPrice(h)
    if (s.turnDown > 0) {
      if (bar.close >= target) {
        let highest = bar.close
        const before = st.turns[coin]
        if (before?.kind === 'down') highest = Math.max(before.highest, bar.high)
        st.turns[coin] = { kind: 'down', highest }
        if (bar.close <= highest * (1 - s.turnDown)) return { reason: 'gain', amount: h.size, price: null }
        return null
      }
      if (st.turns[coin]?.kind === 'down') delete st.turns[coin]
    }
    const trim = this.#trim(h, coin, bar)
    if (trim) return trim
    if (this.#canBuy) {
      const buy = this.#laterBuy(h, coin, bar)
      if (buy) return buy
    }
    return s.turnDown > 0 ? null : { reason: 'gain', amount: h.size, price: target }
  }

  /** The price at which selling everything leaves the gain after every cost. */
  #sellPrice(h) {
    const s = this.settings
    return (paid(h) * (1 + s.gain) + Math.max(0, h.costs)) / (h.size * (1 - s.feeRate))
  }

  #heldShare(coin, price) {
    const cap = Math.max(0, this.value) * this.settings.maximumPerCoin
    return cap > 0 ? heldCoin(this.account, coin, price) / cap : 1
  }

  #laterBuy(h, coin, bar) {
    const st = this.state
    const s = this.settings
    const track = st.tracks[coin]
    const step = s.step * (1 + s.stepPerRange * (track ? dailyRange(track) : 0) + s.stepPerHeld * this.#heldShare(coin, bar.close))
    if (!(bar.close < h.averagePrice * (1 - step))) {
      delete st.turns[coin]
      return null
    }
    let lowest = bar.low
    const before = st.turns[coin]
    if (before?.kind === 'up') lowest = Math.min(before.lowest, bar.low)
    st.turns[coin] = { kind: 'up', lowest }
    if (!(bar.close >= lowest * (1 + s.turnUp))) return null
    const dollars = Math.min(paid(h) * s.laterBuyShare, this.#room(coin, bar.close))
    if (!(dollars > 0) || dollars < s.minimumOrder) return null
    return { reason: 'laterBuy', amount: dollars, price: null }
  }

  #trim(h, coin, bar) {
    const s = this.settings
    const track = this.state.tracks[coin]
    if (!(s.trimShare > 0) || !(this.#trimRoom > 0) || this.#heldShare(coin, bar.close) < s.trimFromHeldShare
      || !(bar.close <= h.averagePrice * (1 - s.trimBelowPaid)) || !track || !(bar.close < track.previousClose)) return null
    return { reason: 'trim', amount: h.size * s.trimShare, price: null }
  }
}
