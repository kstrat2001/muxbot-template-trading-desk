// Made-up prices for made-up coins, so the desk works with no price source
// and nobody mistakes a figure for a real one. Every hour's bar is the same
// each time it's asked for: a seeded walk from a fixed start.

export const SAMPLE_COINS = {
  // Names no real coin uses, so no figure reads as a real market's.
  'SAMPLE-A': { start: 420, move: 0.011 },
  'SAMPLE-B': { start: 38, move: 0.016 },
  'SAMPLE-C': { start: 2.6, move: 0.021 },
  'SAMPLE-D': { start: 0.84, move: 0.027 },
}

const HOUR = 3600
/** The first hour there are prices for: 2026-01-01 00:00 UTC. */
export const SAMPLE_START = Date.UTC(2026, 0, 1) / 1000

const walks = new Map()

function mulberry32(seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function seedOf(coin) {
  let h = 2166136261
  for (const ch of coin) h = Math.imul(h ^ ch.charCodeAt(0), 16777619)
  return h
}

/** The coin's bars from SAMPLE_START up to and including `hours` hours in. */
function walkTo(coin, hours) {
  const { start, move } = SAMPLE_COINS[coin]
  let w = walks.get(coin)
  if (!w) {
    w = { random: mulberry32(seedOf(coin)), bars: [], price: start, level: start }
    walks.set(coin, w)
  }
  while (w.bars.length <= hours) {
    const r = w.random
    const open = w.price
    // A walk that drifts back toward a slowly wandering level, with now and
    // then a sharp drop, so there is something to trade on.
    w.level *= 1 + (r() - 0.5) * move * 0.2
    const pull = Math.log(w.level / open) * 0.02
    const shock = r() < 0.004 ? -(0.04 + r() * 0.08) : 0
    const change = pull + (r() - 0.5) * 2 * move + shock
    const close = open * Math.exp(change)
    const high = Math.max(open, close) * (1 + r() * move * 0.5)
    const low = Math.min(open, close) * (1 - r() * move * 0.5)
    const volume = 2_000_000 * (0.5 + r()) * (1 + Math.abs(change) / move)
    w.bars.push({ open, high, low, close, volume })
    w.price = close
  }
  return w.bars
}

/** Each coin's bar for the hour starting at `time` (seconds), or none before SAMPLE_START. */
export function sampleBars(time) {
  const hours = Math.floor((time - SAMPLE_START) / HOUR)
  if (hours < 0) return {}
  const bars = {}
  for (const coin of Object.keys(SAMPLE_COINS)) bars[coin] = { ...walkTo(coin, hours)[hours] }
  return bars
}

/** A small steady funding rate, so holding has a cost. */
export function sampleFunding() {
  return Object.fromEntries(Object.keys(SAMPLE_COINS).map((coin) => [coin, 0.00001]))
}
