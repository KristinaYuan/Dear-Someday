import { createContext, useContext, useEffect, useRef, useState } from 'react'
import type { ButtonHTMLAttributes, FormEvent, ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Archive, BookOpen, Box, Camera, CircleAlert, FileText, Heart, LockKeyhole, Mail, MailOpen, Package, Star } from 'lucide-react'
import { Link, useLocation } from 'react-router-dom'
import { dayKey, formatDate, formatDay, message, states, titleOf } from './api'
import type { Item, Profile, Setup } from './api'

export const AppContext = createContext<{ setup: Setup; avatar?: string; refresh: () => void } | null>(null)
export function useApp() { return useContext(AppContext)! }

export function accountName(profile: Profile | undefined, email?: string) {
  return profile?.display_name || email || 'Account'
}

export function Avatar({ name, src }: { name: string; src?: string }) {
  return <span className="monogram" aria-hidden="true">
    {src ? <img src={src} alt="" /> : Array.from(name)[0]?.toLocaleUpperCase()}
  </span>
}

export function useLoad<T>(loader: (signal: AbortSignal) => Promise<T>, fingerprint: string) {
  const [result, set] = useState<{ fingerprint: string; data?: T; error?: string }>({ fingerprint: '' })
  const [revision, retry] = useState(0)
  const ref = useRef(loader)
  ref.current = loader
  useEffect(() => {
    const abort = new AbortController()
    ref.current(abort.signal).then((data) => {
      if (!abort.signal.aborted) set({ fingerprint, data })
    }, (error) => {
      if (!abort.signal.aborted) set({ fingerprint, error: message(error) })
    })
    return () => abort.abort()
  }, [fingerprint, revision])
  return { ...(result.fingerprint === fingerprint ? result : {}), retry: () => retry((n) => n + 1), clear: () => set({ fingerprint: '' }) }
}
export function useRefreshOnReturn(refresh: () => void, interval = 0) {
  const latest = useRef(refresh)
  latest.current = refresh
  useEffect(() => {
    const refreshVisible = () => { if (!document.hidden) latest.current() }
    document.addEventListener('visibilitychange', refreshVisible)
    window.addEventListener('pageshow', refreshVisible)
    const timer = interval ? window.setInterval(refreshVisible, interval) : undefined
    return () => { document.removeEventListener('visibilitychange', refreshVisible); window.removeEventListener('pageshow', refreshVisible); clearInterval(timer) }
  }, [interval])
}
export function Button({ className = '', ...props }: ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button type="button" className={`button ${className}`} {...props} />
}
export function ErrorNote({ error }: { error?: string }) {
  return error ? <p className="error" role="alert"><CircleAlert size={16} /> {error}</p> : null
}
export function NewPasswordFields() {
  return <>
    <label>New password<input name="password" type="password" autoComplete="new-password" required minLength={8} /></label>
    <label>Confirm new password<input name="confirmation" type="password" autoComplete="new-password" required minLength={8} /></label>
  </>
}
export function Pending({ error, retry }: { error?: string; retry?: () => void }) {
  return error ? <><ErrorNote error={error} />{retry && <Button onClick={retry}>Try again</Button>}</> : <p role="status" className="muted">Loading…</p>
}
export function Modal({ title, children, close, className }: { title: string; children: ReactNode; close: () => void; className?: string }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null
    const dialog = ref.current
    dialog?.showModal()
    return () => { dialog?.close(); previous?.focus() }
  }, [])
  return createPortal(<dialog ref={ref} className={className} onSubmit={(event) => event.stopPropagation()} onCancel={(event) => { event.preventDefault(); close() }} aria-label={title}>
    <h2 className={className === 'reading-focus' ? 'sr-only' : undefined}>{title}</h2>{children}
  </dialog>, document.body)
}
export function Confirm({ title, detail, label, close, run }: {
  title: string; detail: string; label: string; close: () => void; run: () => Promise<unknown>
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function submit(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    try { await run(); close() } catch (failure) { setError(message(failure)) } finally { setBusy(false) }
  }
  return <Modal title={title} close={() => { if (!busy) close() }}>
    <form onSubmit={submit}><p>{detail}</p><ErrorNote error={error} />
      <div className="actions"><Button disabled={busy} onClick={close}>Cancel</Button><Button disabled={busy} className="pink" type="submit">{label}</Button></div>
    </form>
  </Modal>
}
export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty"><Archive size={22} strokeWidth={1.4} /><p>{children}</p></div>
}
export const collectionIcons = { letter: Mail, book: BookOpen, image: Camera, star: Star, heart: Heart, box: Box }
const appearanceIcons = { letter: Mail, postcard: FileText, notebook: BookOpen, keepsake: Box, photograph: Camera, parcel: Package }
function countdownLabel(remaining: number) {
  const minutes = Math.floor(remaining / 60000)
  if (remaining <= 0) return 'Arriving soon'
  if (minutes >= 1440) return `${Math.ceil(remaining / 86400000)}d left`
  if (minutes >= 60) return `${Math.floor(minutes / 60)}h left`
  return minutes ? `${minutes}min left` : '<1min left'
}
export function CapsuleCard({ item, list = false }: { item: Item; list?: boolean }) {
  const { setup } = useApp()
  const location = useLocation()
  const profile = setup.profile
  const zone = profile.timezone
  const collection = setup.collections.find(({ id }) => id === item.collection)
  const Icon = (appearanceIcons[item.appearance as keyof typeof appearanceIcons] ?? (item.title === undefined ? LockKeyhole : item.state === 'opened' ? MailOpen : Mail))
  const now = Date.now()
  const countdown = item.state === 'sealed' && item.visibility === 'normal' && !item.range ? item.unlockAt : undefined
  const progress = countdown && item.sealedAt && profile.color_progress
    ? Math.max(0, Math.min(1, (now - Date.parse(item.sealedAt)) / (Date.parse(countdown) - Date.parse(item.sealedAt))))
    : undefined
  return <Link to={`/capsule/${item.id}`} state={{ back: location.pathname + location.search }} className={`capsule ${item.state} ${list ? 'list' : ''}`}
    style={progress === undefined ? undefined : { background: `color-mix(in srgb, var(--blue-soft), var(--pink-soft) ${progress * 100}%)` }}>
    <div className={`capsule-symbol ${item.finish?.wax ? 'wax' : ''} ${item.finish?.stamp ? 'stamp' : ''}`}><Icon size={24} strokeWidth={1.35} /></div>
    <div className="capsule-main"><div className="capsule-id">{item.serial && <span>{item.serial}</span>}<span>{states[item.state]}</span></div>
      <h3>{titleOf(item)}</h3>
      <div className="capsule-meta">{collection && <span>{collection.name}</span>}{item.unlockAt && <span>{formatDate(item.unlockAt, zone)}</span>}
        {!item.unlockAt && item.range && <span>{formatDay(item.range[0])} – {formatDay(item.range[1])}</span>}
        {countdown && <span>{countdownLabel(Date.parse(countdown) - now)}</span>}</div>
    </div>
    {item.favorite && <Star className="favorite-mark" size={16} aria-label="Favorite" />}
  </Link>
}
export function Cards({ items, list = false }: { items: Item[]; list?: boolean }) {
  return <div className={list ? 'cards rows' : 'cards'}>{items.map((item) => <CapsuleCard key={item.id} item={item} list={list} />)}</div>
}
export function Today({ zone }: { zone: string }) {
  return <span className="today-label">Today <time dateTime={dayKey(new Date().toISOString(), zone)}>{formatDate(new Date().toISOString(), zone)}</time></span>
}

const shanghaiZone = 'Asia/Shanghai'
const supportedZones = Intl.supportedValuesOf?.('timeZone') ?? []

export function ZoneInput({ value, change }: { value: string; change: (zone: string) => void }) {
  const [draftZone, setDraftZone] = useState<string>()
  const custom = draftZone !== undefined || !value
  const local = Intl.DateTimeFormat().resolvedOptions().timeZone
  const commonZones = new Set([shanghaiZone, 'UTC', local, value].filter(Boolean))
  const otherZones = supportedZones.filter((zone) => !commonZones.has(zone))
  return <div className="zone-input">
    <label>Time zone<select aria-label="Time zone" value={custom ? '' : value} onChange={(event) => {
      const zone = event.currentTarget.value
      setDraftZone(zone ? undefined : value)
      if (zone) change(zone)
    }}>
      {[...commonZones].map((zone) => <option key={zone} value={zone}>{zone === shanghaiZone ? `${zone} (UTC+8)` : zone}</option>)}
      <option value="">Enter a time zone…</option>
      {otherZones.length > 0 && <optgroup label="Other time zones">
        {otherZones.map((zone) => <option key={zone} value={zone}>{zone}</option>)}
      </optgroup>}
    </select></label>
    {custom && <label>Custom time zone<input value={draftZone ?? value} onChange={(event) => setDraftZone(event.currentTarget.value)}
      onBlur={(event) => {
        const zone = event.currentTarget.value.trim()
        if (zone && zone !== value) change(zone)
      }} onKeyDown={(event) => {
        if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur() }
      }} required /></label>}
  </div>
}
