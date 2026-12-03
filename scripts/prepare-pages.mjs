import { copyFile, mkdir } from 'node:fs/promises'

const index = new URL('../dist/index.html', import.meta.url)
const callback = new URL('auth/callback/', index)
await mkdir(callback, { recursive: true })
await Promise.all([
  copyFile(index, new URL('404.html', index)),
  copyFile(index, new URL('index.html', callback)),
])
