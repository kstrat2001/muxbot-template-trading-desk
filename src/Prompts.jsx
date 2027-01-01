import { useEffect, useState } from 'react'
import { api } from './api.js'

/** Each bot's darkmux role prompt, from the project's .darkmux/roles. */
export default function Prompts({ onProposed }) {
  const [prompts, setPrompts] = useState(null)
  const [message, setMessage] = useState('')
  useEffect(() => { api('prompts').then((p) => setPrompts(p.prompts)).catch((e) => setMessage(e.message)) }, [])
  if (!prompts) return <p>{message || 'Loading…'}</p>
  const edit = (role, text) => setPrompts(prompts.map((p) => (p.role === role ? { ...p, text } : p)))
  const propose = async (p) => {
    try {
      await api(`prompts/${p.role}`, { text: p.text })
      setMessage(`Sent. Approve it in Mux Bot, and ${p.name} uses it from the next check.`)
      onProposed()
    } catch (e) { setMessage(e.message) }
  }
  return (
    <section>
      <p>What each bot is told. A bot can only advise: what it may do is set by darkmux, not here.</p>
      {prompts.map((p) => (
        <div key={p.role} className="prompt">
          <h2>{p.name}</h2>
          <textarea rows={10} value={p.text} onChange={(e) => edit(p.role, e.target.value)} />
          <button onClick={() => propose(p)}>Send for approval</button>
        </div>
      ))}
      {message && <p>{message}</p>}
    </section>
  )
}
