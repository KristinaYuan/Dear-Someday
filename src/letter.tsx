import { Node, mergeAttributes } from '@tiptap/core'
import type { Editor, JSONContent } from '@tiptap/react'
import { EditorContent, NodeViewWrapper, ReactNodeViewRenderer, useEditor } from '@tiptap/react'
import type { NodeViewProps } from '@tiptap/react'
import Placeholder from '@tiptap/extension-placeholder'
import StarterKit from '@tiptap/starter-kit'
import { Bold, Heading1, Heading2, Heading3, Italic, Link2, List, ListOrdered, Paperclip, Quote, Redo2, Strikethrough, Underline, Undo2, ImagePlus } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { api, download, fileRequest, formatDate, message, objectURL, revokeURL, states, titleOf, uploadFile } from './api'
import type { Detail, FileItem, Item } from './api'
import { Button, Empty, ErrorNote, Modal, Pending, useApp, useLoad, useRefreshOnReturn } from './common'

type RefAttrs = { capsule: string; reply?: string; serial?: string; kind: 'reference' | 'quote' | 'embed'; quote?: string }
type ImageAttrs = { id: string; alt?: string; caption?: string }
const raster = ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/avif']

function RefContent({ attrs }: { attrs: RefAttrs }) {
  const { setup } = useApp()
  const ref = useLoad((signal) => api<Item | null>('target', { id: attrs.capsule, reply: attrs.reply }, signal), JSON.stringify([attrs.capsule, attrs.reply]))
  useRefreshOnReturn(ref.retry, 15000)
  const target = ref.data
  const destination = `/capsule/${attrs.capsule}${attrs.reply ? `#reply-${attrs.reply}` : ''}`
  const credit = target ? <Link to={destination}>{target.serial} {titleOf(target)}</Link> : <span className="muted">{ref.data === undefined && !ref.error ? 'Loading reference…' : 'No longer in the archive'}</span>
  if (attrs.kind === 'quote') return <blockquote className="letter-quote"><p>{attrs.quote}</p><cite>{credit}</cite></blockquote>
  if (attrs.kind === 'embed') return <div className="embedded">{credit}{target && <span className="muted">{states[target.state]}{target.unlockAt && ` · ${formatDate(target.unlockAt, setup.profile.timezone)}`}</span>}</div>
  return <p className="letter-reference">{credit}</p>
}

function useFileUrl(id: string) {
  const [address, setAddress] = useState('')
  const [error, setError] = useState('')
  const latest = useRef('')
  const abort = useRef<AbortController | null>(null)
  useEffect(() => {
    function refresh() {
      if (document.hidden) return
      abort.current?.abort()
      const request = new AbortController()
      abort.current = request
      fileRequest('download', { id, inline: 'true' }, request.signal).then((response) => response.blob()).then((blob) => {
        if (request.signal.aborted) return
        if (!latest.current) { latest.current = objectURL(blob); setAddress(latest.current) }
        setError('')
      }).catch((failure) => {
        if (request.signal.aborted) return
        if (latest.current) revokeURL(latest.current)
        latest.current = ''; setAddress(''); setError(message(failure))
      })
    }
    refresh()
    // Guarded downloads are independent of the object URL used by an existing preview.
    return () => { abort.current?.abort(); if (latest.current) revokeURL(latest.current); latest.current = '' }
  }, [id])
  return { address, error }
}
function VaultImage({ attrs, edit }: { attrs: ImageAttrs; edit?: (patch: Partial<ImageAttrs>) => void }) {
  const { address, error } = useFileUrl(attrs.id)
  const [view, setView] = useState(false)
  const [editing, setEditing] = useState(false)
  return <figure className="letter-image">
    {address ? <button className="image-button" type="button" onClick={() => setView(true)} aria-label={attrs.alt ? `View original: ${attrs.alt}` : 'View original image'}>
      <img src={address} alt={attrs.alt || ''} />
    </button> : <p className="muted" role="status">{error || 'Loading image…'}</p>}
    {attrs.caption && <figcaption>{attrs.caption}</figcaption>}
    {edit && <Button onClick={() => setEditing(true)}>Image details</Button>}
    {view && <Modal title="Original image" close={() => setView(false)}><img className="original" src={address} alt={attrs.alt || ''} /><div className="actions"><Button onClick={() => setView(false)}>Close</Button></div></Modal>}
    {editing && <Modal title="Image details" close={() => setEditing(false)}>
      <div className="stack"><label>Caption<input value={attrs.caption ?? ''} maxLength={400} onChange={(e) => edit?.({ caption: e.target.value })} /></label>
        <label>Alt text<input value={attrs.alt ?? ''} maxLength={400} onChange={(e) => edit?.({ alt: e.target.value })} /></label>
        <div className="actions"><Button onClick={() => setEditing(false)}>Done</Button></div></div>
    </Modal>}
  </figure>
}
function ImageView({ node, updateAttributes, editor }: NodeViewProps) {
  return <NodeViewWrapper contentEditable={false}><VaultImage attrs={node.attrs as ImageAttrs} edit={editor.isEditable ? updateAttributes : undefined} /></NodeViewWrapper>
}
function ReferenceView({ node }: NodeViewProps) {
  return <NodeViewWrapper contentEditable={false}><RefContent attrs={node.attrs as RefAttrs} /></NodeViewWrapper>
}
const ImageNode = Node.create({
  name: 'vaultImage', group: 'block', atom: true, draggable: true,
  addAttributes: () => ({ id: { default: null }, alt: { default: '' }, caption: { default: '' } }),
  parseHTML: () => [],
  renderHTML: ({ HTMLAttributes }) => ['figure', mergeAttributes(HTMLAttributes, { 'data-vault-image': '' })],
  addNodeView: () => ReactNodeViewRenderer(ImageView),
})
const ReferenceNode = Node.create({
  name: 'capsuleRef', group: 'block', atom: true, draggable: true,
  addAttributes: () => ({ capsule: { default: null }, reply: { default: null }, serial: { default: null }, kind: { default: 'reference' }, quote: { default: null } }),
  parseHTML: () => [],
  renderHTML: ({ HTMLAttributes }) => ['div', mergeAttributes(HTMLAttributes, { 'data-capsule-ref': '' })],
  addNodeView: () => ReactNodeViewRenderer(ReferenceView),
})
function safeLink(value: string) {
  try {
    const url = new URL(value)
    return ['https:', 'http:', 'mailto:'].includes(url.protocol) ? url.href : null
  } catch { return null }
}
function InlineText({ node }: { node: JSONContent }) {
  let text: ReactNode = node.text
  for (const mark of node.marks ?? []) {
    if (mark.type === 'bold') text = <strong>{text}</strong>
    if (mark.type === 'italic') text = <em>{text}</em>
    if (mark.type === 'underline') text = <u>{text}</u>
    if (mark.type === 'strike') text = <s>{text}</s>
    if (mark.type === 'code') text = <code>{text}</code>
    if (mark.type === 'link') {
      const url = safeLink(mark.attrs?.href ?? '')
      if (url) text = <a href={url} target="_blank" rel="noopener noreferrer">{text}</a>
    }
  }
  return <>{text}</>
}
function RenderNode({ node }: { node: JSONContent }) {
  const children = node.content?.map((child, index) => <RenderNode key={index} node={child} />)
  switch (node.type) {
    case 'text': return <InlineText node={node} />
    case 'paragraph': return <p>{children?.length ? children : <br />}</p>
    case 'heading': return node.attrs?.level === 3 ? <h3>{children}</h3> : <h2>{children}</h2>
    case 'bulletList': return <ul>{children}</ul>
    case 'orderedList': return <ol start={Number(node.attrs?.start) || 1}>{children}</ol>
    case 'listItem': return <li>{children}</li>
    case 'blockquote': return <blockquote>{children}</blockquote>
    case 'codeBlock': return <pre><code>{children}</code></pre>
    case 'hardBreak': return <br />
    case 'horizontalRule': return <hr />
    case 'vaultImage': return <VaultImage attrs={node.attrs as ImageAttrs} />
    case 'capsuleRef': return <RefContent attrs={node.attrs as RefAttrs} />
    default: return <>{children}</>
  }
}
export function Letter({ body }: { body: JSONContent }) {
  return <div className="letter"><RenderNode node={body} /></div>
}
export function FileList({ files, remove }: { files: FileItem[]; remove?: (id: string) => Promise<void> }) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState<string>()
  const active = useRef<AbortController | null>(null)
  useEffect(() => () => active.current?.abort(), [])
  if (!files.length) return null
  async function run(file: FileItem, deleting: boolean) {
    setError(''); setBusy(file.id)
    try {
      if (deleting && remove) await remove(file.id)
      else {
        const guard = new AbortController()
        active.current?.abort()
        active.current = guard
        const response = await fileRequest('download', { id: file.id }, guard.signal)
        const blob = await response.blob()
        if (!guard.signal.aborted) download(blob, file.name)
      }
    } catch (reason) { setError(message(reason)) } finally { setBusy(undefined) }
  }
  return <section className="files"><h3>Attachments</h3><ErrorNote error={error} />
    <ul>{files.map((file) => <li key={file.id}><Paperclip size={16} /><span title={file.name}>{file.name}</span><small>{(file.size / 1024).toFixed(1)} KB</small>
      <Button disabled={busy === file.id} onClick={() => run(file, false)}>Download</Button>
      {remove && <Button disabled={busy === file.id} onClick={() => run(file, true)}>Remove</Button>}</li>)}</ul>
  </section>
}

type Upload = { key: string; file: File; inline: boolean; progress: number; abort: AbortController; error?: string }
export function Composer({ id, reply, initial, initialFiles, placeholder, onChange, onUploading, quote, beforeRemove }: {
  id: string; reply?: string; initial: JSONContent; initialFiles: FileItem[]; placeholder?: string;
  onChange: (body: JSONContent) => void; onUploading: (busy: boolean) => void; quote?: RefAttrs; beforeRemove?: () => Promise<boolean>
}) {
  const [files, setFiles] = useState(initialFiles)
  const [uploads, setUploads] = useState<Upload[]>([])
  const [link, setLink] = useState<string>()
  const [linkError, setLinkError] = useState('')
  const [picker, setPicker] = useState<'reference' | 'embed' | 'quote'>()
  const [quoteTarget, setQuoteTarget] = useState<Item>()
  const [quoteError, setQuoteError] = useState('')
  const selectableLetter = useRef<HTMLDivElement>(null)
  const [search, setSearch] = useState('')
  const [trigger, setTrigger] = useState<{ from: number; to: number; query: string }>()
  const fileInput = useRef<HTMLInputElement>(null)
  const imageInput = useRef<HTMLInputElement>(null)
  const controllers = useRef(new Set<AbortController>())
  const callbacks = useRef({ onChange, onUploading })
  callbacks.current = { onChange, onUploading }
  const receive = useRef<(file: File, inline: boolean) => void>(() => undefined)
  const refreshTrigger = (editor: Editor) => {
    const { $from, empty, from } = editor.state.selection
    let token: RegExpMatchArray | null = null
    if (empty && $from.parent.isTextblock) {
      const before = $from.parent.textBetween(0, $from.parentOffset, '\n', '\ufffc')
      token = before.match(/(?:^|\s)(#[\p{L}\p{N}-]*)$/u)
    }
    setTrigger(token ? { from: from - token[1].length, to: from, query: token[1] } : undefined)
  }
  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        heading: { levels: [1, 2, 3] },
        link: { openOnClick: false, protocols: ['mailto'], isAllowedUri: (value) => Boolean(safeLink(value)) },
      }),
      ...(placeholder ? [Placeholder.configure({ placeholder })] : []),
      ImageNode, ReferenceNode,
    ],
    content: initial,
    shouldRerenderOnTransaction: true,
    editorProps: {
      attributes: { class: 'letter editor-surface', 'aria-label': 'Letter', role: 'textbox', 'aria-multiline': 'true' },
      handlePaste(_view, event) {
        const images = Array.from(event.clipboardData?.files ?? []).filter((entry) => raster.includes(entry.type))
        if (!images.length) return false
        images.forEach((file) => receive.current(file, true))
        return true
      },
      handleDrop(_view, event) {
        const dropped = Array.from(event.dataTransfer?.files ?? [])
        if (!dropped.length) return false
        dropped.forEach((file) => receive.current(file, raster.includes(file.type)))
        return true
      },
      handleKeyDown(_view, event) {
        if (event.key === 'Escape') setTrigger(undefined)
        return false
      },
    },
    onSelectionUpdate({ editor }) { refreshTrigger(editor) },
    onUpdate({ editor }) { callbacks.current.onChange(editor.getJSON()); refreshTrigger(editor) },
  })
  const inserted = useRef(false)
  useEffect(() => {
    if (!editor || !quote || inserted.current) return
    inserted.current = true
    editor.commands.insertContent({ type: 'capsuleRef', attrs: quote })
  }, [editor, quote])
  useEffect(() => () => { for (const controller of controllers.current) controller.abort() }, [])
  useEffect(() => { callbacks.current.onUploading(uploads.some((item) => !item.error)) }, [uploads])
  const activePicker = Boolean(picker || trigger)
  const query = picker ? search : trigger?.query === '#' ? '' : trigger?.query ?? ''
  const refs = useLoad((signal) => activePicker ? api<Item[]>('references', { q: query }, signal) : Promise.resolve([]), `${activePicker}:${query}`)
  const source = useLoad((signal) => quoteTarget ? api<Detail>('detail', { id: quoteTarget.id }, signal) : Promise.resolve(undefined), quoteTarget?.id ?? '')
  const sourceBody = quoteTarget?.reply
    ? source.data?.replies?.find((item) => item.id === quoteTarget.reply && item.publishedAt && !item.deletedAt)?.body
    : source.data?.state === 'opened' ? source.data.body : undefined
  function insertQuote() {
    const selection = window.getSelection()
    if (!quoteTarget || !selection?.toString().trim() || !selectableLetter.current?.contains(selection.anchorNode) ||
        !selectableLetter.current.contains(selection.focusNode)) {
      setQuoteError('Select a passage first.'); return
    }
    editor?.chain().focus().insertContent({ type: 'capsuleRef', attrs: {
      capsule: quoteTarget.id, reply: quoteTarget.reply, serial: quoteTarget.serial, kind: 'quote', quote: selection.toString().trim(),
    } }).run()
    setQuoteTarget(undefined); setPicker(undefined)
  }
  async function upload(file: File, inline: boolean, existing?: string) {
    const key = existing ?? crypto.randomUUID()
    const abort = new AbortController()
    controllers.current.add(abort)
    const row = { key, file, inline, progress: 0, abort }
    setUploads((previous) => [...previous.filter((item) => item.key !== key), row])
    try {
      const saved = await uploadFile(file, id, reply, abort.signal, (progress) => setUploads((previous) => previous.map((item) => item.key === key ? { ...item, progress } : item)))
      if (abort.signal.aborted) return
      setFiles((previous) => [...previous, saved])
      if (inline && editor && !editor.isDestroyed) editor.chain().focus().insertContent({ type: 'vaultImage', attrs: { id: saved.id } }).run()
      setUploads((previous) => previous.filter((item) => item.key !== key))
    } catch (reason) {
      setUploads((previous) => abort.signal.aborted ? previous.filter((item) => item.key !== key) :
        previous.map((item) => item.key === key ? { ...item, error: message(reason) } : item))
    } finally { controllers.current.delete(abort) }
  }
  receive.current = upload
  async function remove(id: string) {
    if (beforeRemove && !await beforeRemove()) throw new Error('Save the letter before removing this file.')
    await fileRequest('remove', { id })
    setFiles((previous) => previous.filter((file) => file.id !== id))
  }
  function choose(target: Item) {
    if (picker === 'quote') { setQuoteTarget(target); setQuoteError(''); return }
    if (!editor) return
    const chain = editor.chain().focus()
    if (trigger && !picker) chain.deleteRange(trigger)
    chain.insertContent({ type: 'capsuleRef', attrs: { capsule: target.id, reply: target.reply, serial: target.serial, kind: picker ?? 'reference' } }).run()
    setTrigger(undefined); setPicker(undefined)
  }
  const tools = editor ? [
    { name: 'Bold', Icon: Bold, active: editor.isActive('bold'), run: () => editor.chain().focus().toggleBold().run() },
    { name: 'Italic', Icon: Italic, active: editor.isActive('italic'), run: () => editor.chain().focus().toggleItalic().run() },
    { name: 'Underline', Icon: Underline, active: editor.isActive('underline'), run: () => editor.chain().focus().toggleUnderline().run() },
    { name: 'Strikethrough', Icon: Strikethrough, active: editor.isActive('strike'), run: () => editor.chain().focus().toggleStrike().run() },
    { name: 'Heading 1', Icon: Heading1, active: editor.isActive('heading', { level: 1 }), run: () => editor.chain().focus().toggleHeading({ level: 1 }).run() },
    { name: 'Heading 2', Icon: Heading2, active: editor.isActive('heading', { level: 2 }), run: () => editor.chain().focus().toggleHeading({ level: 2 }).run() },
    { name: 'Heading 3', Icon: Heading3, active: editor.isActive('heading', { level: 3 }), run: () => editor.chain().focus().toggleHeading({ level: 3 }).run() },
    { name: 'Bullet list', Icon: List, active: editor.isActive('bulletList'), run: () => editor.chain().focus().toggleBulletList().run() },
    { name: 'Numbered list', Icon: ListOrdered, active: editor.isActive('orderedList'), run: () => editor.chain().focus().toggleOrderedList().run() },
    { name: 'Block quote', Icon: Quote, active: editor.isActive('blockquote'), run: () => editor.chain().focus().toggleBlockquote().run() },
    { name: 'Link', Icon: Link2, active: editor.isActive('link'), run: () => { setLink(editor.getAttributes('link').href ?? ''); setLinkError('') } },
    { name: 'Undo', Icon: Undo2, run: () => editor.chain().focus().undo().run() },
    { name: 'Redo', Icon: Redo2, run: () => editor.chain().focus().redo().run() },
  ] : []
  const allowedRefs = refs.data?.filter((item) => picker !== 'quote' || item.state === 'opened')
  const choices = !allowedRefs ? <Pending error={refs.error} retry={refs.retry} /> : allowedRefs.length ? <div className="choices" aria-label="References">
    {allowedRefs.map((target) => <button type="button" key={target.reply ?? target.id} onMouseDown={(e) => e.preventDefault()} onClick={() => choose(target)}><strong>{target.serial}</strong> {titleOf(target)}</button>)}
  </div> : <Empty>No capsules found.</Empty>
  return <>
    <div className="format-bar" role="group" aria-label="Text formatting">
      {tools.map(({ name, Icon, run, active }) => <Button key={name} className="icon" aria-label={name} title={name} aria-pressed={active} onMouseDown={(e) => e.preventDefault()} onClick={run}><Icon size={16} /></Button>)}
      <Button className="icon" aria-label="Add image" title="Add image" onClick={() => imageInput.current?.click()}><ImagePlus size={17} /></Button>
      <Button className="icon" aria-label="Attach files" title="Attach files" onClick={() => fileInput.current?.click()}><Paperclip size={17} /></Button>
      <details className="ref-menu"><summary>Insert reference</summary><div>
        <Button onClick={() => { setSearch(''); setPicker('reference') }}>Reference</Button><Button onClick={() => { setSearch(''); setQuoteTarget(undefined); setPicker('quote') }}>Quote</Button><Button onClick={() => { setSearch(''); setPicker('embed') }}>Embed</Button>
      </div></details>
    </div>
    <input ref={fileInput} hidden type="file" multiple onChange={(e) => { Array.from(e.target.files ?? []).forEach((file) => upload(file, false)); e.target.value = '' }} />
    <input ref={imageInput} hidden type="file" multiple accept={raster.join(',')} onChange={(e) => {
      Array.from(e.target.files ?? []).forEach((file) => upload(file, true)); e.target.value = ''
    }} />
    <EditorContent editor={editor} />
    {trigger && !picker && <div className="trigger-picker" aria-label="Reference suggestions">{choices}</div>}
    <FileList files={files} remove={remove} />
    {uploads.length > 0 && <ul className="uploads">{uploads.map((item) => <li key={item.key}><span>{item.file.name}</span>
      {item.error ? <><ErrorNote error={item.error} /><Button onClick={() => upload(item.file, item.inline, item.key)}>Retry</Button>
        <Button onClick={() => setUploads((previous) => previous.filter((row) => row.key !== item.key))}>Dismiss</Button></>
        : <><progress max={1} value={item.progress} aria-label="Upload progress" /><Button onClick={() => item.abort.abort()}>Cancel upload</Button></>}
    </li>)}</ul>}
    {picker && <Modal title={picker === 'embed' ? 'Embed a capsule' : picker === 'quote' ? 'Quote a letter' : 'Insert reference'}
      close={() => { setPicker(undefined); setQuoteTarget(undefined) }}>
      {quoteTarget ? <>
        {sourceBody ? <div ref={selectableLetter} className="quote-selection"><Letter body={sourceBody} /></div> : <Pending error={source.error ?? (source.data ? 'This letter is unavailable.' : undefined)} retry={source.retry} />}
        <ErrorNote error={quoteError} /><div className="actions"><Button onClick={() => setQuoteTarget(undefined)}>Back</Button>
          <Button className="primary" disabled={!sourceBody} onMouseDown={(e) => e.preventDefault()} onClick={insertQuote}>Insert selected text</Button></div>
      </> : <>
        <input type="search" aria-label="Search capsules" placeholder="Search capsules" autoFocus value={search} onChange={(e) => setSearch(e.target.value)} />
        {choices}
        <div className="actions"><Button onClick={() => setPicker(undefined)}>Cancel</Button></div>
      </>}
    </Modal>}
    {link !== undefined && <Modal title="Insert link" close={() => setLink(undefined)}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); const url = safeLink(link); if (!url) { setLinkError('Enter an HTTPS, HTTP, or email link.'); return }
        if (editor?.state.selection.empty && !editor.isActive('link')) editor.chain().focus().insertContent({ type: 'text', text: url, marks: [{ type: 'link', attrs: { href: url } }] }).run()
        else editor?.chain().focus().extendMarkRange('link').setLink({ href: url }).run()
        setLink(undefined) }}>
        <label>Link<input value={link} onChange={(e) => setLink(e.target.value)} autoFocus /></label>
        <ErrorNote error={linkError} /><div className="actions"><Button onClick={() => { editor?.chain().focus().extendMarkRange('link').unsetLink().run(); setLink(undefined) }}>Remove link</Button>
          <Button className="primary" type="submit">Insert</Button></div>
      </form>
    </Modal>}
  </>
}
export type { RefAttrs }
