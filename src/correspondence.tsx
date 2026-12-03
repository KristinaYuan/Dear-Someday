import { useMemo, useState } from 'react'
import type { FormEvent, PointerEvent } from 'react'
import { Minus, Plus, Search } from 'lucide-react'
import { Link } from 'react-router-dom'
import { api, formatDate, message, titleOf } from './api'
import type { Item, Relation, Thread } from './api'
import { Button, Confirm, Empty, ErrorNote, Modal, Pending, useApp, useLoad, useRefreshOnReturn } from './common'

const relationNames: Record<string, string> = { reference: 'Reference', quote: 'Quotation', embed: 'Embedded card', future: 'Future reply' }
function RelationList({ relations }: { relations: Relation[] }) {
  return <ul className="relation-list">{relations.map(({ source, target, kind }) => <li key={JSON.stringify([source.id, source.reply, target.id, target.reply, kind])}>
    <Link to={`/capsule/${source.id}${source.reply ? `#reply-${source.reply}` : ''}`}>{source.serial} {titleOf(source)}</Link>
    <span className="muted">{relationNames[kind]}</span>
    <Link to={`/capsule/${target.id}${target.reply ? `#reply-${target.reply}` : ''}`}>{target.serial} {titleOf(target)}</Link>
  </li>)}</ul>
}
type Published = { id: string; capsule: string; title: string; serial: string; publishedAt: string }
export function Correspondence() {
  const { setup } = useApp()
  const threads = useLoad((signal) => api<Thread[]>('threads', {}, signal), 'threads')
  const correspondence = useLoad((signal) => api<{ replies: Published[]; links: Relation[] }>('correspondence', {}, signal), 'correspondence')
  const [selected, select] = useState<Partial<Thread>>()
  const [remove, setRemove] = useState<Thread>()
  const [member, setMember] = useState<Thread>()
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const matches = useLoad((signal) => member ? api<Item[]>('references', { q: query }, signal) : Promise.resolve([]), `${member?.id}:${query}`)
  useRefreshOnReturn(() => { threads.retry(); correspondence.retry() }, 15000)
  async function change(values: object, close?: () => void) {
    setBusy(true); setError('')
    try { await api('thread', values); threads.retry(); close?.() }
    catch (failure) { setError(message(failure)) } finally { setBusy(false) }
  }
  function save(event: FormEvent) { event.preventDefault(); void change(selected!, () => select(undefined)) }
  return <>
    <div className="page-heading"><h1>Correspondence</h1><Button className="primary" onClick={() => { setError(''); select({ name: '' }) }}>New thread</Button></div>
    <ErrorNote error={error} />
    <section><h2>Threads</h2>{!threads.data ? <Pending error={threads.error} retry={threads.retry} /> : !threads.data.length ? <Empty>No threads yet.</Empty> :
      <div className="thread-list">{threads.data.map((thread) => <article className="panel" key={thread.id}>
        <div className="section-heading"><h3>{thread.name}</h3><div className="actions"><Button disabled={busy} onClick={() => { setMember(thread); setQuery(''); setError('') }}>Add capsule</Button>
          <Button disabled={busy} onClick={() => { setError(''); select(thread) }}>Rename</Button><Button disabled={busy} onClick={() => setRemove(thread)}>Delete</Button></div></div>
        {thread.members.length ? <ul className="member-list">{thread.members.map((item) => <li key={item.id}>
          <Link to={`/capsule/${item.id}`}>{item.serial} {titleOf(item)}</Link>
          <Button disabled={busy} onClick={() => change({ id: thread.id, op: 'remove', member: item.id })}>Remove</Button></li>)}</ul> : <p className="muted">No visible capsules.</p>}
      </article>)}</div>}</section>
    {!correspondence.data ? <Pending error={correspondence.error} retry={correspondence.retry} /> : <>
      <section><h2>Replies</h2>{correspondence.data.replies.length ? <ul className="relation-list">{correspondence.data.replies.map((reply) => <li key={reply.id}>
        <Link to={`/capsule/${reply.capsule}#reply-${reply.id}`}>{reply.serial} {titleOf({ ...reply, state: 'opened' })}</Link><span className="muted">{formatDate(reply.publishedAt, setup.profile.timezone)}</span>
      </li>)}</ul> : <Empty>No replies yet.</Empty>}</section>
      <section><h2>Linked capsules</h2>{correspondence.data.links.length ? <RelationList relations={correspondence.data.links} /> : <Empty>No linked capsules yet.</Empty>}</section>
    </>}
    {selected && <Modal title={selected.id ? 'Rename thread' : 'New thread'} close={() => select(undefined)}>
      <form className="stack" onSubmit={save}><label>Name<input maxLength={120} required value={selected.name} onChange={(e) => select({ ...selected, name: e.target.value })} /></label>
        <ErrorNote error={error} /><div className="actions"><Button onClick={() => select(undefined)}>Cancel</Button><Button className="primary" type="submit" disabled={busy}>Save</Button></div>
      </form></Modal>}
    {member && <Modal title="Add capsule" close={() => setMember(undefined)}><label className="search"><Search size={16} /><input type="search" aria-label="Search capsules" value={query} onChange={(e) => setQuery(e.target.value)} /></label>
      {!matches.data ? <Pending error={matches.error} retry={matches.retry} /> : <div className="choices">{matches.data.filter((item) => !item.reply && !member.members.some(({ id }) => id === item.id)).map((item) =>
        <Button key={item.id} disabled={busy} onClick={() => change({ id: member.id, member: item.id, op: 'add' }, () => setMember(undefined))}>{item.serial} {titleOf(item)}</Button>)}</div>}
      <ErrorNote error={error} /><div className="actions"><Button onClick={() => setMember(undefined)}>Close</Button></div>
    </Modal>}
    {remove && <Confirm title="Delete thread?" detail="Its capsules will remain in the archive." label="Delete" close={() => setRemove(undefined)} run={async () => { await api('thread', { id: remove.id, op: 'delete' }); threads.retry() }} />}
  </>
}
type Point = { x: number; y: number }
export function Constellations() {
  const { setup } = useApp()
  const results = useLoad((signal) => api<Relation[]>('graph', {}, signal), 'graph')
  useRefreshOnReturn(results.retry, 15000)
  const [year, setYear] = useState('')
  const [collection, setCollection] = useState('')
  const [zoom, setZoom] = useState(1)
  const [pan, setPan] = useState<Point>({ x: 0, y: 0 })
  const [positions, setPositions] = useState<Record<string, Point>>({})
  const [selected, select] = useState('')
  const [drag, setDrag] = useState<{ id?: string; start: Point; from: Point; moved: boolean }>()
  const [list, setList] = useState(false)
  const navigate = (id: string) => select(id)
  const yearOf = (item: Item) => item.sealedAt ? String(new Intl.DateTimeFormat('en', { timeZone: setup.profile.timezone, year: 'numeric' }).format(new Date(item.sealedAt))) : ''
  const years = [...new Set(results.data?.flatMap(({ source, target }) => [yearOf(source), yearOf(target)]).filter(Boolean))].sort().reverse()
  const allowed = (item: Item) => (!year || yearOf(item) === year) && (!collection || item.collection === collection)
  const relations = useMemo(() => (results.data ?? []).filter(({ source, target }) => allowed(source) && allowed(target)), [results.data, year, collection, setup.profile.timezone])
  const nodes = [...new Map(relations.flatMap(({ source, target }) => [[source.id, source] as const, [target.id, target] as const])).values()]
  const focal = nodes.find(({ id }) => id === selected)
  const neighbors = new Set(relations.filter(({ source, target }) => source.id === selected || target.id === selected).flatMap(({ source, target }) => [source.id, target.id]))
  const layout = Object.fromEntries(nodes.map((item, index) => {
    const angle = 2 * Math.PI * index / nodes.length - Math.PI / 2
    const radius = Math.max(100, 26 * nodes.length)
    return [item.id, positions[item.id] ?? { x: 450 + radius * Math.cos(angle), y: 260 + Math.min(radius, 190) * Math.sin(angle) }]
  }))
  function down(event: PointerEvent<SVGElement>, id?: string) {
    if (event.button !== 0) return
    event.stopPropagation()
    event.currentTarget.setPointerCapture(event.pointerId)
    setDrag({ id, start: { x: event.clientX, y: event.clientY }, from: id ? layout[id] : pan, moved: false })
  }
  function move(event: PointerEvent<SVGSVGElement>) {
    if (!drag) return
    const scale = 900 / event.currentTarget.getBoundingClientRect().width
    const x = (event.clientX - drag.start.x) * scale
    const y = (event.clientY - drag.start.y) * scale
    if (!drag.moved && Math.abs(x) + Math.abs(y) < 4) return
    if (!drag.moved) setDrag({ ...drag, moved: true })
    const position = { x: drag.from.x + x / (drag.id ? zoom : 1), y: drag.from.y + y / (drag.id ? zoom : 1) }
    if (drag.id) setPositions((previous) => ({ ...previous, [drag.id!]: position }))
    else setPan(position)
  }
  return <>
    <div className="page-heading"><h1>Constellations</h1><Button onClick={() => setList(!list)}>{list ? 'Show graph' : 'Show list'}</Button></div>
    <div className="filters">
      <select aria-label="Year" value={year} onChange={(e) => setYear(e.target.value)}><option value="">All years</option>{years.map((item) => <option key={item}>{item}</option>)}</select>
      <select aria-label="Collection" value={collection} onChange={(e) => setCollection(e.target.value)}><option value="">All collections</option>
        {setup.collections.map(({ id, name }) => <option value={id} key={id}>{name}</option>)}</select>
    </div>
    {!results.data ? <Pending error={results.error} retry={results.retry} /> : !relations.length ? <Empty>No visible connections.</Empty> : list ? <RelationList relations={relations} /> :
      <div className="graph panel">
        <div className="actions graph-controls"><Button className="icon" aria-label="Zoom out" disabled={zoom <= 0.3} onClick={() => setZoom(Math.max(0.3, zoom - 0.2))}><Minus size={16} /></Button>
          <Button className="icon" aria-label="Zoom in" disabled={zoom >= 3} onClick={() => setZoom(Math.min(3, zoom + 0.2))}><Plus size={16} /></Button>
          <Button onClick={() => { setZoom(1); setPan({ x: 0, y: 0 }); setPositions({}); select('') }}>Reset</Button></div>
        <svg viewBox="0 0 900 520" aria-label="Capsule relationships" onPointerDown={(e) => down(e)} onPointerMove={move}
          onPointerUp={() => { if (drag?.id && !drag.moved) navigate(drag.id); setDrag(undefined) }} onPointerCancel={() => setDrag(undefined)}>
          <defs><marker id="direction" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" /></marker></defs>
          <g transform={`translate(${pan.x + (1 - zoom) * 450},${pan.y + (1 - zoom) * 260}) scale(${zoom})`}>
            {relations.map(({ source, target, kind }, index) => {
              const a = layout[source.id], b = layout[target.id]
              const length = Math.max(1, Math.hypot(b.x - a.x, b.y - a.y))
              return source.id === target.id ? <path key={index} className="edge" d={`M${a.x - 12},${a.y - 12} c-45,-48 55,-55 28,0`} fill="none" markerEnd="url(#direction)" /> :
                <line key={index} className={`edge ${selected && source.id !== selected && target.id !== selected ? 'dim' : ''}`} data-kind={kind}
                  x1={a.x} y1={a.y} x2={b.x - (b.x - a.x) * 24 / length} y2={b.y - (b.y - a.y) * 24 / length} markerEnd="url(#direction)" />
            })}
            {nodes.map((item) => <g key={item.id} role="button" tabIndex={0} aria-label={`${item.serial} ${titleOf(item)}`}
              transform={`translate(${layout[item.id].x},${layout[item.id].y})`}
              className={`graph-node ${selected && !neighbors.has(item.id) ? 'dim' : ''} ${item.id === selected ? 'selected' : ''}`}
              onPointerDown={(e) => down(e, item.id)} onKeyDown={(e) => { if (['Enter', ' '].includes(e.key)) { e.preventDefault(); select(item.id) } }}>
              <circle r="19" /><text y="38" textAnchor="middle">{item.serial?.split('-R')[0]}</text>
            </g>)}
          </g>
        </svg>
        {focal && <div className="graph-details"><Link to={`/capsule/${selected}`}>{focal.serial} {titleOf(focal)}</Link></div>}
      </div>}
  </>
}
