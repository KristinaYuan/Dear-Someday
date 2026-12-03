import { Zip, ZipPassThrough, strToU8 } from 'fflate'
import type { JSONContent } from '@tiptap/react'
import { api, download, fileRequest, titleOf } from './api'
import type { Detail, FileItem, Item, Relation } from './api'

type ArchiveExport = { format: string; version: number; capsules: Detail[]; relations: Relation[] }
function markdown(node: JSONContent, files: Map<string, string>): string {
  const content = (node.content ?? []).map((child) => markdown(child, files)).join('')
  switch (node.type) {
    case 'text': {
      let text = (node.text ?? '').replace(/[\\`*_[\]<>]/g, '\\$&')
      for (const mark of node.marks ?? []) {
        if (mark.type === 'bold') text = `**${text}**`
        if (mark.type === 'italic') text = `*${text}*`
        if (mark.type === 'strike') text = `~~${text}~~`
        if (mark.type === 'code') text = `\`${text}\``
      }
      return text
    }
    case 'paragraph': return `${content}\n\n`
    case 'heading': return `${'#'.repeat(Math.max(1, Math.min(3, Number(node.attrs?.level) || 2)))} ${content}\n\n`
    case 'blockquote': return content.trim().split('\n').map((line) => '> ' + line).join('\n') + '\n\n'
    case 'listItem': return `- ${content.trim()}\n`
    case 'bulletList': case 'orderedList': return `${content}\n`
    case 'hardBreak': return '\n'
    case 'horizontalRule': return '\n---\n\n'
    case 'vaultImage': return files.has(node.attrs?.id) ? `![${node.attrs?.alt ?? ''}](${files.get(node.attrs?.id)})\n\n${node.attrs?.caption ?? ''}\n\n` : ''
    case 'capsuleRef': {
      const label = node.attrs?.unavailable ? 'No longer in the archive' : node.attrs?.serial ?? 'Reference'
      return node.attrs?.kind === 'quote' ? `> ${String(node.attrs.quote).split('\n').join('\n> ')}\n\n${label}\n\n` : `${label}\n\n`
    }
    default: return content
  }
}
async function projectReferences(node: JSONContent, targets: Map<string, Promise<Item | null>>, signal: AbortSignal): Promise<void> {
  if (node.type === 'capsuleRef' && node.attrs) {
    const { capsule, reply, kind } = node.attrs
    const key = `${capsule}:${reply ?? ''}`
    if (!targets.has(key)) targets.set(key, api<Item | null>('target', { id: capsule, reply }, signal))
    const item = await targets.get(key)
    node.attrs.unavailable = !item
    if (!item && kind !== 'quote') delete node.attrs.serial
  }
  for (const child of node.content ?? []) await projectReferences(child, targets, signal)
}
export async function exportArchive(signal: AbortSignal) {
  const manifest = await api<ArchiveExport>('export', {}, signal)
  const pieces: BlobPart[] = []
  let zipError: Error | undefined
  const zip = new Zip((error, chunk) => {
    if (error) zipError = error
    else pieces.push(chunk.slice().buffer)
  })
  const targets = new Map<string, Promise<Item | null>>()
  function add(name: string, bytes: Uint8Array) {
    const entry = new ZipPassThrough(name)
    zip.add(entry)
    entry.push(bytes, true)
  }
  async function addLetter(folder: string, title: string, body: JSONContent, files: FileItem[], snapshot?: Record<string, string>) {
    const paths = new Map<string, string>()
    for (const file of files) {
      const response = await fileRequest('download', { id: file.id }, signal)
      const bytes = await response.arrayBuffer()
      const checksum = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (byte) => byte.toString(16).padStart(2, '0')).join('')
      if (bytes.byteLength !== file.size || checksum !== file.checksum) throw new Error('An attachment did not match its saved checksum.')
      const name = `files/${file.id}`
      paths.set(file.id, name)
      add(`${folder}/${name}`, new Uint8Array(bytes))
    }
    await projectReferences(body, targets, signal)
    const notes = snapshot && Object.keys(snapshot).length ? '\n## At the time of writing\n\n' +
      Object.entries(snapshot).map(([name, value]) => `- ${name}: ${value}`).join('\n') + '\n' : ''
    add(`${folder}/letter.md`, strToU8(`# ${title}\n\n${markdown(body, paths)}${notes}`))
  }
  try {
    for (const item of manifest.capsules) {
      if (!item.body) continue
      await addLetter(`capsules/${item.id}`, titleOf(item), item.body, item.files ?? [], item.snapshot)
      for (const reply of item.replies ?? []) {
        if (!reply.deletedAt && reply.body) await addLetter(`capsules/${item.id}/replies/${reply.id}`, reply.serial, reply.body, reply.files ?? [])
      }
    }
    add('manifest.json', strToU8(JSON.stringify(manifest, null, 2)))
    add('README.txt', strToU8('Dear Someday private export\n\nContains readable letters and permitted metadata. A complete recovery requires a separate database and object backup. Original filenames and checksums are recorded in manifest.json.\n'))
    zip.end()
    if (zipError) throw zipError
    signal.throwIfAborted()
    download(new Blob(pieces, { type: 'application/zip' }), 'dear-someday.zip')
  } catch (error) {
    zip.terminate()
    throw error
  }
}
