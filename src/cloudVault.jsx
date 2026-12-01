import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowDownToLine, Cloud, FileText, LoaderCircle, LockKeyhole, RefreshCw, UploadCloud } from 'lucide-react'
import { auth } from './firebase.js'

const GIB = 1024 ** 3
const DEFAULT_LIMIT = 10 * GIB
const CHUNK_BYTES = 64 * 1024 * 1024

function readableBytes(value) {
  const n = Number(value || 0)
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  if (n < GIB) return `${(n / (1024 * 1024)).toFixed(1)} MB`
  return `${(n / GIB).toFixed(2)} GB`
}

async function api(path, options = {}) {
  const user = auth.currentUser
  if (!user) throw new Error('Your session has expired. Please sign in again.')
  const token = await user.getIdToken()
  const response = await fetch(path, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...(options.headers || {}),
    },
  })
  const result = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(result.error || `Cloud request failed (${response.status}).`)
  return result
}

function visibleName(item) {
  return item.filename || item.name || 'Unnamed file'
}

export default function CloudVault({ session }) {
  const userId = session.user.uid
  const inputRef = useRef(null)
  const [objects, setObjects] = useState([])
  const [quota, setQuota] = useState({ usedBytes: 0, reservedBytes: 0, limitBytes: DEFAULT_LIMIT })
  const [loading, setLoading] = useState(true)
  const [uploading, setUploading] = useState(false)
  const [downloading, setDownloading] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [progress, setProgress] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const result = await api('/api/b2/list')
      setObjects(result.files || [])
      setQuota(result.quota || { usedBytes: 0, reservedBytes: 0, limitBytes: DEFAULT_LIMIT })
    } catch (e) {
      setError(`Private B2 vault unavailable: ${e.message}. Check the Vercel environment variables and Firestore setup.`)
    } finally {
      setLoading(false)
    }
  }, [userId])

  useEffect(() => { load() }, [load])

  async function upload(event) {
    const selected = Array.from(event.target.files || [])
    event.target.value = ''
    if (selected.length === 0) return

    setError('')
    setNotice('')
    setUploading(true)
    let uploaded = 0

    try {
      for (const file of selected) {
        if (!file.size) throw new Error(`${file.name}: empty files are not supported.`)
        setProgress(`Preparing ${file.name}…`)
        const start = await api('/api/b2/start', {
          method: 'POST',
          body: JSON.stringify({
            fileName: file.name,
            sizeBytes: file.size,
            contentType: file.type || 'application/octet-stream',
          }),
        })

        try {
          const completedParts = []
          for (const part of start.parts) {
            const begin = (part.partNumber - 1) * start.chunkBytes
            const end = Math.min(file.size, begin + start.chunkBytes)
            setProgress(`Uploading ${file.name} · part ${part.partNumber}/${start.parts.length}`)
            const response = await fetch(part.url, {
              method: 'PUT',
              body: file.slice(begin, end),
              headers: { 'Content-Type': 'application/octet-stream' },
            })
            if (!response.ok) throw new Error(`Backblaze upload part ${part.partNumber} failed (${response.status}).`)
            const etag = response.headers.get('ETag') || response.headers.get('etag')
            if (!etag) throw new Error('Backblaze did not expose the ETag header. Check the bucket CORS configuration.')
            completedParts.push({ partNumber: part.partNumber, etag })
          }

          setProgress(`Finalizing ${file.name}…`)
          await api('/api/b2/complete', {
            method: 'POST',
            body: JSON.stringify({ uploadId: start.uploadId, parts: completedParts }),
          })
          uploaded++
        } catch (uploadError) {
          try {
            await api('/api/b2/abort', { method: 'POST', body: JSON.stringify({ uploadId: start.uploadId }) })
          } catch { /* Preserve the original upload error; server cleanup can be retried separately. */ }
          throw uploadError
        }
      }

      setNotice(`${uploaded} file${uploaded === 1 ? '' : 's'} uploaded to your private Backblaze B2 vault. Mcqueen can be OFF and these copies remain available.`)
      await load()
    } catch (e) {
      setError(`Uploaded ${uploaded} of ${selected.length} files. ${e.message || 'Upload failed.'}`)
      await load()
    } finally {
      setUploading(false)
      setProgress('')
    }
  }

  async function download(item) {
    setError('')
    setNotice('')
    setDownloading(item.id)
    try {
      const result = await api(`/api/b2/download?id=${encodeURIComponent(item.id)}`)
      const anchor = document.createElement('a')
      anchor.href = result.url
      anchor.download = item.filename || 'download'
      anchor.rel = 'noopener'
      document.body.appendChild(anchor)
      anchor.click()
      anchor.remove()
    } catch (e) {
      setError(`Download failed: ${e.message || 'Please try again.'}`)
    } finally {
      setDownloading('')
    }
  }

  const used = Number(quota.usedBytes || 0)
  const reserved = Number(quota.reservedBytes || 0)
  const limit = Number(quota.limitBytes || DEFAULT_LIMIT)
  const percentage = limit > 0 ? Math.min(100, ((used + reserved) / limit) * 100) : 0

  return <section className="panel vault-panel" aria-label="Online Cloud Vault">
    <div className="vault-header">
      <div className="vault-title"><span className="vault-icon"><Cloud size={21} /></span><div>
        <span className="card-overline">PHASE 5 / LIVE ONLINE STORAGE</span>
        <h3>Private Cloud Vault</h3>
        <p>Your browser uploads are stored by Backblaze B2, not on the Mcqueen laptop.</p>
      </div></div>
      <div className="vault-actions">
        <button type="button" className="vault-refresh" onClick={load} disabled={loading || uploading} title="Refresh online files"><RefreshCw size={16} /> Refresh</button>
        <input ref={inputRef} type="file" multiple hidden onChange={upload} aria-label="Choose files to upload" />
        <button type="button" className="btn-primary vault-upload" onClick={() => inputRef.current?.click()} disabled={uploading}>
          {uploading ? <LoaderCircle size={16} className="vault-spin"/> : <UploadCloud size={16}/>} {uploading ? 'UPLOADING…' : 'UPLOAD FILES'}
        </button>
      </div>
    </div>
    <div className="vault-privacy"><LockKeyhole size={15}/> Private B2 bucket · Firebase-authenticated access · {readableBytes(used)} used of 10 GB</div>
    {error && <div role="alert" className="form-alert error vault-message">{error}</div>}
    {notice && <div role="status" className="form-alert success vault-message">{notice}</div>}
    {progress && <div className="vault-loading"><LoaderCircle size={18} className="vault-spin"/> {progress}</div>}
    {loading ? <div className="vault-loading"><LoaderCircle size={20} className="vault-spin"/> Checking online vault…</div> : objects.length === 0 ?
      <div className="vault-empty"><UploadCloud size={28}/><b>No online files yet</b><span>Upload a file. It remains accessible even when Mcqueen is powered off.</span></div> :
      <div className="vault-table">
        {objects.map(item => <div className="vault-file" key={item.id}>
          <span className="vault-filename"><FileText size={18}/><span><b title={visibleName(item)}>{visibleName(item)}</b><small>{readableBytes(item.size_bytes)} · Online copy</small></span></span>
          <button type="button" className="vault-download" disabled={Boolean(downloading)} onClick={() => download(item)}>
            {downloading === item.id ? <LoaderCircle size={15} className="vault-spin"/> : <ArrowDownToLine size={16}/>} Download
          </button>
        </div>)}
      </div>
    }
    <p className="vault-footnote">Showing up to 100 recent cloud objects. Uploads use direct multipart transfer from your browser to a private Backblaze B2 bucket. Firebase Storage is not used; the 10 GB quota is enforced by this application.</p>
  </section>
}
