import { useEffect, useState } from 'react'
import { api } from './api.js'

const format = (value, unit) => {
  if (unit === 'usd') return value.toLocaleString('en-US', { style: 'currency', currency: 'USD' })
  if (unit === 'percent') return `${(value * 100).toFixed(2)}%`
  return String(value)
}

/** A plain summary; Mux Bot draws the full dashboard with its own charts. */
export default function Overview() {
  const [board, setBoard] = useState(null)
  useEffect(() => {
    const load = () => api('dashboard').then(setBoard).catch(() => {})
    load()
    const timer = setInterval(load, 30_000)
    return () => clearInterval(timer)
  }, [])
  if (!board) return <p>Loading…</p>
  if (!board.figures.length) return <p>The desk starts at its first check, which Mux Bot runs once you press Start.</p>
  const trades = board.tables[0]?.rows ?? []
  return (
    <section>
      <div className="figures">
        {board.figures.map((f) => (
          <div key={f.id} className="figure">
            <span>{f.label}</span>
            <strong>{format(f.value, f.unit)}</strong>
            {board.sample && <em>Sample data</em>}
          </div>
        ))}
      </div>
      <h2>Latest from the team</h2>
      {board.feed.length === 0 ? <p>Nothing yet.</p> : (
        <ul className="feed">{board.feed.slice(0, 10).map((m, i) => <li key={i}><b>{m.bot}</b> {m.text}</li>)}</ul>
      )}
      <h2>Trades</h2>
      {trades.length === 0 ? <p>None yet.</p> : (
        <table>
          <thead><tr><th>When</th><th>Coin</th><th>What</th><th>Price</th><th>Gain or loss</th></tr></thead>
          <tbody>{trades.slice(0, 20).map((t, i) => (
            <tr key={i}><td>{new Date(t.time).toLocaleString()}</td><td>{t.coin}</td><td>{t.what}</td><td>{format(t.price, 'usd')}</td><td>{format(t.result, 'usd')}</td></tr>
          ))}</tbody>
        </table>
      )}
    </section>
  )
}
