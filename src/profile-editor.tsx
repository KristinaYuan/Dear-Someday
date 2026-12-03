import { useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { api, message, objectURL, revokeURL } from './api'
import { accountName, Avatar, Button, ErrorNote, useApp } from './common'

const imageTypes = ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif']

async function prepareAvatar(file: File) {
  if (!imageTypes.includes(file.type) || file.size > 10 * 1024 * 1024) {
    throw new Error('Choose a JPG, PNG, WebP, GIF, or AVIF image up to 10 MB.')
  }
  const url = objectURL(file)
  try {
    const image = new Image()
    image.src = url
    await image.decode().catch(() => { throw new Error('This image could not be opened.') })
    const side = Math.min(image.naturalWidth, image.naturalHeight)
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = Math.min(192, side)
    const context = canvas.getContext('2d')
    if (!side || !context) throw new Error('This image could not be opened.')
    context.drawImage(image, (image.naturalWidth - side) / 2, (image.naturalHeight - side) / 2,
      side, side, 0, 0, canvas.width, canvas.height)
    return await new Promise<string>((resolve, reject) => {
      const failure = () => reject(new Error('This image could not be prepared.'))
      canvas.toBlob((blob) => {
        if (!blob) { failure(); return }
        const reader = new FileReader()
        reader.onload = () => resolve(reader.result as string)
        reader.onerror = failure
        reader.readAsDataURL(blob)
      }, 'image/png')
    })
  } finally { revokeURL(url) }
}

export function ProfileEditor({ email }: { email?: string }) {
  const { setup, avatar, refresh } = useApp()
  const profile = setup.profile
  const picker = useRef<HTMLInputElement>(null)
  const [name, setName] = useState<string>()
  const [photo, setPhoto] = useState<string | null>()
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')
  const nameValue = name ?? profile.display_name ?? ''
  const avatarSrc = photo === undefined ? avatar : photo ?? undefined
  const changed = nameValue.trim() !== (profile.display_name ?? '') || photo !== undefined

  async function selectPhoto(file: File) {
    setBusy(true)
    setStatus('')
    setError('')
    try { setPhoto(await prepareAvatar(file)) }
    catch (failure) { setError(message(failure)) }
    finally { setBusy(false) }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!changed || busy) return
    setBusy(true)
    setStatus('')
    setError('')
    try {
      await api('save_identity', {
        display_name: nameValue.trim(),
        ...(photo !== undefined && { avatar: photo?.split(',')[1] ?? null }),
      })
      refresh()
      setName(undefined)
      setPhoto(undefined)
      setStatus('Profile saved.')
    } catch (failure) { setError(message(failure)) }
    finally { setBusy(false) }
  }

  return <form className="account-profile stack" onSubmit={save}>
    <div className="account-profile-fields">
      <Avatar name={nameValue.trim() || accountName(undefined, email)} src={avatarSrc} />
      <div className="stack">
        <label>Display name<input value={nameValue} maxLength={60} autoComplete="nickname" disabled={busy}
          onChange={(event) => { setName(event.currentTarget.value); setStatus('') }} /></label>
        <div className="actions">
          <input ref={picker} type="file" accept={imageTypes.join(',')} hidden onChange={(event) => {
            const file = event.currentTarget.files?.[0]
            event.currentTarget.value = ''
            if (file) void selectPhoto(file)
          }} />
          <Button disabled={busy} onClick={() => picker.current?.click()}>{avatarSrc ? 'Change avatar' : 'Upload avatar'}</Button>
          {(avatarSrc || (photo === undefined && profile.avatar_version)) && <Button disabled={busy}
            onClick={() => { setPhoto(profile.avatar_version ? null : undefined); setStatus('') }}>Remove avatar</Button>}
        </div>
      </div>
    </div>
    <ErrorNote error={error} />
    <div className="actions">
      <Button className="primary" type="submit" disabled={!changed || busy}>Save profile</Button>
      {status && <span className="muted" role="status">{status}</span>}
    </div>
  </form>
}
