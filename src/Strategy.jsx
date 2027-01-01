import { useEffect, useState } from 'react'
import { api } from './api.js'

const APPETITES = {
  careful: { maxPerCoinPercent: 25, firstBuyDipPercent: 2, maxHeldMultiple: 0.75, lossLimitPercent: 15, askMovePercent: 2, unclearNews: 'pause' },
  balanced: { maxPerCoinPercent: 35, firstBuyDipPercent: 1.5, maxHeldMultiple: 1, lossLimitPercent: 20, askMovePercent: 3, unclearNews: 'keep_buying' },
  bold: { maxPerCoinPercent: 50, firstBuyDipPercent: 1, maxHeldMultiple: 1.5, lossLimitPercent: 25, askMovePercent: 4.5, unclearNews: 'keep_buying' },
}

const SLIDERS = [
  ['maxPerCoinPercent', 'Most in one coin', 5, 100, 1, '% of the account'],
  ['maxHeldMultiple', 'Most held in all', 0.1, 3, 0.05, '× the account'],
  ['firstBuyDipPercent', 'Dip before the first buy', 0.2, 10, 0.1, '% below the average'],
  ['lossLimitPercent', 'Loss limit', 5, 50, 1, '% fall stops buying'],
  ['askMovePercent', 'Risk Watch asks about moves over', 0.5, 20, 0.5, '% in a day'],
]

export default function Strategy({ onProposed }) {
  const [strategy, setStrategy] = useState(null)
  const [message, setMessage] = useState('')
  useEffect(() => { api('settings').then((s) => setStrategy(s.strategy)).catch((e) => setMessage(e.message)) }, [])
  if (!strategy) return <p>{message || 'Loading…'}</p>
  const set = (key, value) => setStrategy({ ...strategy, [key]: value })
  const propose = async () => {
    try {
      await api('settings', { strategy })
      setMessage('Sent. Approve it in Mux Bot to use it: the card shows how it would have done on the same prices.')
      onProposed()
    } catch (e) { setMessage(e.message) }
  }
  return (
    <section>
      <p>Pick a risk appetite, then adjust. The limits are kept by the desk’s code, never by what the bots are told. These values are examples until tested.</p>
      <div className="appetites">
        {Object.entries(APPETITES).map(([name, values]) => (
          <button key={name} onClick={() => setStrategy({ ...values, note: strategy.note })}>{name[0].toUpperCase() + name.slice(1)}</button>
        ))}
      </div>
      {SLIDERS.map(([key, label, min, max, step, unit]) => (
        <label key={key} className="slider">
          <span>{label}: <b>{strategy[key]}</b> {unit}</span>
          <input type="range" min={min} max={max} step={step} value={strategy[key]} onChange={(e) => set(key, Number(e.target.value))} />
        </label>
      ))}
      <label className="slider">
        <span>When the news is unclear</span>
        <select value={strategy.unclearNews} onChange={(e) => set('unclearNews', e.target.value)}>
          <option value="keep_buying">Keep buying</option>
          <option value="pause">Advise a pause</option>
        </select>
      </label>
      <label className="slider">
        <span>Your note to the team</span>
        <textarea maxLength={500} value={strategy.note} onChange={(e) => set('note', e.target.value)} />
      </label>
      <button className="primary" onClick={propose}>Send for approval</button>
      {message && <p>{message}</p>}
    </section>
  )
}
