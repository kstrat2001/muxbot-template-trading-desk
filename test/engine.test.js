import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Engine, EngineProblem } from '../server/engine.js'

// One bar a day, round numbers and no costs unless a test sets them. For
// tests only: nobody has shown these values to be any good.
function plain(change = {}) {
  return {
    barMinutes: 1440, averageDays: 2, rangeDays: 2, minimumDailyTraded: 0, maximumCoins: 1,
    firstBuyBelowAverage: 0.1, firstBuyShare: 0.1, step: 0.1, stepPerRange: 0, stepPerHeld: 0,
    turnUp: 0.02, laterBuyShare: 1, gain: 0.1, turnDown: 0, maximumPerCoin: 1, maximumHeld: 1,
    trimFromHeldShare: 1, trimBelowPaid: 1, trimShare: 0, dailyTrimLoss: 0,
    lossLimit: 0.9, atLossLimit: 'hold', feeRate: 0, slippage: 0, minimumOrder: 1, ...change,
  }
}

const bar = (open, high, low, close, volume = 100_000) => ({ open, high, low, close, volume })
const flat = (p, volume = 100_000) => bar(p, p, p, p, volume)
const close = (a, b) => Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(a), Math.abs(b))
const reasons = (trades) => trades.map((t) => t.reason)

/** Feeds days in order. */
class Desk {
  constructor(settings, balance = 10_000) { this.engine = new Engine(settings, balance); this.day = 0 }
  add(bars, funding = {}) {
    const one = 'open' in bars
    const trades = this.engine.add(one ? { A: bars } : bars, one ? { A: funding } : funding, this.day * 86_400)
    this.day += 1
    return trades
  }
  copy() {
    const d = new Desk(plain())
    d.engine = Engine.restore(this.engine.state)
    d.day = this.day
    return d
  }
  /** Three quiet days at 100, so a first buy rests at 90, then the buy: 1,000 dollars at 90. */
  buyFirst() {
    for (let i = 0; i < 3; i++) this.add(flat(100))
    const trades = this.add(bar(100, 100, 89, 95))
    assert.deepEqual(reasons(trades), ['firstBuy'])
    assert.equal(trades[0].price, 90)
  }
}

test('a resting buy fills only when the price passes through it', () => {
  const desk = new Desk(plain())
  for (let i = 0; i < 3; i++) assert.deepEqual(desk.add(flat(100)), [])
  const touched = desk.copy()
  assert.deepEqual(touched.add(bar(100, 100, 90, 95)), [], "a touch isn't a fill")
  assert.equal(desk.add(bar(100, 100, 89.99, 95))[0].price, 90)
  assert.ok(close(desk.engine.account.holdings.A.size * desk.engine.account.holdings.A.averagePrice, 1_000))
})

test('new settings keep the account', () => {
  const desk = new Desk(plain())
  desk.buyFirst()
  const account = structuredClone(desk.engine.account)
  desk.engine.change(plain({ firstBuyShare: 0.5 }))
  assert.deepEqual(desk.engine.account, account)
  assert.equal(desk.engine.settings.firstBuyShare, 0.5)
  assert.throws(() => desk.engine.change(plain({ barMinutes: 60 })), EngineProblem, "the bar length can't change")
})

test('nothing is bought before there are enough prices', () => {
  const desk = new Desk(plain())
  desk.add(flat(100))
  desk.add(flat(100))
  assert.deepEqual(desk.add(bar(100, 100, 50, 60)), [])
})

test('a decision never uses its own bar', () => {
  const desk = new Desk(plain())
  desk.buyFirst()
  assert.deepEqual(desk.add(bar(90, 90, 70, 75)), [])
  const trades = desk.add(bar(77, 78, 76, 78))
  assert.deepEqual(reasons(trades), ['laterBuy'])
  assert.equal(trades[0].price, 77)
})

test('a later buy waits for a turn upward', () => {
  const desk = new Desk(plain())
  desk.buyFirst()
  assert.deepEqual(desk.add(bar(80, 80, 70, 70)), [])
  assert.deepEqual(desk.add(bar(70, 70, 60, 60)), [], 'still falling')
  assert.deepEqual(desk.add(bar(60, 62, 60, 62)), [], 'the turn is seen at this close')
  assert.deepEqual(reasons(desk.add(flat(62))), ['laterBuy'])
  const h = desk.engine.account.holdings.A
  assert.ok(close(h.size * h.averagePrice, 2_000))
})

test('a wider step waits for a further fall', () => {
  const near = new Desk(plain())
  const far = new Desk(plain({ stepPerHeld: 20 }))
  near.buyFirst()
  far.buyFirst()
  near.add(bar(80, 80, 70, 75))
  far.add(bar(80, 80, 70, 75))
  assert.deepEqual(reasons(near.add(flat(75))), ['laterBuy'])
  assert.deepEqual(far.add(flat(75)), [])
})

test('a sale leaves the gain after every cost', () => {
  const desk = new Desk(plain({ feeRate: 0.01 }))
  for (let i = 0; i < 3; i++) desk.add(flat(100))
  desk.add(bar(100, 100, 89, 90), 0.002)
  assert.equal(desk.engine.account.fundingPaid, 0, 'bought after it fell due')
  desk.add(flat(90), 0.002)
  assert.deepEqual(reasons(desk.add(bar(90, 200, 90, 100))), ['gain'])
  assert.ok(close(desk.engine.account.balance, 10_100))
  assert.deepEqual(desk.engine.account.holdings, {})
  assert.ok(desk.engine.account.fundingPaid > 0)
})

test('a gain can run until it turns', () => {
  const desk = new Desk(plain({ turnDown: 0.05 }))
  desk.buyFirst()
  assert.deepEqual(desk.add(bar(95, 120, 95, 120)), [], 'past the gain, still rising')
  assert.deepEqual(desk.add(bar(120, 130, 120, 130)), [])
  assert.deepEqual(desk.add(bar(130, 130, 120, 120)), [], 'the turn is seen at this close')
  const trades = desk.add(flat(118))
  assert.deepEqual(reasons(trades), ['gain'])
  assert.equal(trades[0].price, 118)
})

test('no buy crosses a cap', () => {
  const desk = new Desk(plain({ maximumPerCoin: 0.5, maximumHeld: 0.6, maximumCoins: 2, firstBuyShare: 1, laterBuyShare: 10, turnUp: 0 }))
  for (let i = 0; i < 3; i++) desk.add({ A: flat(100), B: flat(100) })
  assert.equal(desk.add({ A: bar(100, 100, 89, 90), B: bar(100, 100, 89, 90) }).length, 2)
  const paidOf = (c) => desk.engine.account.holdings[c].size * desk.engine.account.holdings[c].averagePrice
  assert.ok(close(paidOf('A'), 5_000))
  assert.ok(paidOf('B') <= 1_000.001)
  let price = 90
  for (let i = 0; i < 8; i++) {
    price *= 0.9
    assert.ok(desk.add({ A: flat(price), B: flat(price) }).every((t) => t.coin === 'B'), 'A is at its cap')
    const total = Object.values(desk.engine.account.holdings).reduce((t, h) => t + h.size * h.averagePrice, 0)
    assert.ok(total <= 6_000.001)
  }
})

test("a stuck position is trimmed within the day's allowance", () => {
  const engine = new Engine(plain({ barMinutes: 60, averageDays: 1, rangeDays: 1, firstBuyShare: 1, maximumPerCoin: 0.5,
    trimFromHeldShare: 0.8, trimBelowPaid: 0.2, trimShare: 0.02, dailyTrimLoss: 0.01 }), 10_000)
  let hour = 0
  const next = (one) => engine.add({ A: one }, {}, hour++ * 3600)
  while (hour < 48) next(flat(100))
  assert.equal(next(bar(100, 100, 89, 89)).length, 1)
  const trades = []
  for (let p = 70; p > 50; p -= 1) trades.push(...next(flat(p)))
  const trims = trades.filter((t) => t.reason === 'trim')
  assert.ok(trims.length > 1 && trims.length === trades.length)
  const lost = -trims.reduce((t, x) => t + x.gain, 0)
  assert.ok(lost > 0 && lost <= 100, `at most 1 percent of the account in a day, lost ${lost}`)
  assert.ok(engine.account.holdings.A)
})

test('the loss limit stops buying and closes when chosen', () => {
  for (const choice of ['hold', 'close']) {
    const desk = new Desk(plain({ firstBuyShare: 1, lossLimit: 0.2, atLossLimit: choice, slippage: 0.01 }))
    desk.buyFirst()
    assert.deepEqual(desk.add(bar(90, 90, 70, 85)), [], 'reached during the bar; nothing trades on that bar')
    assert.equal(desk.engine.status, 'lossLimitReached')
    const next = desk.add(flat(80))
    if (choice === 'close') {
      assert.deepEqual(reasons(next), ['lossLimit'])
      assert.ok(close(next[0].price, 79.2), 'less slippage')
      assert.deepEqual(desk.engine.account.holdings, {})
    } else {
      assert.deepEqual(next, [])
      assert.deepEqual(reasons(desk.add(bar(80, 100, 80, 100))), ['gain'], 'still sold at its gain')
    }
    for (let i = 0; i < 4; i++) assert.ok(desk.add(bar(100, 100, 30, 100)).every((t) => !t.reason.endsWith('Buy')))
  }
})

test('a bar that could be either counts the loss', () => {
  const desk = new Desk(plain({ firstBuyShare: 1, lossLimit: 0.2 }))
  desk.buyFirst()
  assert.deepEqual(desk.add(bar(90, 200, 60, 90)), [])
  assert.equal(desk.engine.status, 'lossLimitReached')
})

test('the largest fall counts the lows', () => {
  const desk = new Desk(plain({ firstBuyShare: 1 }))
  desk.buyFirst()
  desk.add(bar(95, 95, 45, 95))
  assert.ok(close(desk.engine.largestFall, 1 - 0.5 / (95 / 90)))
})

test('an account worth nothing stays at zero', () => {
  const desk = new Desk(plain({ firstBuyShare: 1, maximumPerCoin: 1.5, maximumHeld: 1.5 }))
  desk.buyFirst()
  desk.add(bar(90, 90, 20, 90))
  assert.equal(desk.engine.status, 'wipedOut')
  assert.equal(desk.engine.value, 0)
  for (let i = 0; i < 5; i++) assert.deepEqual(desk.add(bar(100, 200, 10, 100)), [])
  assert.equal(desk.engine.value, 0)
  assert.equal(desk.engine.largestFall, 1)
})

test('pausing stops buys only, including ones already waiting', () => {
  const desk = new Desk(plain())
  for (let i = 0; i < 3; i++) desk.add(flat(100))
  desk.engine.pause()
  assert.deepEqual(desk.add(bar(100, 100, 80, 95)), [])
  desk.engine.resume()
  desk.add(flat(100))
  assert.deepEqual(reasons(desk.add(bar(100, 100, 80, 95))), ['firstBuy'])
  desk.engine.pause()
  assert.deepEqual(reasons(desk.add(bar(95, 150, 95, 100))), ['gain'])
})

test('coins that move most come first, and thin ones never', () => {
  const desk = new Desk(plain({ minimumDailyTraded: 50_000 }))
  for (let i = 0; i < 3; i++) {
    desk.add({ calm: bar(100, 101, 99, 100), lively: bar(100, 110, 90.5, 100), thin: bar(100, 150, 91, 100, 100) })
  }
  const dip = bar(100, 100, 50, 80)
  assert.deepEqual(desk.add({ calm: dip, lively: dip, thin: dip }).map((t) => t.coin), ['lively'])
})

test('a delisted coin is sold at its last price', () => {
  const desk = new Desk(plain())
  desk.buyFirst()
  assert.equal(desk.engine.delist('A', 0, desk.day * 86_400).reason, 'delisted')
  assert.ok(close(desk.engine.value, 9_000), 'all of what was paid is lost')
})

test('the books balance, and the same prices give the same result', () => {
  // A seeded random walk, saved and reopened half way.
  function walk(saveAt) {
    let seed = 42n
    const random = () => {
      seed = (seed * 6364136223846793005n + 1442695040888963407n) & 0xffffffffffffffffn
      return Number(seed >> 33n) / 2 ** 31
    }
    let engine = new Engine(plain({ barMinutes: 60, averageDays: 1, rangeDays: 2, maximumCoins: 2, firstBuyBelowAverage: 0.01,
      step: 0.02, stepPerRange: 0.1, turnUp: 0.002, gain: 0.01, maximumPerCoin: 0.6, maximumHeld: 1,
      trimFromHeldShare: 0.7, trimBelowPaid: 0.05, trimShare: 0.1, dailyTrimLoss: 0.01, feeRate: 0.0005, slippage: 0.001 }), 10_000)
    const prices = { A: 100, B: 20, C: 3 }
    const trades = []
    for (let hour = 0; hour < 3000; hour++) {
      const bars = {}
      for (const coin of Object.keys(prices).sort()) {
        const open = prices[coin]
        const c = open * (1 + (random() - 0.5) * 0.03)
        bars[coin] = bar(open, Math.max(open, c) * (1 + random() * 0.005), Math.min(open, c) * (1 - random() * 0.005), c)
        prices[coin] = c
      }
      trades.push(...engine.add(bars, { A: 0.00001, B: -0.00001 }, hour * 3600))
      if (hour === saveAt) engine = Engine.restore(JSON.parse(JSON.stringify(engine.state)))
    }
    return { engine, trades }
  }
  const { engine, trades } = walk(null)
  for (const r of ['firstBuy', 'laterBuy', 'gain', 'trim']) assert.ok(trades.some((t) => t.reason === r), r)
  const a = engine.account
  const open = Object.entries(a.holdings).reduce((t, [c, h]) => t + h.size * (engine.prices[c] - h.averagePrice), 0)
  assert.ok(close(engine.value, 10_000 + trades.reduce((t, x) => t + x.gain - x.fee, 0) - a.fundingPaid + open))
  const again = walk(1500)
  assert.deepEqual(again.engine.state, engine.state)
  assert.deepEqual(again.trades, trades)
})

test('bad settings and times are refused by name', () => {
  assert.throws(() => new Engine(plain({ step: 0, gain: -1 }), 1), (e) => e.kind === 'settings' && e.detail.join() === 'step,gain')
  assert.throws(() => new Engine(plain(), 0), (e) => e.kind === 'startingBalance')
  assert.throws(() => new Engine(plain({ stepp: 1 }), 1), (e) => e.detail.includes('stepp'))
  const engine = new Engine(plain(), 1)
  engine.add({}, {}, 86_400)
  assert.throws(() => engine.add({}, {}, 86_400), (e) => e.kind === 'time')
  assert.throws(() => engine.add({}, {}, 90_000), (e) => e.kind === 'time')
})

test("prices that can't be real are skipped", () => {
  const desk = new Desk(plain())
  desk.buyFirst()
  assert.deepEqual(desk.add(bar(95, 90, 100, 95)), [])
  assert.deepEqual(desk.add(bar(95, NaN, 90, 95)), [])
  assert.deepEqual(desk.add(bar(0, 200, 0, 95)), [])
  assert.equal(desk.engine.prices.A, 95)
})

test('prices with no pattern earn nothing', () => {
  // Random walks with no costs: any steady gain would mean the engine sees
  // prices it couldn't have known. Each bar is 20 small moves.
  let seed = 7n
  const changes = []
  for (let run = 0; run < 300; run++) {
    const engine = new Engine(plain({ barMinutes: 60, averageDays: 1, rangeDays: 1, firstBuyBelowAverage: 0.01, firstBuyShare: 0.3,
      step: 0.02, turnUp: 0.003, gain: 0.01 }), 10_000)
    let price = 100
    for (let hour = 0; hour < 20 * 24; hour++) {
      const one = flat(price)
      for (let i = 0; i < 20; i++) {
        seed = (seed * 6364136223846793005n + 1442695040888963407n) & 0xffffffffffffffffn
        price *= seed >> 63n === 0n ? 1.002 : 0.998
        one.high = Math.max(one.high, price)
        one.low = Math.min(one.low, price)
      }
      one.close = price
      engine.add({ A: one }, {}, hour * 3600)
    }
    changes.push(engine.value / 10_000 - 1)
  }
  const m = changes.reduce((a, b) => a + b, 0) / 300
  const spread = Math.sqrt(changes.reduce((t, c) => t + (c - m) ** 2, 0) / 299)
  assert.ok(spread > 0.02, 'it did trade')
  assert.ok(Math.abs(m) < 3 * spread / Math.sqrt(300), `mean ${m}, spread ${spread}`)
})
