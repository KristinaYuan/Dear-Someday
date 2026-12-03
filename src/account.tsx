import { useEffect, useId, useRef, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { Link, useOutletContext } from 'react-router-dom'
import type { Session } from '@supabase/supabase-js'
import { api, message, states } from './api'
import type { Item, State } from './api'
import { accountName, Avatar, ErrorNote, Pending, useApp, useLoad, useRefreshOnReturn } from './common'

type Count = { label: string; total: number; to: string; tone?: string }

function Breakdown({ title, rows, maximum }: { title: string; rows: Count[]; maximum: number }) {
  return <section className="panel account-breakdown">
    <h2>{title}</h2>
    <ul>{rows.map(({ label, total, to, tone }) => <li key={to}>
      <Link to={to} className={tone === 'pink' ? 'pink' : undefined}>
        <span>{label}</span>
        <span className="account-bar" aria-hidden="true"><span style={{ width: `${100 * total / maximum}%` }} /></span>
        <strong>{total}</strong>
      </Link>
    </li>)}</ul>
  </section>
}

function AccountMenu({ name, avatar, signOut }: { name: string; avatar?: string; signOut: () => Promise<void> }) {
  const listId = useId()
  const container = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!open) return
    function dismissOutside(event: PointerEvent) {
      if (event.target instanceof Node && !container.current?.contains(event.target)) setOpen(false)
    }
    document.addEventListener('pointerdown', dismissOutside)
    return () => document.removeEventListener('pointerdown', dismissOutside)
  }, [open])

  async function logOut() {
    setBusy(true)
    setError('')
    try { await signOut() } catch (failure) { setError(message(failure)) } finally { setBusy(false) }
  }

  return <div className="account-menu" ref={container} onBlur={(event) => {
    if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setOpen(false)
  }} onKeyDown={(event) => {
    if (open && event.key === 'Escape') { setOpen(false); trigger.current?.focus() }
  }}>
    <button type="button" className="account-identity" ref={trigger} aria-expanded={open} aria-controls={listId} onClick={() => setOpen(!open)}>
      <Avatar name={name} src={avatar} /><span className="account-identity-name" title={name}>{name}</span><ChevronDown size={16} aria-hidden="true" />
    </button>
    <div id={listId} className="account-menu-items" hidden={!open}>
      <Link to="/settings">Go to settings</Link>
      <button type="button" disabled={busy} onClick={logOut}>Log out</button>
      <ErrorNote error={error} />
    </div>
  </div>
}

export function Account() {
  const { session, signOut } = useOutletContext<{ session: Session; signOut: () => Promise<void> }>()
  const { setup, avatar } = useApp()
  const name = accountName(setup.profile, session.user.email)
  const result = useLoad((signal) => api<Item[]>('catalog', { view: 'archive' }, signal), 'account')
  useRefreshOnReturn(result.retry, 15000)

  const visibleCount = result.data?.length ?? 0
  const byStatus: Record<State, number> = { draft: 0, grace: 0, sealed: 0, ready: 0, opened: 0 }
  const byCollection = new Map<string, number>()
  let favorites = 0
  let withAttachments = 0

  for (const item of result.data ?? []) {
    byStatus[item.state]++
    if (item.favorite) favorites++
    if (item.hasFiles) withAttachments++

    // This is the same public metadata boundary used by the Archive collection filter.
    if (item.title !== undefined) {
      const key = item.collection ?? 'none'
      byCollection.set(key, (byCollection.get(key) ?? 0) + 1)
    }
  }

  const statusRows = (Object.keys(byStatus) as State[]).map((state) => ({
    label: states[state], total: byStatus[state], to: `/archive?state=${state}`,
    tone: state === 'ready' || state === 'opened' ? 'pink' : 'blue',
  }))
  const collectionRows = [...setup.collections, { id: 'none', name: 'Uncategorized', color: 'paper' }]
    .map(({ id, name, color }) => ({ label: name, total: byCollection.get(id) ?? 0, to: `/archive?collection=${id}`, tone: color }))
    .filter(({ total }) => total > 0)

  return <>
    <div className="page-heading account-heading">
      <h1>Account statistics</h1>
      <AccountMenu name={name} avatar={avatar} signOut={signOut} />
    </div>
    {!result.data ? <Pending error={result.error} retry={result.retry} /> : <>
      <div className="stats">
        <Link to="/archive"><strong>{visibleCount}</strong><span>Capsules</span></Link>
        <Link to="/archive?favorites=true"><strong>{favorites}</strong><span>Favorites</span></Link>
        <Link to="/archive?files=true"><strong>{withAttachments}</strong><span>With attachments</span></Link>
      </div>
      <div className="account-breakdowns">
        <Breakdown title="By status" rows={statusRows} maximum={Math.max(1, visibleCount)} />
        {collectionRows.length > 0 && <Breakdown title="By collection" rows={collectionRows} maximum={visibleCount} />}
      </div>
    </>}
  </>
}
