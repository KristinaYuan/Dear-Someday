import { createClient } from '@supabase/supabase-js'
import type { JSONContent } from '@tiptap/react'

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined
export const appBase = import.meta.env.BASE_URL

export function authCallbackUrl(reset = false) {
  const suffix = appBase === '/' ? 'auth/callback' : 'auth/callback/'
  const callback = new URL(appBase + suffix, window.location.origin)
  if (reset) callback.searchParams.set('mode', 'reset')
  return callback.href
}

export const supabase = url && key ? createClient(url, key, {
  auth: { flowType: 'pkce', autoRefreshToken: true, persistSession: true, detectSessionInUrl: true },
  global: { fetch: (input, init) => fetch(input, { ...init, cache: 'no-store' }) },
}) : null

export type State = 'draft' | 'grace' | 'sealed' | 'ready' | 'opened'
export type Visibility = 'normal' | 'quiet' | 'mystery' | 'forgotten'
export type Schedule = { kind: 'date' | 'after' | 'special' | 'surprise'; zone: string; date?: string; time?: string; amount?: number; unit?: string; start?: string; end?: string }
export type Finish = { wax?: boolean; stamp?: boolean; stationery?: boolean }
export type Item = {
  id: string; serial?: string; title?: string; state: State; createdAt?: string; sealedAt?: string
  openedAt?: string; deletedAt?: string; unlockAt?: string; graceUntil?: string; graceCap?: string
  collection?: string; visibility?: Visibility; withdrawn?: boolean; range?: [string, string]
  appearance?: string; finish?: Finish; tags?: string[]; favorite?: boolean; reminder?: boolean
  hasFiles?: boolean; originalZone?: string; originalLocal?: string; reply?: string | null
}
export type FileItem = { id: string; name: string; mime: string; size: number; checksum: string }
export type Reply = { id: string; serial: string; createdAt: string; updatedAt?: string; publishedAt?: string; deletedAt?: string; body: JSONContent; files: FileItem[]; version: number }
export type Detail = Item & {
  body?: JSONContent; files?: FileItem[]; replies?: Reply[]; snapshot?: Record<string, string>; hidden?: boolean
  version?: number; checkedAt?: string; future?: boolean; editTitle?: string; editCollection?: string; editTags?: string[]; editFavorite?: boolean
  editAppearance?: string; editFinish?: Finish; editReminder?: boolean; schedule?: Schedule
}
export type Collection = { id: string; name: string; color: string; icon: string; is_builtin: boolean }
export type SpecialDate = { id: string; name: string; day: string }
export type Profile = { display_name?: string | null; avatar_version?: string | null; timezone: string; theme: 'system' | 'light' | 'dark'; reminders: boolean; previews: boolean; atmosphere: boolean; color_progress: boolean }
export type Setup = { profile: Profile; collections: Collection[]; tags: string[]; dates: SpecialDate[]; now: string }
export type Relation = { kind: string; source: Item; target: Item }
export type Thread = { id: string; name: string; members: Item[] }

export class ApiError extends Error {
  status?: number
  constructor(message: string, status?: number) {
    super(message)
    this.status = status
  }
}
export async function api<T>(action: string, p: object = {}, signal?: AbortSignal, accessToken?: string): Promise<T> {
  if (!supabase) throw new Error('Connect Supabase to continue.')
  const endpoint = action === 'profile_avatar' || action === 'save_identity' ? 'someday_identity' : 'someday_api'
  const query = action === 'save_preferences' ? supabase.rpc('someday_preferences', { p }) : supabase.rpc(endpoint, { action, p })
  if (accessToken) query.setHeader('Authorization', `Bearer ${accessToken}`)
  if (signal) query.abortSignal(signal)
  const { data, error, status } = await query
  if (error) {
    if (status === 0) throw new ApiError('Connection lost. Try again.', status)
    if (status === 401) throw new ApiError('Your session expired. Sign in again.', status)
    throw new ApiError(error.code === 'P0001' || error.code === 'PT409' ? error.message : 'The request could not be completed.', status)
  }
  return data as T
}
async function edge(action: string, params: Record<string, string> = {}) {
  const { data } = await supabase!.auth.getSession()
  if (!data.session) throw new Error('Sign in again.')
  return {
    address: `${url}/functions/v1/vault?${new URLSearchParams({ action, ...params })}`,
    headers: { authorization: `Bearer ${data.session.access_token}`, apikey: key! },
  }
}
export async function fileRequest(action: string, params: Record<string, string>, signal?: AbortSignal, body?: object) {
  const request = await edge(action, params)
  const response = await fetch(request.address, {
    method: 'POST', headers: body ? { ...request.headers, 'content-type': 'application/json' } : request.headers,
    cache: 'no-store', signal, body: body && JSON.stringify(body),
  })
  if (!response.ok) {
    const data = await response.json().catch(() => null)
    throw new Error(data?.message ?? 'The file request failed.')
  }
  return response
}
export async function uploadFile(file: File, id: string, reply: string | undefined, signal: AbortSignal, progress: (value: number) => void) {
  const uploadId = crypto.randomUUID()
  const request = await edge('upload', { id: uploadId, capsule: id, ...(reply ? { reply } : {}), size: String(file.size) })
  if (signal.aborted) throw new DOMException('Upload canceled.', 'AbortError')
  return new Promise<FileItem>((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    const abort = () => xhr.abort()
    signal.addEventListener('abort', abort, { once: true })
    xhr.open('POST', request.address)
    xhr.responseType = 'json'
    for (const [name, value] of Object.entries(request.headers)) xhr.setRequestHeader(name, value)
    xhr.setRequestHeader('content-type', file.type || 'application/octet-stream')
    xhr.setRequestHeader('x-file-name', encodeURIComponent(file.name))
    xhr.upload.onprogress = (event) => progress(event.lengthComputable ? event.loaded / event.total : 0)
    xhr.onload = () => xhr.status >= 200 && xhr.status < 300 ? resolve(xhr.response) : reject(new Error(xhr.response?.message ?? 'Upload failed.'))
    xhr.onerror = () => reject(new Error('Upload failed. Check your connection.'))
    xhr.onabort = () => {
      void fileRequest('cancel-upload', { id: uploadId }, AbortSignal.timeout(8000)).catch(() => undefined)
      reject(new DOMException('Upload canceled.', 'AbortError'))
    }
    xhr.onloadend = () => signal.removeEventListener('abort', abort)
    xhr.send(file)
  })
}
export const objectUrls = new Set<string>()
export function objectURL(blob: Blob) {
  const address = URL.createObjectURL(blob)
  objectUrls.add(address)
  return address
}
export function revokeURL(address: string) {
  URL.revokeObjectURL(address)
  objectUrls.delete(address)
}
export function download(blob: Blob, name: string) {
  const address = objectURL(blob)
  const link = document.createElement('a')
  link.download = name
  link.href = address
  link.click()
  setTimeout(() => revokeURL(address), 1000)
}
export const states: Record<State, string> = { draft: 'Draft', grace: 'Grace period', sealed: 'Sealed', ready: 'Ready to open', opened: 'Opened' }
export const appearances = { letter: 'Letter', postcard: 'Postcard', notebook: 'Notebook', keepsake: 'Keepsake', photograph: 'Photograph', parcel: 'Mystery parcel' }
export const readable = (state: State) => state === 'draft' || state === 'grace' || state === 'opened'
export const editable = (state: State) => state === 'draft' || state === 'grace'
export function titleOf(item: Item) {
  if (item.title === undefined) return 'Private capsule'
  return item.title || (editable(item.state) ? 'Dear Diary' : 'Untitled capsule')
}
export const message = (error: unknown) => error instanceof Error ? error.message : 'Something went wrong.'
export const formatDate = (date: string, zone: string, time = false) => new Intl.DateTimeFormat('en', {
  timeZone: zone, dateStyle: 'medium', ...(time ? { timeStyle: 'short' as const } : {}),
}).format(new Date(date))
export const formatDay = (day: string) => formatDate(`${day}T00:00:00Z`, 'UTC')
export function dayKey(date: string, zone: string) {
  const parts = new Intl.DateTimeFormat('en', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(date))
  return ['year', 'month', 'day'].map((part) => parts.find(({ type }) => type === part)?.value).join('-')
}
