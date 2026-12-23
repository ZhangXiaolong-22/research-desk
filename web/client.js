let worker,
  serial = 0
const pending = new Map()
function start() {
  worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' })
  worker.onmessage = ({ data: { id, value, error, status } }) => {
    const waiter = pending.get(id)
    if (!waiter) return
    pending.delete(id)
    if (error) waiter.reject(Object.assign(new Error(error), { status }))
    else waiter.resolve(value)
  }
  worker.onerror = () => {
    for (const waiter of pending.values()) waiter.reject(Error('浏览器无法加载资料库，请刷新页面后重试'))
    pending.clear()
    worker.terminate()
    worker = null
  }
}
export async function request(url, data, files, signal, urls) {
  signal?.throwIfAborted()
  if (!worker) start()
  const id = ++serial
  let cancel
  try {
    const result = await new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject })
      cancel = () => reject(signal.reason)
      signal?.addEventListener('abort', cancel, { once: true })
      worker.postMessage({
        id,
        url,
        data,
        files,
        library: window.deskId,
        known: url === 'state' ? [...urls.keys()] : [],
      })
    })
    if (url === 'state') {
      const current = new Set(result.files.map((f) => f.id))
      for (const [key, link] of urls)
        if (!current.has(key)) {
          URL.revokeObjectURL(link)
          urls.delete(key)
        }
      for (const [key, blob] of result.blobs) if (!urls.has(key)) urls.set(key, URL.createObjectURL(blob))
      delete result.blobs
    }
    return result
  } finally {
    signal?.removeEventListener('abort', cancel)
    pending.delete(id)
  }
}
