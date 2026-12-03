import { useState } from 'react'
import type { FormEvent } from 'react'
import { CalendarDays, Folder, Grid2X2, List, Search, Star } from 'lucide-react'
import { Link, useSearchParams } from 'react-router-dom'
import { api, dayKey, formatDate, message, states } from './api'
import type { Collection, Item } from './api'
import { Button, Cards, Confirm, Empty, ErrorNote, Modal, Pending, Today, collectionIcons, useApp, useLoad, useRefreshOnReturn } from './common'
import { DateInput } from './date-input'

const openingPeriods = {
  '7d': { label: 'Next 7 days', days: 7, group: 'day' },
  '30d': { label: 'Next 30 days', days: 30, group: 'day' },
  '3m': { label: 'Next 3 months', months: 3, group: 'month' },
  '12m': { label: 'Next 12 months', months: 12, group: 'month' },
  '5y': { label: 'Next 5 years', months: 60, group: 'year' },
} as const
const openingGroupLength = { day: 10, month: 7, year: 4 }
type OpeningPeriod = keyof typeof openingPeriods

function ScheduledOpenings({ dates, now, zone }: { dates: string[]; now: Date; zone: string }) {
  const [selection, setSelection] = useState<OpeningPeriod>('30d')
  const period = openingPeriods[selection]
  const end = new Date(`${dayKey(now.toISOString(), zone)}T00:00:00Z`)
  const day = end.getUTCDate()
  if ('days' in period) end.setUTCDate(day + period.days)
  else {
    end.setUTCMonth(end.getUTCMonth() + period.months, 1)
    const lastDay = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() + 1, 0)).getUTCDate()
    end.setUTCDate(Math.min(day, lastDay))
  }
  const endDay = end.toISOString().slice(0, 10)
  const counts = new Map<string, number>()
  for (const date of dates) {
    const localDate = dayKey(date, zone)
    if (localDate >= endDay) continue
    const group = localDate.slice(0, openingGroupLength[period.group])
    counts.set(group, (counts.get(group) ?? 0) + 1)
  }
  const rows = [...counts].sort(([first], [second]) => first.localeCompare(second))
  const maximum = Math.max(1, ...counts.values())
  const groupLabel = new Intl.DateTimeFormat('en', {
    ...(period.group === 'day' ? { month: 'short', day: 'numeric' } : { month: 'long', year: 'numeric' }),
    timeZone: 'UTC',
  })

  return <section>
    <div className="section-heading">
      <h2>Scheduled openings</h2>
      <select aria-label="Opening period" value={selection} onChange={(event) => setSelection(event.target.value as OpeningPeriod)}>
        {Object.entries(openingPeriods).map(([key, { label }]) => <option key={key} value={key}>{label}</option>)}
      </select>
    </div>
    {rows.length ? <ul className="panel opening-forecast">
      {rows.map(([group, count]) => <li key={group}>
        <span>{period.group === 'year' ? group : groupLabel.format(new Date(group))}</span>
        <span className="opening-forecast-track" aria-hidden="true"><span style={{ width: `${100 * count / maximum}%` }} /></span>
        <strong>{count} {count === 1 ? 'capsule' : 'capsules'}</strong>
      </li>)}
    </ul> : <Empty>No scheduled openings in this period.</Empty>}
  </section>
}

export function Home() {
  const { setup } = useApp()
  const zone = setup.profile.timezone
  const result = useLoad((signal) => api<Item[]>('catalog', { sort: 'unlockAt' }, signal), 'home')
  useRefreshOnReturn(result.retry, 15000)
  const items = result.data
  const ready = items?.filter(({ state }) => state === 'ready') ?? []
  const upcoming = items?.filter(({ state, unlockAt }) => (state === 'sealed' || state === 'grace') && unlockAt).slice(0, 6) ?? []
  const unopened = items?.filter(({ state }) => state === 'sealed' || state === 'grace') ?? []
  const opened = items?.filter(({ state }) => state === 'opened') ?? []
  const now = new Date()
  const publicOpeningDates = unopened.flatMap(({ unlockAt }) => unlockAt && Date.parse(unlockAt) > now.getTime() ? [unlockAt] : [])
  return <>
    <div className="page-heading"><h1>Home</h1><Today zone={zone} /></div>
    {!items ? <Pending error={result.error} retry={result.retry} /> : <>
      <div className="stats">
        <Link to="/archive?state=ready"><strong>{ready.length}</strong><span>Ready to open</span></Link>
        <Link to="/archive?state=sealed"><strong>{items.filter(({ state }) => state === 'sealed').length}</strong><span>Sealed</span></Link>
        <Link to="/archive?state=opened"><strong>{opened.length}</strong><span>Opened</span></Link>
      </div>
      <section><h2>Ready to open</h2>{ready.length ? <Cards items={ready} /> : <Empty>No capsules are ready yet.</Empty>}</section>
      {unopened.length > 0 && <section><div className="section-heading"><h2>Opening soon</h2><Link to="/timeline?by=unlockAt">Timeline</Link></div>
        {upcoming.length ? <Cards items={upcoming} /> : <Empty>No public opening dates.</Empty>}
        {unopened.filter((item) => !item.unlockAt).length > 0 && <p><Link to="/archive?state=sealed">View sealed capsules</Link></p>}
      </section>}
      {publicOpeningDates.length > 0 && <ScheduledOpenings dates={publicOpeningDates} now={now} zone={zone} />}
      {opened.length > 0 && <section><div className="section-heading"><h2>On This Day</h2><Link to={`/capsule/${opened[Math.floor(Math.random() * opened.length)].id}`}>Surprise me</Link></div>
        <Cards items={opened.filter((item) => item.sealedAt && dayKey(item.sealedAt, zone).slice(5) === dayKey(now.toISOString(), zone).slice(5))} list />
        {!opened.some((item) => item.sealedAt && dayKey(item.sealedAt, zone).slice(5) === dayKey(now.toISOString(), zone).slice(5)) && <Empty>No capsule was sealed on this date.</Empty>}
      </section>}
    </>}
  </>
}
export function Drafts() { return <ArchivePage view="drafts" /> }

export function ArchivePage({ view = 'archive' }: { view?: string }) {
  const { setup } = useApp()
  const zone = setup.profile.timezone
  const draftsOnly = view === 'drafts'
  const [params, setParams] = useSearchParams()
  const get = (name: string) => params.get(name) ?? ''
  const update = (name: string, value: string) => setParams((previous) => {
    if (value) previous.set(name, value)
    else previous.delete(name)
    return previous
  }, { replace: true })
  const results = useLoad((signal) => api<Item[]>('catalog', {
    view, q: get('q'), state: draftsOnly ? 'draft' : get('state'), collection: get('collection'), tag: get('tag'), sort: get('sort'),
    dateField: get('dateField'), from: get('from'), through: get('through'), files: get('files'), favorites: get('favorites') === 'true',
  }, signal), `${view}:${params.toString().replace(/&?layout=\w+/g, '')}`)
  useRefreshOnReturn(results.retry, 15000)
  const list = get('layout') === 'list'
  return <>
    <div className="page-heading"><h1>{draftsOnly ? 'Drafts' : 'Archive'}</h1>
      <div className="segmented" aria-label="Archive layout">
        <Button className="icon" aria-label="Card view" aria-pressed={!list} onClick={() => update('layout', '')}><Grid2X2 size={17} /></Button>
        <Button className="icon" aria-label="List view" aria-pressed={list} onClick={() => update('layout', 'list')}><List size={18} /></Button>
      </div>
    </div>
    <div className="toolbar">
      <label className="search"><Search size={18} /><input type="search" aria-label="Search capsules" placeholder="Search capsules" value={get('q')} onChange={(e) => update('q', e.target.value)} /></label>
      <select aria-label="Sort by" value={get('sort')} onChange={(e) => update('sort', e.target.value)}>
        <option value="">Created date</option><option value="sealedAt">Sealed date</option><option value="unlockAt">Scheduled opening</option><option value="openedAt">Actual opening</option><option value="remaining">Time remaining</option>
      </select>
    </div>
    <div className="filters">
      {!draftsOnly && <select aria-label="State" value={get('state')} onChange={(e) => update('state', e.target.value)}>
        <option value="">All states</option>{Object.entries(states).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </select>}
      <select aria-label="Collection" value={get('collection')} onChange={(e) => update('collection', e.target.value)}>
        <option value="">All collections</option><option value="none">Uncategorized</option>{setup.collections.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
      </select>
      <select aria-label="Tag" value={get('tag')} onChange={(e) => update('tag', e.target.value)}>
        <option value="">All tags</option>{setup.tags.map((tag) => <option key={tag}>{tag}</option>)}
      </select>
      <select aria-label="Attachments" value={get('files')} onChange={(e) => update('files', e.target.value)}>
        <option value="">Any attachments</option><option value="true">Has attachments</option><option value="false">No attachments</option>
      </select>
      <Button className="icon" aria-label="Favorites only" aria-pressed={get('favorites') === 'true'} onClick={() => update('favorites', get('favorites') ? '' : 'true')}><Star size={16} /></Button>
      <details className="date-filter" open={Boolean(get('from') || get('through')) || undefined}><summary><CalendarDays size={16} /> Date range</summary>
        <div className="date-fields"><label>Date field<select value={get('dateField')} onChange={(e) => update('dateField', e.target.value)}>
          <option value="">Created</option><option value="sealedAt">Sealed</option><option value="unlockAt">Scheduled opening</option><option value="openedAt">Actual opening</option>
        </select></label>
        <DateInput label="From" value={get('from')} onChange={(from) => update('from', from)} />
        <DateInput label="Through" value={get('through')} onChange={(through) => update('through', through)} /></div>
      </details>
    </div>
    <div className="results">
      {!results.data ? <Pending error={results.error} retry={results.retry} /> : results.data.length ? <Cards items={results.data} list={list} /> :
        <Empty>{params.size || draftsOnly ? 'No capsules found.' : 'Every someday begins with a today.'}</Empty>}
    </div>
    {results.data?.some(({ state, withdrawn }) => state === 'draft' && withdrawn) && <p className="muted">Withdrawn drafts seal again when their grace period ends.</p>}
    <span className="sr-only">Dates shown in {zone}</span>
  </>
}
export function Timeline() {
  const { setup } = useApp()
  const zone = setup.profile.timezone
  const [params, setParams] = useSearchParams()
  const by = params.get('by') === 'unlockAt' ? 'unlockAt' : 'sealedAt'
  const results = useLoad((signal) => api<Item[]>('catalog', { sort: by }, signal), by)
  useRefreshOnReturn(results.retry, 15000)
  const today = dayKey(new Date().toISOString(), zone)
  const groups = new Map<string, Item[]>()
  for (const item of results.data ?? []) {
    const time = item[by]
    if (!time) continue
    const month = dayKey(time, zone).slice(0, 7)
    groups.set(month, [...(groups.get(month) ?? []), item])
  }
  if (!groups.has(today.slice(0, 7))) groups.set(today.slice(0, 7), [])
  return <>
    <div className="page-heading"><h1>Timeline</h1><div className="segmented">
      <Button aria-pressed={by === 'sealedAt'} onClick={() => setParams({ by: 'sealedAt' })}>Sealed on</Button>
      <Button aria-pressed={by === 'unlockAt'} onClick={() => setParams({ by: 'unlockAt' })}>Opens on</Button>
    </div></div>
    {!results.data ? <Pending error={results.error} retry={results.retry} /> : [...groups].sort(([a], [b]) => by === 'sealedAt' ? b.localeCompare(a) : a.localeCompare(b)).map(([month, items]) =>
      <section key={month} className="timeline-section"><h2>{new Intl.DateTimeFormat('en', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${month}-01T00:00:00Z`))}</h2>
        {month === today.slice(0, 7) && <Today zone={zone} />}{items.length ? <Cards items={items} list /> : <Empty>No capsules this month.</Empty>}
      </section>)}
  </>
}
export function Collections() {
  const { setup, refresh } = useApp()
  const [selected, select] = useState<Partial<Collection>>()
  const [remove, setRemove] = useState<Collection>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const groups = [
    { label: 'Default collections', items: setup.collections.filter((item) => item.is_builtin), includeUncategorized: true },
    { label: 'Custom collections', items: setup.collections.filter((item) => !item.is_builtin), includeUncategorized: false },
  ].filter(({ items, includeUncategorized }) => items.length || includeUncategorized)
  async function save(event: FormEvent) {
    event.preventDefault()
    setBusy(true); setError('')
    try { await api('collection', selected); refresh(); select(undefined) } catch (reason) { setError(message(reason)) } finally { setBusy(false) }
  }
  return <>
    <div className="page-heading"><h1>Collections</h1><Button className="primary" onClick={() => { setError(''); select({ name: '', color: 'blue', icon: 'letter' }) }}>New collection</Button></div>
    {groups.map(({ label, items, includeUncategorized }) => <section key={label}>
      <h2>{label}</h2>
      <div className="cards">
        {items.map((item) => {
          const Icon = collectionIcons[item.icon as keyof typeof collectionIcons]
          return <article className={`panel collection ${item.color}`} key={item.id}>
            <Icon size={25} strokeWidth={1.4} /><h3><Link to={`/archive?collection=${item.id}`}>{item.name}</Link></h3>
            {!item.is_builtin && <div className="actions">
              <Button onClick={() => { setError(''); select(item) }}>Edit</Button>
              <Button onClick={() => setRemove(item)}>Delete</Button>
            </div>}
          </article>
        })}
        {includeUncategorized && <article className="panel collection">
          <Folder size={25} strokeWidth={1.4} /><h3><Link to="/archive?collection=none">Uncategorized</Link></h3>
        </article>}
      </div>
    </section>)}
    {selected && <Modal title={selected.id ? 'Edit collection' : 'New collection'} close={() => select(undefined)}>
      <form className="stack" onSubmit={save}>
        <label>Name<input value={selected.name} onChange={(e) => select({ ...selected, name: e.target.value })} maxLength={80} required /></label>
        <label>Color<select value={selected.color} onChange={(e) => select({ ...selected, color: e.target.value })}><option>blue</option><option>pink</option><option>paper</option></select></label>
        <label>Icon<select value={selected.icon} onChange={(e) => select({ ...selected, icon: e.target.value })}>{Object.keys(collectionIcons).map((id) => <option key={id}>{id}</option>)}</select></label>
        <ErrorNote error={error} /><div className="actions"><Button onClick={() => select(undefined)}>Cancel</Button><Button type="submit" className="primary" disabled={busy}>Save</Button></div>
      </form>
    </Modal>}
    {remove && <Confirm title="Delete collection?" detail="Its capsules will move to Uncategorized." label="Delete" close={() => setRemove(undefined)} run={async () => { await api('collection', { id: remove.id, op: 'delete' }); refresh() }} />}
  </>
}
type DeletedReply = { id: string; capsule: string; serial: string; deletedAt: string }
export function RecentlyDeleted() {
  const { setup } = useApp()
  const results = useLoad(async (signal) => {
    const [capsules, replies] = await Promise.all([api<Item[]>('catalog', { view: 'deleted' }, signal), api<DeletedReply[]>('deleted_replies', {}, signal)])
    return [...capsules.map((item) => ({ id: item.id, serial: item.serial ?? 'Draft', deletedAt: item.deletedAt!, capsule: undefined })), ...replies]
  }, 'deleted')
  const [purge, setPurge] = useState<(DeletedReply | Omit<DeletedReply, 'capsule'>) & { capsule?: string }>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function change(action: string, item: { id: string; capsule?: string }) {
    await api(item.capsule ? `reply_${action}` : action, item.capsule ? { id: item.capsule, reply: item.id } : { id: item.id })
    results.retry()
  }
  return <>
    <div className="page-heading"><h1>Recently Deleted</h1></div>
    <ErrorNote error={error} />
    {!results.data ? <Pending error={results.error} retry={results.retry} /> : !results.data.length ? <Empty>No recently deleted items.</Empty> :
      <div className="record-list">{results.data.map((item) => {
        const days = Math.max(0, Math.ceil((+new Date(item.deletedAt) + 30 * 86400000 - Date.now()) / 86400000))
        return <article key={item.id}><div><strong>{item.serial}</strong><div className="muted">{formatDate(item.deletedAt, setup.profile.timezone)} · {days} days left</div></div>
          <div className="actions"><Button disabled={busy} onClick={async () => { setError(''); setBusy(true); try { await change('restore', item) } catch (reason) { setError(message(reason)) } finally { setBusy(false) } }}>Restore</Button><Button onClick={() => setPurge(item)}>Delete forever</Button></div></article>
      })}</div>}
    {purge && <Confirm title="Delete forever?" detail="This cannot be undone. Quotations already copied to other capsules will remain there." label="Delete forever" close={() => setPurge(undefined)} run={() => change('purge', purge)} />}
  </>
}
