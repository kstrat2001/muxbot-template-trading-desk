import { useEffect, useState } from 'react'
import { api } from './api.js'
import Overview from './Overview.jsx'
import Strategy from './Strategy.jsx'
import Prompts from './Prompts.jsx'

const PAGES = { overview: 'Desk', strategy: 'Strategy', prompts: 'What the bots are told' }

export default function App() {
  const [page, setPage] = useState('overview')
  const [pending, setPending] = useState(null)
  const refresh = () => api('pending').then((p) => setPending(p.change)).catch(() => {})
  useEffect(() => { refresh() }, [])

  return (
    <main>
      <header>
        <h1>Trading desk</h1>
        <nav>
          {Object.entries(PAGES).map(([id, title]) => (
            <button key={id} className={page === id ? 'on' : ''} onClick={() => setPage(id)}>{title}</button>
          ))}
        </nav>
      </header>
      <p className="notice">Every trade here is simulated: no real money is used and no order is placed. The prices are made up. Simulated results leave out costs a real account pays and don’t predict future results. This isn’t financial advice.</p>
      {pending && (
        <p className="pending">
          <strong>{pending.title}</strong> is waiting for your Approve in Mux Bot. {pending.summary}
        </p>
      )}
      {page === 'overview' && <Overview />}
      {page === 'strategy' && <Strategy onProposed={refresh} />}
      {page === 'prompts' && <Prompts onProposed={refresh} />}
    </main>
  )
}
