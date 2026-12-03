import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { BookOpen, ChevronLeft, LockKeyhole, Mail, Star, Trash2 } from 'lucide-react'
import { Link, useBlocker, useLocation, useNavigate, useParams } from 'react-router-dom'
import { api, ApiError, appearances, editable, formatDate, formatDay, message, states, titleOf } from './api'
import type { Detail, Finish, Relation, Reply, Schedule, Visibility } from './api'
import { Button, Confirm, ErrorNote, Modal, Pending, ZoneInput, useApp, useLoad, useRefreshOnReturn } from './common'
import { DateInput } from './date-input'
import { Composer, FileList, Letter } from './letter'
import type { RefAttrs } from './letter'
import { NotFound } from './not-found'

const snapshots = ['Date', 'Somewhere', 'Soundtrack', 'Currently reading', 'Weather', 'Feeling', 'A little obsession']
const defaultBody = { type: 'doc', content: [{ type: 'paragraph' }] }
const splitTags = (tags: string) => tags.split(/[,，]/).map((tag) => tag.trim()).filter(Boolean)
function utcOffset(instant: string, zone: string) {
  return new Intl.DateTimeFormat('en', { timeZone: zone, timeZoneName: 'shortOffset' }).formatToParts(new Date(instant))
    .find(({ type }) => type === 'timeZoneName')?.value
}
function OpeningFields({ schedule, change }: { schedule: Schedule; change: (value: Schedule) => void }) {
  const { setup } = useApp()
  const kind = schedule.kind
  const time = schedule.time || '00:00'
  const update = (patch: Partial<Schedule>) => change({ ...schedule, ...patch })
  return <div className="stack">
    <div className="split"><label>Schedule<select aria-label="Schedule" value={kind} onChange={(e) => change({ kind: e.target.value as Schedule['kind'], zone: schedule.zone, ...(e.target.value === 'after' ? { amount: 100, unit: 'days' } : {}) })}>
      <option value="date">On a date</option><option value="after">After a while</option><option value="special">Special date</option><option value="surprise">Surprise me</option>
    </select></label><ZoneInput value={schedule.zone} change={(zone) => update({ zone })} /></div>
    {kind === 'after' && <div className="split"><label>Duration<input aria-label="Duration" min="1" step="1" type="number" value={schedule.amount ?? ''} onChange={(e) => update({ amount: e.target.value ? +e.target.value : undefined })} /></label>
      <label>Unit<select aria-label="Unit" value={schedule.unit ?? 'days'} onChange={(e) => update({ unit: e.target.value })}>{['days', 'weeks', 'months', 'years'].map((unit) => <option key={unit}>{unit}</option>)}</select></label></div>}
    {kind === 'special' && <label>Preset<select aria-label="Special date preset" value={setup.dates.find((date) => date.day === schedule.date)?.id ?? ''} onChange={(e) => update({ date: setup.dates.find((date) => date.id === e.target.value)?.day ?? '' })}>
      <option value="">Choose a preset</option>{setup.dates.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}</select>
      {!setup.dates.length && <Link to="/settings#special-dates">Manage special dates</Link>}</label>}
    {(kind === 'date' || kind === 'special') && <div className="split"><DateInput key={kind} label="Date" value={schedule.date} onChange={(date) => update({ date })} />
      <label>Time<span className="opening-time">
        <input type="time" aria-label="Time" value={time} onChange={(e) => update({ time: e.target.value })} />
        <span className="opening-time-display" aria-hidden="true">{time}</span>
      </span></label></div>}
    {kind === 'surprise' && <div className="split"><DateInput label="From" value={schedule.start} onChange={(start) => update({ start })} />
      <DateInput label="Through" value={schedule.end} onChange={(end) => update({ end })} /></div>}
  </div>
}
function Snapshot({ snapshot, change }: { snapshot: Record<string, string>; change: (value: Record<string, string>) => void }) {
  const [field, setField] = useState('')
  const keys = [...new Set([...snapshots, ...Object.keys(snapshot)])]
  return <details className="fold snapshot"><summary>At the time of writing</summary>
    <div className="split">{keys.map((name) => name === 'Date'
      ? <DateInput key={name} label={name} value={snapshot[name]} onChange={(value) => change({ ...snapshot, [name]: value })} />
      : <label key={name}>{name}<input value={snapshot[name] ?? ''}
        onChange={(e) => change({ ...snapshot, [name]: e.target.value })} maxLength={400} /></label>)}</div>
    <div className="inline-form"><label>Custom field<input value={field} onChange={(e) => setField(e.target.value)} maxLength={80} /></label>
      <Button disabled={!field.trim() || keys.includes(field.trim())} onClick={() => { change({ ...snapshot, [field.trim()]: '' }); setField('') }}>Add field</Button></div>
  </details>
}
type Preview = { due?: string; range?: [string, string]; graceCap: string; now: string; needsRedraw?: boolean }

function DraftEditor({ detail, changed }: { detail: Detail; changed: (detail: Detail) => void }) {
  const { setup, refresh } = useApp()
  const zone = setup.profile.timezone
  const [title, setTitle] = useState(detail.editTitle ?? '')
  const [body, setBody] = useState(detail.body ?? defaultBody)
  const [collection, setCollection] = useState(detail.editCollection ?? '')
  const [tags, setTags] = useState((detail.editTags ?? []).join(', '))
  const [favorite, setFavorite] = useState(detail.editFavorite ?? false)
  const [appearance, setAppearance] = useState(detail.editAppearance ?? 'letter')
  const [finish, setFinish] = useState<Finish>(detail.editFinish ?? {})
  const [visibility, setVisibility] = useState<Visibility>(detail.visibility ?? 'normal')
  const [reminder, setReminder] = useState(detail.editReminder ?? false)
  const [snapshot, setSnapshot] = useState(detail.snapshot ?? {})
  const initialSchedule = detail.schedule?.zone ? detail.schedule : { kind: 'date' as const, zone }
  const [schedule, setSchedule] = useState(initialSchedule)
  const [scheduleDraft, setScheduleDraft] = useState(schedule)
  const needsScheduleApply = detail.state === 'grace' && JSON.stringify(scheduleDraft) !== JSON.stringify(schedule)
  const [immediate, setImmediate] = useState(false)
  const [redraw, setRedraw] = useState(false)
  const [status, setStatus] = useState('Saved')
  const [error, setError] = useState('')
  const [preview, setPreview] = useState<Preview>()
  const [busy, setBusy] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [dirty, setDirty] = useState(false)
  const [conflict, setConflict] = useState(false)
  const [confirm, setConfirm] = useState<'withdraw' | 'now'>()
  const [confirmRedraw, setConfirmRedraw] = useState(false)
  const version = useRef(detail.version)
  const syncing = useRef<Promise<boolean> | null>(null)
  const active = useRef(true)
  const allowLeave = useRef(false)
  const blocker = useBlocker(({ currentLocation, nextLocation }) =>
    !allowLeave.current && (dirty || uploading || needsScheduleApply) && currentLocation.pathname !== nextLocation.pathname)
  const values = { id: detail.id, title, body, collection: collection || null, tags: splitTags(tags), favorite, appearance, finish, visibility, reminder,
    snapshot: Object.fromEntries(Object.entries(snapshot).filter(([, value]) => value.trim())), schedule }
  const fingerprint = JSON.stringify(values)
  const saved = useRef(fingerprint)
  const latest = useRef({ fingerprint, values })
  latest.current = { fingerprint, values }
  useEffect(() => { active.current = true; return () => { active.current = false } }, [])
  useEffect(() => {
    const unload = (e: BeforeUnloadEvent) => { if (!allowLeave.current && (latest.current.fingerprint !== saved.current || uploading || needsScheduleApply)) e.preventDefault() }
    window.addEventListener('beforeunload', unload)
    return () => window.removeEventListener('beforeunload', unload)
  }, [uploading, needsScheduleApply])
  async function save(override?: { schedule: Schedule; redraw?: boolean }): Promise<boolean> {
    if (syncing.current) {
      const completed = await syncing.current
      if (!completed) return false
    }
    const current = latest.current
    if (!override && current.fingerprint === saved.current) return true
    if (conflict || !active.current) return false
    const values = { ...current.values, ...override }
    const task = (async () => {
      setStatus('Saving…'); setError('')
      try {
        const updated = await api<Detail>('save', { ...values, version: version.current })
        version.current = updated.version
        const { redraw: _redraw, ...stored } = values
        saved.current = JSON.stringify(stored)
        if (!active.current) return true
        if (override) { setSchedule(values.schedule); setRedraw(false); changed(updated) }
        setDirty(!override && latest.current.fingerprint !== saved.current)
        setStatus('Saved')
        return true
      } catch (reason) {
        if (!active.current) return false
        const collision = reason instanceof ApiError && reason.status === 409
        setConflict(collision)
        setStatus(navigator.onLine ? 'Save failed' : 'Offline')
        setError(message(reason))
        return false
      }
    })()
    syncing.current = task
    try { return await task } finally { if (syncing.current === task) syncing.current = null }
  }
  useEffect(() => {
    const changed = fingerprint !== saved.current
    setDirty(changed)
    if (!changed || conflict || uploading || busy) return
    const timer = setTimeout(() => { void save() }, 800)
    return () => clearTimeout(timer)
  }, [fingerprint, conflict, uploading, busy])
  useEffect(() => {
    const retry = () => { if (!conflict && !uploading) void save() }
    window.addEventListener('online', retry)
    return () => window.removeEventListener('online', retry)
  }, [conflict, uploading])
  async function reviewSeal() {
    setBusy(true); setError('')
    try {
      if (!await save()) return
      setPreview(await api<Preview>('preview', { id: detail.id, schedule }))
    } catch (reason) { setError(message(reason)) } finally { setBusy(false) }
  }
  async function transition(action: string) {
    setBusy(true)
    try {
      if (!await save()) throw new Error('Save the capsule first.')
      const updated = await api<Detail>(action, { id: detail.id, version: version.current, immediate, redraw, reviewedDue: preview?.due })
      allowLeave.current = true
      setPreview(undefined)
      refresh()
      changed(updated)
      if (editable(updated.state)) {
        version.current = updated.version
        allowLeave.current = false
      }
    } finally { setBusy(false) }
  }
  const deadline = preview?.due ? new Date(Math.min(+new Date(preview.due), +new Date(preview.graceCap))).toISOString() : preview?.graceCap
  return <div className="editor">
    <div className="page-heading editor-heading"><h1>{detail.state === 'grace' ? states.grace : detail.serial ?? 'New capsule'}</h1>
      <div className="actions"><span className="save-status" role="status">{dirty && status === 'Saved' ? 'Unsaved changes' : status}</span>
        {status !== 'Saved' && status !== 'Saving…' && !conflict && <Button onClick={() => save()}>Retry</Button>}
        {detail.state === 'draft' ? <Button className="primary" disabled={busy || uploading || conflict} onClick={reviewSeal}>Seal away</Button> :
          <Button className="primary" disabled={busy || uploading || conflict || needsScheduleApply} onClick={() => setConfirm('now')}>Seal now</Button>}</div>
    </div>
    {detail.withdrawn && <p className="notice">This draft seals again {detail.graceUntil ? `on ${formatDate(detail.graceUntil, zone, true)}` : 'when its original grace period ends or it is ready'}. To change the opening schedule, seal it again before then.</p>}
    {detail.state === 'grace' && <div className="notice">{detail.graceUntil ? `You can edit until ${formatDate(detail.graceUntil, zone, true)}.` : 'You can edit until the grace period ends or the capsule is ready.'}
      <Button disabled={busy || uploading || conflict || needsScheduleApply} onClick={() => setConfirm('withdraw')}>Withdraw</Button></div>}
    <ErrorNote error={error} />
    {conflict && <ConfirmConflict reload={() => { allowLeave.current = true; window.location.reload() }} />}
    <div className="writing-paper">
      <input className="editor-title" aria-label="Capsule title" placeholder={detail.future ? 'Dear Someday,' : 'Dear Diary,'} maxLength={500} value={title} onChange={(e) => setTitle(e.target.value)} />
      <Composer id={detail.id} initial={body} initialFiles={detail.files ?? []} onChange={setBody}
        onUploading={setUploading} beforeRemove={save} />
      <Snapshot snapshot={snapshot} change={setSnapshot} />
    </div>
    <div className="editor-options panel">
      <h2>Opening</h2>
      <OpeningFields schedule={detail.state === 'grace' ? scheduleDraft : schedule} change={(next) => {
        if (detail.state === 'grace') setScheduleDraft(next)
        else { setSchedule(next); setScheduleDraft(next); setRedraw(false) }
      }} />
      {detail.state === 'grace' && needsScheduleApply && <div className="actions"><Button onClick={() => setScheduleDraft(schedule)}>Cancel changes</Button>
        <Button className="primary" disabled={busy || uploading || conflict} onClick={() => {
          if (scheduleDraft.kind === 'surprise') setConfirmRedraw(true)
          else void save({ schedule: scheduleDraft })
        }}>{scheduleDraft.kind === 'surprise' ? 'Draw a new date' : 'Apply opening schedule'}</Button></div>}
      <hr />
      <div className="split">
        <label>Collection<select value={collection} onChange={(e) => setCollection(e.target.value)}><option value="">Uncategorized</option>{setup.collections.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
        <label>Tags<input placeholder="Separate with commas" value={tags} onChange={(e) => setTags(e.target.value)} maxLength={1200} /></label>
        <label>Visibility<select value={visibility} onChange={(e) => setVisibility(e.target.value as Visibility)}>{['normal', 'quiet', 'mystery', 'forgotten'].map((option) => <option key={option} value={option}>{option[0].toUpperCase() + option.slice(1)}</option>)}</select></label>
        <label>Appearance<select value={appearance} onChange={(e) => setAppearance(e.target.value)}>{Object.entries(appearances).map(([id, name]) => <option value={id} key={id}>{name}</option>)}</select></label>
      </div>
      <div className="check-options">
        {Object.entries({ wax: 'Wax seal', stamp: 'Stamp', stationery: 'Stationery' }).map(([id, label]) => <label key={id}><input type="checkbox" checked={Boolean(finish[id as keyof Finish])} onChange={(e) => setFinish({ ...finish, [id]: e.target.checked })} />{label}</label>)}
        <label><input type="checkbox" checked={favorite} onChange={(e) => setFavorite(e.target.checked)} />Favorite</label>
        <label><input type="checkbox" checked={reminder} onChange={(e) => setReminder(e.target.checked)} />Email reminder</label>
      </div>
    </div>
    {confirmRedraw && <Confirm title="Draw a new date?" detail="The server will draw a new date in this range. Your grace period will keep its original limit." label="Draw a new date"
      close={() => setConfirmRedraw(false)} run={async () => { if (!await save({ schedule: scheduleDraft, redraw: true })) throw new Error('The opening schedule could not be saved.') }} />}
    {preview && <Modal title="Seal away" close={() => { if (!busy) { setPreview(undefined); setError('') } }}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); void transition('seal').catch((reason) => {
        if (message(reason) === 'The opening date changed. Review it again.') setPreview(undefined)
        setError(message(reason))
      }) }}>
        <dl className="details-grid">
          <dt>Opening</dt><dd>{preview.due ? formatDate(preview.due, schedule.zone, true) : preview.range?.map(formatDay).join(' – ')}</dd>
          <dt>Time zone</dt><dd>{schedule.zone}{preview.due && ` · ${utcOffset(preview.due, schedule.zone)}`}</dd>
          <dt>Visibility</dt><dd className="capitalize">{visibility}</dd>
        </dl>
        <label className="check"><input type="checkbox" checked={immediate} onChange={(e) => setImmediate(e.target.checked)} />Seal immediately</label>
        {!immediate && deadline && <p>{preview.range ? `You can edit until ${formatDate(deadline, zone, true)} or until it is ready, whichever comes first.` : `You can edit this capsule until ${formatDate(deadline, zone, true)}.`}</p>}
        {preview.needsRedraw &&
          <label className="check"><input type="checkbox" checked={redraw} onChange={(e) => setRedraw(e.target.checked)} />Draw a new opening date</label>}
        <p>Once sealed, the letter and attachments stay locked until you break the seal.</p>
        <ErrorNote error={error} /><div className="actions"><Button disabled={busy} onClick={() => setPreview(undefined)}>Cancel</Button><Button disabled={busy || (preview.needsRedraw && !redraw)} className="primary" type="submit">Seal away</Button></div>
      </form>
    </Modal>}
    {confirm && <Confirm title={confirm === 'withdraw' ? 'Withdraw this capsule?' : 'Seal now?'}
      detail={confirm === 'withdraw' ? 'It will seal again when the original grace period ends or the opening date arrives.' : 'The letter and attachments will lock immediately.'}
      label={confirm === 'withdraw' ? 'Withdraw' : 'Seal now'} close={() => setConfirm(undefined)} run={() => transition(confirm === 'withdraw' ? 'withdraw' : 'seal_now')} />}
    {blocker.state === 'blocked' && <Modal title="Leave the editor?" close={blocker.reset}>
      <p>Unsaved changes or uploads may be lost.</p><div className="actions"><Button onClick={blocker.reset}>Keep editing</Button><Button className="pink" onClick={blocker.proceed}>Leave</Button></div>
    </Modal>}
  </div>
}
function ConfirmConflict({ reload }: { reload: () => void }) {
  const [open, setOpen] = useState(false)
  return <>
    <Button onClick={() => setOpen(true)}>Load latest version</Button>
    {open && <Confirm title="Load latest version?" detail="Unsaved changes on this device will be lost." label="Load latest" close={() => setOpen(false)} run={async () => reload()} />}
  </>
}

function ReplyEditor({ id, reply, quote, done }: { id: string; reply: Reply; quote?: RefAttrs; done: (value?: Detail) => void }) {
  const [body, setBody] = useState(reply.body)
  const [busy, setBusy] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState('')
  const [cancel, setCancel] = useState(false)
  const dirty = JSON.stringify(body) !== JSON.stringify(reply.body) || uploading
  const blocker = useBlocker(({ currentLocation, nextLocation }) => dirty && currentLocation.pathname !== nextLocation.pathname)
  useEffect(() => {
    function unload(event: BeforeUnloadEvent) { if (dirty) event.preventDefault() }
    window.addEventListener('beforeunload', unload)
    return () => window.removeEventListener('beforeunload', unload)
  }, [dirty])
  async function submit(event: FormEvent) {
    event.preventDefault(); setBusy(true); setError('')
    try { done(await api<Detail>('reply_save', { id, reply: reply.id, version: reply.version, body })) }
    catch (failure) { setError(message(failure)) } finally { setBusy(false) }
  }
  return <form className="reply-editor stack" onSubmit={submit}>
    <h3>{reply.publishedAt ? 'Edit reply' : 'Reply to yesterday'}</h3>
    <Composer id={id} reply={reply.id} initial={reply.body} initialFiles={reply.files} placeholder="Dear Yesterday," quote={quote} onChange={setBody} onUploading={setUploading} />
    <ErrorNote error={error} /><div className="actions">
      <Button disabled={busy} onClick={() => { if (dirty) setCancel(true); else done() }}>Cancel</Button>
      <Button disabled={busy || uploading} className="pink" type="submit">Save reply</Button>
    </div>
    {cancel && <Confirm title="Discard changes?" detail="Unsaved changes to this reply will be lost." label="Discard changes" close={() => setCancel(false)} run={async () => done()} />}
    {blocker.state === 'blocked' && <Modal title="Leave the reply?" close={blocker.reset}><p>Unsaved changes or uploads may be lost.</p>
      <div className="actions"><Button onClick={blocker.reset}>Keep editing</Button><Button className="pink" onClick={blocker.proceed}>Leave</Button></div>
    </Modal>}
  </form>
}

function Organize({ detail, close, changed }: { detail: Detail; close: () => void; changed: (value: Detail) => void }) {
  const { setup, refresh } = useApp()
  const [collection, setCollection] = useState(detail.collection ?? '')
  const [tags, setTags] = useState((detail.tags ?? []).join(', '))
  const [favorite, setFavorite] = useState(detail.favorite ?? false)
  const [reminder, setReminder] = useState(detail.reminder ?? false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  return <Modal title="Organize capsule" close={close}><form className="stack" onSubmit={async (event) => {
    event.preventDefault(); setBusy(true)
    try {
      changed(await api<Detail>('organize', { id: detail.id, collection: collection || null, tags: splitTags(tags), favorite, reminder }))
      refresh(); close()
    } catch (failure) { setError(message(failure)) } finally { setBusy(false) }
  }}>
    <label>Collection<select value={collection} onChange={(e) => setCollection(e.target.value)}><option value="">Uncategorized</option>{setup.collections.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}</select></label>
    <label>Tags<input placeholder="Separate with commas" value={tags} onChange={(e) => setTags(e.target.value)} /></label>
    <label className="check"><input type="checkbox" checked={favorite} onChange={(e) => setFavorite(e.target.checked)} />Favorite</label>
    <label className="check"><input type="checkbox" checked={reminder} onChange={(e) => setReminder(e.target.checked)} />Email reminder</label>
    <ErrorNote error={error} /><div className="actions"><Button disabled={busy} onClick={close}>Cancel</Button><Button disabled={busy} className="primary" type="submit">Save</Button></div>
  </form></Modal>
}

function Reader({ detail, changed }: { detail: Detail; changed: (value: Detail) => void }) {
  const zone = useApp().setup.profile.timezone
  const navigate = useNavigate()
  const location = useLocation()
  const [focus, setFocus] = useState(false)
  const [reply, setReply] = useState<Reply>()
  const [quote, setQuote] = useState<RefAttrs>()
  const [remove, setRemove] = useState<Reply>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [quotation, setQuotation] = useState<RefAttrs>()
  const echoes = useLoad((signal) => api<Relation[]>('echoes', { id: detail.id }, signal), detail.id)
  useRefreshOnReturn(echoes.retry, 15000)
  useEffect(() => {
    if (location.hash.startsWith('#reply-')) document.getElementById(location.hash.slice(1))?.scrollIntoView()
  }, [location.hash])
  async function start(tomorrow: boolean, selected?: RefAttrs) {
    setBusy(true); setError('')
    try {
      if (tomorrow) {
        const { id } = await api<{ id: string }>('create', { id: detail.id, quote: selected })
        navigate(`/capsule/${id}`, { state: { back: `/capsule/${detail.id}` } })
      } else {
        const pending = detail.replies?.find((item) => !item.publishedAt && !item.deletedAt)
        const { id } = pending ?? await api<{ id: string }>('reply_new', { id: detail.id })
        setReply(pending ?? { id, serial: '', body: defaultBody, version: 1, createdAt: '', files: [] }); setQuote(selected)
      }
      setQuotation(undefined)
    } catch (failure) { setError(message(failure)) } finally { setBusy(false) }
  }
  function selectQuote(reply?: Reply) {
    const selection = window.getSelection()
    const anchor = selection?.anchorNode?.parentElement?.closest('[data-quote-owner]') as HTMLElement | null
    const end = selection?.focusNode?.parentElement?.closest('[data-quote-owner]') as HTMLElement | null
    const selected = selection?.toString().trim()
    if (!selected || !anchor || end !== anchor || anchor.dataset.quoteOwner !== (reply?.id ?? detail.id)) {
      setError('Select a passage in this letter or reply first.'); return
    }
    setError(''); setQuotation({ kind: 'quote', capsule: detail.id, reply: reply?.id, serial: reply?.serial ?? detail.serial, quote: selected })
  }
  const reading = <article className={`reading-paper ${detail.finish?.stationery ? 'stationery' : ''}`}>
    <div className="reading-header"><span>Then</span><Button onClick={() => setFocus(!focus)}><BookOpen size={16} />{focus ? 'Exit focus' : 'Focus'}</Button></div>
    <div data-quote-owner={detail.id}><Letter body={detail.body!} /></div>
    {detail.snapshot && Object.keys(detail.snapshot).length > 0 && <details className="fold"><summary>At the time of writing</summary>
      <dl className="details-grid">{Object.entries(detail.snapshot).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl></details>}
    <FileList files={detail.files ?? []} />
    {!focus && <Button onMouseDown={(e) => e.preventDefault()} onClick={() => selectQuote()}>Quote selected text</Button>}
  </article>
  if (focus) return <Modal title="Focus mode" className="reading-focus" close={() => setFocus(false)}>{reading}</Modal>
  return <>
    {reading}
    <ErrorNote error={error} />
    <div className="actions reading-actions">
      <Button className="pink" disabled={busy || Boolean(reply)} onClick={() => start(false)}>Reply to yesterday</Button>
      <Button disabled={busy} onClick={() => start(true)}>Write to tomorrow</Button>
    </div>
    {reply && <ReplyEditor key={reply.id} id={detail.id} reply={reply} quote={quote} done={(value) => {
      setReply(undefined); setQuote(undefined); if (value) changed(value)
    }} />}
    {detail.replies?.filter((item) => item.publishedAt && !item.deletedAt).map((item) => <article id={`reply-${item.id}`} key={item.id} className="reading-paper now">
      <div className="reading-header"><span>Now · {item.serial}</span><span>{formatDate(item.createdAt, zone, true)}{item.updatedAt && ` · Edited ${formatDate(item.updatedAt, zone, true)}`}</span></div>
      <div data-quote-owner={item.id}><Letter body={item.body} /></div><FileList files={item.files} />
      <div className="actions"><Button onMouseDown={(e) => e.preventDefault()} onClick={() => selectQuote(item)}>Quote selected text</Button>
        <Button disabled={Boolean(reply)} onClick={() => { setReply(item); setQuote(undefined) }}>Edit reply</Button><Button disabled={Boolean(reply)} onClick={() => setRemove(item)}>Delete reply</Button></div>
    </article>)}
    {echoes.data?.length ? <section className="echoes"><h2>Echoes</h2><ul>{echoes.data.map(({ kind, source, target }) =>
      <li key={`${source.id}:${source.reply}:${target.reply}:${kind}`}><Link to={`/capsule/${source.id}${source.reply ? `#reply-${source.reply}` : ''}`}>{source.serial} {titleOf(source)}</Link><span className="muted">{kind === 'future' ? 'Future reply' : kind === 'quote' ? 'Quotation' : kind === 'embed' ? 'Embedded card' : 'Reference'}</span></li>)}</ul></section> : null}
    {remove && <Confirm title="Delete reply?" detail="You can restore this reply for 30 days." label="Delete" close={() => setRemove(undefined)} run={async () => changed(await api<Detail>('reply_delete', { id: detail.id, reply: remove.id }))} />}
    {quotation && <Modal title="Quote selected text" close={() => setQuotation(undefined)}><blockquote className="letter-quote">{quotation.quote}</blockquote>
      <div className="actions"><Button disabled={busy || Boolean(reply)} onClick={() => start(false, quotation)}>Reply to yesterday</Button>
        <Button disabled={busy} className="primary" onClick={() => start(true, quotation)}>Write to tomorrow</Button></div>
    </Modal>}
  </>
}

export function CapsulePage() {
  const { id } = useParams()
  if (!id || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id)) return <NotFound />
  return <Capsule key={id} id={id} />
}
function Capsule({ id }: { id: string }) {
  const { setup } = useApp()
  const zone = setup.profile.timezone
  const location = useLocation()
  const navigate = useNavigate()
  const back = (location.state?.back as string | undefined) ?? '/archive'
  const result = useLoad((signal) => api<Detail>('detail', { id }, signal), id)
  const [manual, setManual] = useState<Detail>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [organize, setOrganize] = useState(false)
  const [animating, setAnimating] = useState(false)
  const [expiredGrace, setExpiredGrace] = useState('')
  const fetchTime = Date.parse(result.data?.checkedAt ?? '')
  const mutationTime = Date.parse(manual?.checkedAt ?? '')
  const followsMutation = result.error || (fetchTime > mutationTime)
  useEffect(() => { if (manual && followsMutation) setManual(undefined) }, [manual, followsMutation])
  const latest = manual && !followsMutation ? manual : result.data
  const detail = latest && editable(latest.state) && latest.graceUntil === expiredGrace ? undefined : latest
  const timing = detail?.state === 'grace' || detail?.withdrawn ? 2500 : 12000
  useRefreshOnReturn(result.retry, timing)
  useEffect(() => {
    if (!animating) return
    const timer = setTimeout(() => setAnimating(false), 880)
    return () => clearTimeout(timer)
  }, [animating])
  useEffect(() => {
    if (!detail || !editable(detail.state) || !detail.graceUntil) return
    const until = Math.max(0, Date.parse(detail.graceUntil) - Date.parse(detail.checkedAt ?? ''))
    if (!Number.isFinite(until) || until >= 2147483647) return
    const timer = setTimeout(() => {
      setExpiredGrace(detail.graceUntil!)
      setManual(undefined)
      result.clear()
      result.retry()
    }, until + 15)
    return () => clearTimeout(timer)
  }, [detail?.graceUntil, detail?.state, detail?.checkedAt])
  function changed(value: Detail) {
    if (value.hidden) { navigate('/settings#hidden-capsules', { replace: true }); return }
    setManual(value)
  }
  async function open() {
    setError(''); setBusy(true)
    try {
      const value = await api<Detail>('open', { id })
      if (!matchMedia('(prefers-reduced-motion: reduce)').matches) setAnimating(true)
      changed(value)
    } catch (failure) { setError(message(failure)); result.retry() } finally { setBusy(false) }
  }
  const date = detail?.unlockAt && formatDate(detail.unlockAt, zone, true)
  const range = detail?.range?.map(formatDay).join(' – ')
  const waiting = detail?.sealedAt ? Math.max(0, Math.floor(((detail.unlockAt ? +new Date(detail.unlockAt) : Date.now()) - +new Date(detail.sealedAt)) / 86400000)) : 0
  if (!detail && result.error === 'This capsule is unavailable.') return <NotFound />
  return <div className="capsule-detail">
    <div className="detail-nav"><Link to={back}><ChevronLeft size={17} /> Back</Link>
      {detail && !animating && <div className="actions">{typeof detail.title === 'string' && !editable(detail.state) &&
        <Button onClick={() => setOrganize(true)}>{detail.favorite && <Star size={15} />} Organize</Button>}
        <Button className="icon" aria-label="Delete capsule" onClick={() => setDeleteOpen(true)}><Trash2 size={17} /></Button></div>}</div>
    {!detail ? <Pending error={result.error} retry={result.retry} /> : animating ?
      <div className="opening-animation ready">
        <div className="opening-letter" aria-hidden="true"><span className="opening-sheet" /><span className="opening-pocket" /><span className="opening-wax">✦</span></div>
        <p role="status">Your someday is here.</p><Button onClick={() => setAnimating(false)}>Skip animation</Button>
      </div> :
      editable(detail.state) ? <DraftEditor detail={detail} changed={changed} /> :
      detail.state === 'opened' ? <>
        <div className="page-heading"><h1>{titleOf(detail)}</h1><span className="metadata">{detail.serial}</span></div>
        <dl className="details-grid reading-dates"><div><dt>Scheduled opening</dt><dd>{date}</dd></div><div><dt>Opened</dt><dd>{detail.openedAt && formatDate(detail.openedAt, zone, true)}</dd></div></dl>
        <Reader detail={detail} changed={changed} />
      </> :
      <div className={`sealed-page ${detail.state}`}>
        <div className={`seal-emblem ${detail.finish?.wax ? 'wax' : ''}`}>{detail.state === 'ready' ? <Mail size={38} strokeWidth={1.2} /> : <LockKeyhole size={32} strokeWidth={1.25} />}</div>
        <span className="metadata">{detail.serial} · {states[detail.state]}</span>
        <h1>{titleOf(detail)}</h1>
        {detail.state === 'ready' ? <>
          {detail.sealedAt && <p>Sealed {formatDate(detail.sealedAt, zone)} · {waiting ? `${waiting} ${waiting === 1 ? 'day' : 'days'} waiting` : 'Less than a day waiting'}</p>}
          <Button disabled={busy} className="pink" onClick={open}>{busy ? 'Opening…' : 'Break the seal'}</Button>
        </> : (date ? <p>This capsule is sealed until {date}.</p> : <p>The opening date is a surprise.{range && <><br />{range}</>}</p>)}
        <ErrorNote error={error} />
      </div>}
    {detail && organize && <Organize detail={detail} close={() => setOrganize(false)} changed={changed} />}
    {deleteOpen && <Confirm title="Delete capsule?" detail="You can restore it from Recently Deleted for 30 days." label="Delete" close={() => setDeleteOpen(false)}
      run={async () => { await api('delete', { id }); navigate('/deleted', { replace: true }) }} />}
  </div>
}
