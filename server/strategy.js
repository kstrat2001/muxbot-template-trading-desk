// The desk's strategy as people set it, and the engine settings it becomes.
// The values are plain starting points, not results from any test.

export const APPETITES = {
  careful: { maxPerCoinPercent: 25, firstBuyDipPercent: 2, maxHeldMultiple: 0.75, lossLimitPercent: 15, askMovePercent: 2, unclearNews: 'pause' },
  balanced: { maxPerCoinPercent: 35, firstBuyDipPercent: 1.5, maxHeldMultiple: 1, lossLimitPercent: 20, askMovePercent: 3, unclearNews: 'keep_buying' },
  bold: { maxPerCoinPercent: 50, firstBuyDipPercent: 1, maxHeldMultiple: 1.5, lossLimitPercent: 25, askMovePercent: 4.5, unclearNews: 'keep_buying' },
}

export const DEFAULT_STRATEGY = { ...APPETITES.balanced, note: '' }

const LIMITS = {
  maxPerCoinPercent: [5, 100],
  firstBuyDipPercent: [0.2, 10],
  maxHeldMultiple: [0.1, 3],
  lossLimitPercent: [5, 50],
  askMovePercent: [0.5, 20],
}

/** The problems with a strategy, by key; empty when it can be used. */
export function strategyProblems(s) {
  const problems = []
  if (typeof s !== 'object' || s === null || Array.isArray(s)) return ['(strategy): must be an object']
  const known = [...Object.keys(LIMITS), 'unclearNews', 'note']
  for (const key of Object.keys(s)) if (!known.includes(key)) problems.push(`${key}: unknown key`)
  for (const [key, [lo, hi]] of Object.entries(LIMITS)) {
    if (!(key in s)) problems.push(`${key}: missing`)
    else if (typeof s[key] !== 'number' || !(s[key] >= lo && s[key] <= hi)) problems.push(`${key}: must be ${lo} to ${hi}`)
  }
  if (!['pause', 'keep_buying'].includes(s.unclearNews)) problems.push('unclearNews: must be pause or keep_buying')
  if (typeof s.note !== 'string' || s.note.length > 500) problems.push('note: must be text, at most 500 characters')
  return problems
}

/** The appetite whose values these are, or null once one was changed. */
export function appetiteOf(s) {
  for (const [name, values] of Object.entries(APPETITES)) {
    if (Object.entries(values).every(([k, v]) => s[k] === v)) return name
  }
  return null
}

export function engineSettings(s) {
  return {
    barMinutes: 60, averageDays: 1, rangeDays: 7,
    minimumDailyTraded: 5_000_000, maximumCoins: 8,
    firstBuyBelowAverage: s.firstBuyDipPercent / 100, firstBuyShare: 0.2,
    step: 0.015, stepPerRange: 0.3, stepPerHeld: 1, turnUp: 0.005, laterBuyShare: 0.8,
    gain: 0.012, turnDown: 0.002,
    maximumPerCoin: s.maxPerCoinPercent / 100, maximumHeld: s.maxHeldMultiple,
    trimFromHeldShare: 0.8, trimBelowPaid: 0.1, trimShare: 0.1, dailyTrimLoss: 0.005,
    lossLimit: s.lossLimitPercent / 100, atLossLimit: 'hold',
    feeRate: 0.00045, slippage: 0.0005, minimumOrder: 10,
  }
}
