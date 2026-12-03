import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import type { Session } from '@supabase/supabase-js'
import { Link, useLocation, useOutletContext } from 'react-router-dom'
import { api, fileRequest, formatDay, message, states, supabase } from './api'
import type { Item, Profile, SpecialDate } from './api'
import { Button, Confirm, Empty, ErrorNote, Modal, NewPasswordFields, Pending, ZoneInput, useApp, useLoad } from './common'
import { DateInput } from './date-input'
import { ProfileEditor } from './profile-editor'

const switches = [
  ['reminders', 'Email reminders'],
  ['previews', 'Allow titles in reminder emails'],
  ['atmosphere', 'Time-of-day accents'],
  ['color_progress', 'Change cover color as dates approach'],
] as const
type PreferenceChange = Partial<Pick<Profile, 'theme' | 'timezone' | typeof switches[number][0]>>

function Preferences({ accessToken }: { accessToken: string }) {
  const { setup, refresh } = useApp()
  const [profile, setProfile] = useState<Profile>(setup.profile)
  const [error, setError] = useState('')
  const running = useRef(false)
  const queued = useRef<PreferenceChange>({})
  useEffect(() => {
    if (!running.current) setProfile({ ...setup.profile, ...queued.current })
  }, [setup.profile])

  async function save() {
    if (running.current) return
    running.current = true
    setError('')
    let saved = false
    while (Object.keys(queued.current).length) {
      const change = queued.current
      queued.current = {}
      try {
        const updated = await api<Profile>('save_preferences', change, undefined, accessToken)
        setProfile({ ...updated, ...queued.current })
        saved = true
      } catch (failure) {
        queued.current = { ...change, ...queued.current }
        setError(message(failure))
        break
      }
    }
    running.current = false
    if (saved) refresh()
  }

  function change(patch: PreferenceChange) {
    queued.current = { ...queued.current, ...patch }
    setProfile((current) => ({ ...current, ...patch }))
    void save()
  }

  return <section className="panel settings stack" id="preferences"><h2>Preferences</h2>
    <div className="split"><label>Theme<select aria-label="Theme" value={profile.theme}
      onChange={(event) => change({ theme: event.currentTarget.value as Profile['theme'] })}>
      <option value="system">System</option><option value="light">Light</option><option value="dark">Dark</option>
    </select></label><ZoneInput value={profile.timezone} change={(timezone) => change({ timezone })} /></div>
    <div className="check-options">
      {switches.map(([field, label]) =>
        <label key={field}><input type="checkbox" checked={profile[field]} onChange={(event) => change({ [field]: event.currentTarget.checked })} />{label}</label>)}
    </div>
    {error && <div className="actions"><ErrorNote error={error} /><Button onClick={save}>Retry</Button></div>}
  </section>
}

export function Settings() {
  const { setup, refresh } = useApp()
  const { session, signOut } = useOutletContext<{ session: Session; signOut: () => Promise<void> }>()
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [exporting, setExporting] = useState(false)
  const exportTask = useRef<AbortController | null>(null)
  useEffect(() => () => exportTask.current?.abort(), [])
  const [account, setAccount] = useState<'password' | 'delete'>()
  const [date, setDate] = useState<Partial<SpecialDate>>()
  const [removeDate, setRemoveDate] = useState<SpecialDate>()
  const [removeCapsule, setRemoveCapsule] = useState<Item>()
  const [modalError, setModalError] = useState('')
  const hidden = useLoad((signal) => api<Item[]>('catalog', { view: 'hidden' }, signal), 'hidden')
  const location = useLocation()
  useEffect(() => { if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView() }, [location.hash])
  async function updateAccount(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const form = new FormData(event.currentTarget)
    const currentPassword = String(form.get('current-password') ?? '')
    const password = String(form.get('password') ?? '')
    setModalError('')
    if (account === 'password' && password !== form.get('confirmation')) {
      setModalError('The new passwords do not match.')
      return
    }
    setBusy(true)
    try {
      if (account === 'delete') {
        await fileRequest('delete-account', {}, undefined, { password: currentPassword })
        await signOut()
      } else {
        const auth = supabase!.auth
        const claims = await auth.getClaims(session.access_token)
        if (claims.error) throw claims.error
        const methods = claims.data?.claims.amr?.map((entry) => typeof entry === 'string' ? entry : entry.method) ?? []
        // An email verification session can be exempt from Supabase's current-password policy.
        if (!methods.includes('password')) {
          if (!session.user.email) throw new Error('Sign in with your email to change your password.')
          const verification = await auth.signInWithPassword({ email: session.user.email, password: currentPassword })
          if (verification.error?.code === 'invalid_credentials') {
            setModalError('The current password is incorrect.')
            return
          }
          if (verification.error) throw verification.error
        }
        const { error } = await auth.updateUser({ current_password: currentPassword, password })
        if (error?.code === 'current_password_invalid' || error?.code === 'current_password_mismatch') {
          setModalError('The current password is incorrect.')
          return
        }
        if (error) throw error
        setStatus('Password changed.')
      }
      setAccount(undefined)
    } catch (failure) { setModalError(message(failure)) } finally { setBusy(false) }
  }
  function editAccount(mode: 'password' | 'delete') { setAccount(mode); setModalError(''); setStatus('') }
  return <>
    <div className="page-heading"><h1>Settings</h1></div>
    <ErrorNote error={error} />{status && <p className="notice" role="status">{status}</p>}
    <section className="panel settings"><h2>Account</h2>
      <ProfileEditor email={session.user.email} />
      <p className="account-email metadata">{session.user.email}</p>
      <div className="actions">
        <Button disabled={busy} onClick={() => editAccount('password')}>Change password</Button>
        <Button disabled={busy} onClick={async () => { setBusy(true); try { await signOut() } catch (failure) { setError(message(failure)) } finally { setBusy(false) } }}>Sign out</Button>
      </div>
    </section>
    <Preferences accessToken={session.access_token} />
    <section className="panel settings" id="special-dates"><div className="section-heading"><h2>Special dates</h2><Button onClick={() => { setModalError(''); setDate({ name: '', day: '' }) }}>Add date</Button></div>
      {!setup.dates.length ? <Empty>No special dates saved.</Empty> : <ul className="member-list">{setup.dates.map((item) => <li key={item.id}><span>{item.name} · {formatDay(item.day)}</span>
        <div className="actions"><Button onClick={() => { setModalError(''); setDate(item) }}>Edit</Button><Button onClick={() => setRemoveDate(item)}>Delete</Button></div></li>)}</ul>}
    </section>
    <section className="panel settings" id="hidden-capsules"><h2>Hidden capsules</h2>
      {!hidden.data ? <Pending error={hidden.error} retry={hidden.retry} /> : !hidden.data.length ? <Empty>No hidden capsules.</Empty> :
        <ul className="member-list">{hidden.data.map((item) => <li key={item.id}><span>{item.serial} · {states[item.state]}</span>
          <div className="actions">{['draft', 'grace'].includes(item.state) && <Link className="button" to={`/capsule/${item.id}`}>Edit</Link>}<Button onClick={() => setRemoveCapsule(item)}>Delete</Button></div></li>)}</ul>}
    </section>
    <section className="panel settings"><h2>Privacy and backup</h2>
      <p className="muted">Your export includes readable content and public capsule details. Administrators with server or backup access can read stored data.</p>
      <div className="actions"><Button disabled={exporting} onClick={async () => {
        setExporting(true); setError(''); setStatus('')
        try { const task = new AbortController(); exportTask.current = task; const { exportArchive } = await import('./portability'); await exportArchive(task.signal); setStatus('Archive exported.') }
        catch (failure) { setError(message(failure)) } finally { setExporting(false) }
      }}>{exporting ? 'Exporting…' : 'Export archive'}</Button>
      <Button disabled={busy} onClick={() => editAccount('delete')}>Delete account</Button></div>
    </section>
    {account && <Modal title={account === 'delete' ? 'Delete account?' : 'Change password'} close={() => { if (!busy) setAccount(undefined) }}>
      <form className="stack" onSubmit={updateAccount}>
        {account === 'delete' && <p>All capsules and account data will be permanently deleted. Backup copies expire on the backup retention schedule.</p>}
        <label>{account === 'delete' ? 'Confirm your password' : 'Current password'}
          <input name="current-password" type="password" autoComplete="current-password" required />
        </label>
        {account === 'password' && <>
          <NewPasswordFields />
          {!busy && <Link className="text-link" to="/auth/forgot">Forgot password?</Link>}
        </>}
        <ErrorNote error={modalError} /><div className="actions"><Button disabled={busy} onClick={() => setAccount(undefined)}>Cancel</Button>
          <Button disabled={busy} className={account === 'delete' ? 'pink' : 'primary'} type="submit">{account === 'delete' ? 'Delete account' : 'Save'}</Button></div>
      </form>
    </Modal>}
    {date && <Modal title={date.id ? 'Edit date' : 'Add date'} close={() => setDate(undefined)}><form className="stack" onSubmit={async (event) => {
      event.preventDefault(); setBusy(true); setModalError('')
      try { await api('special', date); refresh(); setDate(undefined) } catch (failure) { setModalError(message(failure)) } finally { setBusy(false) }
    }}>
      <label>Name<input required maxLength={80} value={date.name} onChange={(e) => setDate({ ...date, name: e.target.value })} /></label>
      <DateInput label="Date" required value={date.day} onChange={(day) => setDate({ ...date, day })} />
      <ErrorNote error={modalError} /><div className="actions"><Button onClick={() => setDate(undefined)}>Cancel</Button><Button className="primary" disabled={busy} type="submit">Save date</Button></div>
    </form></Modal>}
    {removeDate && <Confirm title="Delete special date?" detail="Existing opening schedules will keep their dates." label="Delete" close={() => setRemoveDate(undefined)} run={async () => { await api('special', { id: removeDate.id, op: 'delete' }); refresh() }} />}
    {removeCapsule && <Confirm title="Delete hidden capsule?" detail="You can restore it for 30 days." label="Delete" close={() => setRemoveCapsule(undefined)} run={async () => { await api('delete', { id: removeCapsule.id }); hidden.retry() }} />}
  </>
}
