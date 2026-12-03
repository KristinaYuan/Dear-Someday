import '@fontsource-variable/cormorant-garamond'
import '@fontsource-variable/cormorant-garamond/wght-italic.css'
import '@fontsource-variable/inter'
import '@fontsource-variable/lora'
import '@fontsource-variable/lora/wght-italic.css'
import '@fontsource-variable/noto-serif-sc'
import '@fontsource-variable/noto-sans-sc'
import './styles.css'
import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { createRoot } from 'react-dom/client'
import { Archive, CalendarDays, ChartNoAxesColumnIncreasing, CircleHelp, FilePenLine, Folder, Home as HomeIcon, Mail, Menu, Plus, Settings as SettingsIcon, Sparkles, Trash2, X } from 'lucide-react'
import { createBrowserRouter, Link, NavLink, Outlet, RouterProvider, useLocation, useNavigate, useParams } from 'react-router-dom'
import type { Session } from '@supabase/supabase-js'
import { api, appBase, authCallbackUrl, message, objectUrls, revokeURL, supabase } from './api'
import type { Setup } from './api'
import { accountName, AppContext, Avatar, Button, ErrorNote, NewPasswordFields, Pending, useLoad, useRefreshOnReturn } from './common'
import { NotFound } from './not-found'

const navigation = [
  ['Home', '/', HomeIcon], ['Archive', '/archive', Archive], ['Timeline', '/timeline', CalendarDays],
  ['Collections', '/collections', Folder], ['Correspondence', '/correspondence', Mail],
  ['Constellations', '/constellations', Sparkles], ['Drafts', '/drafts', FilePenLine],
  ['Recently Deleted', '/deleted', Trash2], ['Settings', '/settings', SettingsIcon], ['Guide', '/guide', CircleHelp],
] as const
const authModes = new Set(['sign-in', 'sign-up', 'forgot', 'reset', 'callback'])

function followBrowserTheme(theme: Setup['profile']['theme']) {
  const system = matchMedia('(prefers-color-scheme: dark)')
  const apply = () => {
    const dark = theme === 'dark' || (theme === 'system' && system.matches)
    document.querySelector('link[rel="icon"]')?.setAttribute('href', appBase + (dark ? 'mark-dark.svg' : 'mark.svg'))
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#1E252F' : '#F9F5EF')
  }
  apply()
  system.addEventListener('change', apply)
  return () => system.removeEventListener('change', apply)
}

function Brand() {
  return <Link to="/" className="brand"><span className="brand-mark" aria-hidden="true" /><span>Dear Someday</span></Link>
}
function Auth({ mode, configured, accountEmail, invalidLink }: {
  mode: string; configured: boolean; accountEmail?: string; invalidLink?: boolean
}) {
  const location = useLocation()
  const navigate = useNavigate()
  const [email, setEmail] = useState('')
  const [status, setStatus] = useState(location.state?.passwordReset === true ? 'Password reset. Sign in with your new password.' : '')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const isUp = mode === 'sign-up'
  const forgot = mode === 'forgot'
  const reset = mode === 'reset'
  const authError = invalidLink || new URLSearchParams(location.search).has('error') || new URLSearchParams(location.hash.slice(1)).has('error')
  const label = isUp ? 'Sign up' : forgot ? 'Send reset link' : reset ? 'Set new password' : 'Sign in'
  const next = new URLSearchParams(location.search).get('next')
  const nextPath = next?.startsWith('/') && !next.startsWith('//') && !next.includes('\\') ? next : '/'
  const suffix = nextPath === '/' ? '' : `?next=${encodeURIComponent(nextPath)}`
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!supabase || busy) return
    const form = new FormData(event.currentTarget)
    const password = String(form.get('password') ?? '')
    setError(''); setStatus('')
    if (reset && password !== form.get('confirmation')) {
      setError('The new passwords do not match.')
      return
    }
    setBusy(true)
    try {
      if (isUp) {
        const { error: failure } = await supabase.auth.signUp({ email, password, options: { emailRedirectTo: authCallbackUrl() } })
        if (failure) throw failure
        setStatus('Check your email to confirm your account.')
      } else if (forgot) {
        const { error: failure } = await supabase.auth.resetPasswordForEmail(accountEmail ?? email, { redirectTo: authCallbackUrl(true) })
        if (failure) throw failure
        setStatus(accountEmail ? 'Check your email for a reset link.' : 'If the account exists, a reset link is on its way.')
      } else if (reset) {
        const { error: failure } = await supabase.auth.updateUser({ password })
        if (failure) throw failure
        await supabase.auth.signOut({ scope: 'local' })
        navigate('/auth/sign-in', { replace: true, state: { passwordReset: true } })
      } else {
        const { error: failure } = await supabase.auth.signInWithPassword({ email, password })
        if (failure) throw failure
        navigate(nextPath, { replace: true })
      }
    } catch (failure) { setError(message(failure)) } finally { setBusy(false) }
  }
  return <div className="auth-page">
    <div className="auth-shell">
      <section className="auth-cover" aria-label="Dear Someday">
        <Brand /><div className="letter-art" aria-hidden="true"><div className="art-note"><span></span><i></i><i></i><i></i></div><div className="art-envelope"><div></div><b>✦</b></div></div>
        <p>Until today becomes<br /> a memory.</p>
      </section>
      <section className="auth-panel">
        <h1>{isUp ? 'Create an account' : forgot ? 'Reset password' : reset ? 'Choose a new password' : 'Sign in'}</h1>
        {!configured ? <ErrorNote error="Connect Supabase to enable accounts. See the setup guide." /> : <>
          <form onSubmit={submit} className="stack">
            {!reset && <label>Email<input type="email" autoComplete="email" required value={accountEmail ?? email}
              readOnly={Boolean(accountEmail)} onChange={(e) => setEmail(e.target.value)} /></label>}
            {reset ? <NewPasswordFields /> : !forgot && <label>Password<input name="password" type="password"
              autoComplete={isUp ? 'new-password' : 'current-password'} required minLength={isUp ? 8 : undefined} /></label>}
            {!isUp && !forgot && !reset && <Link className="text-link" to={`/auth/forgot${suffix}`}>Forgot password?</Link>}
            <ErrorNote error={error || (authError && !status ? 'This email link expired or is invalid.' : '')} />
            {status && <p role="status">{status}</p>}
            <Button className="primary full" type="submit" disabled={busy}>{busy ? 'Please wait…' : label}</Button>
          </form>
          {!reset && <p className="auth-alternate">{accountEmail ? <Link to="/settings">Back to settings</Link>
            : <Link to={`/auth/${isUp || forgot ? 'sign-in' : 'sign-up'}${suffix}`}>{isUp || forgot ? 'Sign in' : 'Sign up'}</Link>}</p>}
        </>}
      </section>
    </div>
  </div>
}

function Workspace({ session, signOut }: { session: Session; signOut: () => Promise<void> }) {
  const setup = useLoad((signal) => api<Setup>('setup', {}, signal), session.user.id)
  const location = useLocation()
  const navigate = useNavigate()
  const [mobile, setMobile] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const profile = setup.data?.profile
  const name = accountName(profile, session.user.email)
  const avatarVersion = profile?.avatar_version
  const avatar = useLoad((signal) => avatarVersion
    ? api<string | null>('profile_avatar', { version: avatarVersion }, signal)
    : Promise.resolve(null), avatarVersion ?? 'no-avatar')
  const avatarSrc = avatar.data ? `data:image/png;base64,${avatar.data.replace(/\s/g, '')}` : undefined
  const atmosphereZone = profile?.atmosphere ? profile.timezone : undefined
  const [localHour, setLocalHour] = useState(12)
  useEffect(() => {
    if (!atmosphereZone) return
    const update = () => setLocalHour(Number(new Intl.DateTimeFormat('en', { timeZone: atmosphereZone, hour: 'numeric', hourCycle: 'h23' }).format(new Date())))
    update()
    const timer = setInterval(update, 60000)
    return () => clearInterval(timer)
  }, [atmosphereZone])
  const atmosphere = atmosphereZone ? localHour < 6 || localHour >= 21 ? 'night' : localHour < 11 ? 'morning' : localHour < 17 ? 'day' : 'evening' : undefined
  useEffect(() => {
    const theme = profile?.theme ?? 'system'
    document.documentElement.dataset.theme = theme
    const stop = followBrowserTheme(theme)
    return () => { delete document.documentElement.dataset.theme; stop() }
  }, [profile?.theme])
  useRefreshOnReturn(() => {
    setup.retry()
    if (avatar.error) avatar.retry()
  })
  async function create() {
    setBusy(true); setError('')
    try {
      const { id } = await api<{ id: string }>('create')
      setMobile(false); navigate(`/capsule/${id}`)
    } catch (failure) { setError(message(failure)) } finally { setBusy(false) }
  }
  const composing = location.pathname.startsWith('/capsule/')
  return <div className={`workspace ${composing ? 'detail-layout' : ''}`} data-atmosphere={atmosphere}>
    <a className="button skip-link" href="#content">Skip to content</a>
    <header className="mobile-header">
      <Button className="icon" aria-label={mobile ? 'Close navigation' : 'Open navigation'} aria-expanded={mobile} aria-controls="sidebar" onClick={() => setMobile(!mobile)}>{mobile ? <X size={20} /> : <Menu size={20} />}</Button>
      <Brand /><Button className="icon primary new-capsule-button" aria-label="New capsule" disabled={busy || !setup.data} onClick={create}><Plus size={20} /></Button>
    </header>
    <aside id="sidebar" className={`sidebar ${mobile ? 'expanded' : ''}`} onKeyDown={(e) => { if (e.key === 'Escape') setMobile(false) }}>
      <Brand />
      <Button className="primary sidebar-create new-capsule-button" disabled={busy || !setup.data} onClick={create}><Plus size={17} /> New capsule</Button>
      <nav aria-label="Main navigation">
        {navigation.map(([label, path, Icon]) => <NavLink key={path} to={path} end={path === '/'} onClick={() => setMobile(false)}><Icon size={18} strokeWidth={1.6} />{label}</NavLink>)}
      </nav>
      <NavLink to="/account" onClick={() => setMobile(false)} className="account-link" title="Account statistics"
        aria-label={`Account statistics for ${name}`}>
        <Avatar name={name} src={avatarSrc} />
        <span>{name}</span><ChartNoAxesColumnIncreasing size={16} aria-hidden="true" />
      </NavLink>
    </aside>
    <main id="content" className="main">
      <ErrorNote error={error} />
      {setup.data ? <AppContext.Provider value={{ setup: setup.data, avatar: avatarSrc, refresh: setup.retry }}><Outlet context={{ session, signOut }} /></AppContext.Provider>
        : <Pending error={setup.error} retry={setup.retry} />}
    </main>
  </div>
}
function Root() {
  const [session, setSession] = useState<Session | null | undefined>(supabase ? undefined : null)
  useEffect(() => { if (!session) return followBrowserTheme('system') }, [Boolean(session)])
  const location = useLocation()
  const navigate = useNavigate()
  const { mode: requestedMode, '*': unmatched } = useParams()
  const mode = requestedMode && authModes.has(requestedMode) ? requestedMode : undefined
  const notFound = unmatched !== undefined || Boolean(requestedMode && !mode)
  const verifying = useRef(false)
  const callback = new URLSearchParams(location.search)
  const tokenHash = callback.get('token_hash')
  const mailType = callback.get('type')
  const recoveryToken = mode === 'reset' ? session?.access_token : undefined
  const recoverySession = location.state?.recoverySession as string | undefined
  const recovery = useLoad(async () => {
    if (!recoveryToken || !supabase) return false
    const { data, error } = await supabase.auth.getClaims(recoveryToken)
    if (error) throw error
    const claims = data?.claims
    if (!claims) return false
    const methods = claims.amr?.map((entry) => typeof entry === 'string' ? entry : entry.method) ?? []
    // Token-hash verification can issue an OTP session. Match it to the verified callback session.
    return methods.includes('recovery') || Boolean(recoverySession && claims.session_id === recoverySession && methods.includes('otp'))
  }, recoveryToken ? `${recoveryToken}:${recoverySession ?? ''}` : 'no-recovery')
  useEffect(() => {
    if (!supabase) return
    const { data } = supabase.auth.onAuthStateChange((_event, session) => setSession(session))
    return () => data.subscription.unsubscribe()
  }, [])
  useEffect(() => {
    if (mode !== 'callback' || !tokenHash || verifying.current) return
    if (!supabase || (mailType !== 'signup' && mailType !== 'recovery')) {
      navigate('/auth/sign-in?error=link', { replace: true })
      return
    }
    verifying.current = true
    const invalidLink = mailType === 'recovery' ? '/auth/forgot?error=link' : '/auth/sign-in?error=link'
    const auth = supabase.auth
    void auth.verifyOtp({ token_hash: tokenHash, type: mailType }).then(async ({ error, data }) => {
      if (error || !data.session) throw error ?? new Error('No session was created.')
      if (mailType === 'signup') {
        navigate('/', { replace: true })
        return
      }
      const claims = await auth.getClaims(data.session.access_token)
      if (!claims.data?.claims.session_id) throw claims.error ?? new Error('No recovery session was created.')
      navigate('/auth/reset', { replace: true, state: { recoverySession: claims.data.claims.session_id } })
    }).catch(() => navigate(invalidLink, { replace: true }))
    return () => { verifying.current = false }
  }, [mode, tokenHash, mailType, navigate])
  useEffect(() => {
    if (mode !== 'callback' || session === undefined || tokenHash) return
    // Supabase removes the authorization code from the browser URL after a successful exchange.
    const query = new URLSearchParams(window.location.search)
    const hash = new URLSearchParams(window.location.hash.slice(1))
    const failed = !session || query.has('code') || query.has('error') || hash.has('error')
    const reset = query.get('mode') === 'reset'
    navigate(reset ? (failed ? '/auth/forgot?error=link' : '/auth/reset') : (failed ? '/auth/sign-in?error=link' : '/'), { replace: true })
  }, [session, mode, tokenHash, navigate])
  useEffect(() => {
    if (!session) for (const address of objectUrls) revokeURL(address)
  }, [session?.user.id])
  async function signOut() {
    const { error } = await supabase!.auth.signOut({ scope: 'local' })
    if (error) throw error
    setSession(null)
    navigate('/auth/sign-in', { replace: true })
  }
  useEffect(() => {
    if (session === null && supabase && !notFound && !mode && location.pathname !== '/') {
      navigate(`/auth/sign-in?next=${encodeURIComponent(location.pathname + location.search + location.hash)}`, { replace: true })
    }
  }, [session, mode, notFound, location.pathname, location.search, location.hash, navigate])
  if (session === undefined || mode === 'callback') return <div className="auth-loading"><Pending /></div>
  if (mode === 'reset') {
    if (recoveryToken && recovery.data === undefined) return <div className="auth-loading"><Pending error={recovery.error} retry={recovery.retry} /></div>
    return recovery.data ? <Auth key="reset" mode="reset" configured />
      : <Auth key="invalid-reset" mode="forgot" configured={Boolean(supabase)} accountEmail={session?.user.email} invalidLink />
  }
  if (mode === 'forgot') return <Auth key="forgot" mode="forgot" configured={Boolean(supabase)} accountEmail={session?.user.email} />
  if (!session && notFound) return <NotFound standalone />
  if (!session) return <Auth key={mode ?? 'sign-in'} mode={mode ?? 'sign-in'} configured={Boolean(supabase)} />
  if (mode) {
    const next = new URLSearchParams(location.search).get('next')
    return <div className="auth-loading"><Link className="button primary" to={next?.startsWith('/') && !next.startsWith('//') && !next.includes('\\') ? next : '/'}>Open Dear Someday</Link></div>
  }
  return <Workspace key={session.user.id} session={session} signOut={signOut} />
}
const router = createBrowserRouter([{ path: '/', element: <Root />, hydrateFallbackElement: <div className="auth-loading"><Pending /></div>, children: [
  { index: true, lazy: async () => ({ Component: (await import('./archive')).Home }) },
  { path: 'auth/:mode', element: <NotFound /> },
  { path: 'archive', lazy: async () => ({ Component: (await import('./archive')).ArchivePage }) },
  { path: 'drafts', lazy: async () => ({ Component: (await import('./archive')).Drafts }) },
  { path: 'timeline', lazy: async () => ({ Component: (await import('./archive')).Timeline }) },
  { path: 'collections', lazy: async () => ({ Component: (await import('./archive')).Collections }) },
  { path: 'correspondence', lazy: async () => ({ Component: (await import('./correspondence')).Correspondence }) },
  { path: 'constellations', lazy: async () => ({ Component: (await import('./correspondence')).Constellations }) },
  { path: 'deleted', lazy: async () => ({ Component: (await import('./archive')).RecentlyDeleted }) },
  { path: 'account', lazy: async () => ({ Component: (await import('./account')).Account }) },
  { path: 'guide', lazy: async () => ({ Component: (await import('./guide')).Guide }) },
  { path: 'settings', lazy: async () => ({ Component: (await import('./settings')).Settings }) },
  { path: 'capsule/:id', lazy: async () => ({ Component: (await import('./capsule')).CapsulePage }) },
  { path: '*', element: <NotFound /> },
] }], { basename: appBase })
document.addEventListener('invalid', (event) => {
  const field = event.target
  if (!(field instanceof HTMLInputElement || field instanceof HTMLSelectElement || field instanceof HTMLTextAreaElement)) return
  const validity = field.validity
  const text = validity.valueMissing ? 'Complete this field.' : validity.typeMismatch && field.type === 'email' ? 'Enter a valid email address.'
    : validity.tooShort ? `Enter at least ${(field as HTMLInputElement).minLength} characters.` : 'Check this value.'
  field.setCustomValidity(text)
}, true)
document.addEventListener('input', ({ target }) => {
  if (target instanceof HTMLInputElement || target instanceof HTMLSelectElement || target instanceof HTMLTextAreaElement) target.setCustomValidity('')
})
createRoot(document.getElementById('root')!).render(<RouterProvider router={router} />)
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => { void navigator.serviceWorker.register(appBase + 'sw.js').catch(() => undefined) })
}
