
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowDownToLine,
  ChevronRight,
  Cloud,
  FileText,
  Folder,
  Home,
  LoaderCircle,
  LockKeyhole,
  RefreshCw,
  Search,
  Trash2,
  UploadCloud,
} from 'lucide-react'
import { auth } from './firebase.js'

const DEFAULT_LIMIT = 10_000_000_000
const GIB = 1024 ** 3


function readableBytes(value) {
  const n = Number(value || 0)

  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  if (n < GIB) return `${(n / (1024 * 1024)).toFixed(1)} MB`

  return `${(n / GIB).toFixed(2)} GB`
}

async function api(path, options = {}) {
  const user = auth.currentUser

  if (!user) {
    throw new Error('Your session has expired. Please sign in again.')
  }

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

  if (!response.ok) {
    throw new Error(
      result.error || `Cloud request failed (${response.status}).`
    )
  }

  return result
}

function visibleName(item) {
  return item.filename || item.name || 'Unnamed file'
}

function pathOf(item) {
  return String(item.relative_path || item.filename || 'Unnamed file')
    .replace(/\\/g, '/')
    .split('/')
    .filter(part => part && part !== '.' && part !== '..')
    .join('/')
}

export default function CloudVault({ session }) {
  const userId = session.user.uid

  const inputRef = useRef(null)
  const folderInputRef = useRef(null)
  const [deleting, setDeleting] = useState('')
  const [objects, setObjects] = useState([])
  const [quota, setQuota] = useState({
    usedBytes: 0,
    reservedBytes: 0,
    limitBytes: DEFAULT_LIMIT,
  })

  const [loading, setLoading] = useState(true)
  const [uploading, setUploading] = useState(false)
  const [downloading, setDownloading] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [progress, setProgress] = useState('')

  const [search, setSearch] = useState('')
  const [sortBy, setSortBy] = useState('recent')
  const [currentFolder, setCurrentFolder] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    setError('')

    try {
      const result = await api('/api/b2/list')

      setObjects(result.files || [])

      setQuota(
        result.quota || {
          usedBytes: 0,
          reservedBytes: 0,
          limitBytes: DEFAULT_LIMIT,
        }
      )
    } catch (e) {
      setError(
        `Private B2 vault unavailable: ${e.message}. Check Vercel environment variables and Firestore setup.`
      )
    } finally {
      setLoading(false)
    }
  }, [userId])

  useEffect(() => {
    load()
  }, [load])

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
        if (!file.size) {
          throw new Error(`${file.name}: empty files are not supported.`)
        }

        const relativePath = file.webkitRelativePath || file.name

        setProgress(`Preparing ${relativePath}…`)

        const start = await api('/api/b2/start', {
          method: 'POST',
          body: JSON.stringify({
            fileName: file.name,
            relativePath,
            sizeBytes: file.size,
            contentType: file.type || 'application/octet-stream',
          }),
        })

        try {
          const completedParts = []

          for (const part of start.parts) {
            const begin = (part.partNumber - 1) * start.chunkBytes
            const end = Math.min(file.size, begin + start.chunkBytes)

            setProgress(
              `Uploading ${relativePath} · part ${part.partNumber}/${start.parts.length}`
            )

            const response = await fetch(part.url, {
              method: 'PUT',
              body: file.slice(begin, end),
              headers: {
                'Content-Type': 'application/octet-stream',
              },
            })

            if (!response.ok) {
              throw new Error(
                `Backblaze upload part ${part.partNumber} failed (${response.status}).`
              )
            }

            const etag =
              response.headers.get('ETag') ||
              response.headers.get('etag')

            if (!etag) {
              throw new Error(
                'Backblaze did not expose the ETag header. Check bucket CORS configuration.'
              )
            }

            completedParts.push({
              partNumber: part.partNumber,
              etag,
            })
          }

          setProgress(`Finalizing ${relativePath}…`)

          await api('/api/b2/complete', {
            method: 'POST',
            body: JSON.stringify({
              uploadId: start.uploadId,
              parts: completedParts,
            }),
          })

          uploaded++
        } catch (uploadError) {
          try {
            await api('/api/b2/abort', {
              method: 'POST',
              body: JSON.stringify({
                uploadId: start.uploadId,
              }),
            })
          } catch {
            // Preserve the original upload error.
          }

          throw uploadError
        }
      }

      setCurrentFolder('')
      setSearch('')

      setNotice(
        `${uploaded} file${uploaded === 1 ? '' : 's'} uploaded successfully to your private Backblaze B2 vault.`
      )

      await load()
    } catch (e) {
      setError(
        `Uploaded ${uploaded} of ${selected.length} files. ${e.message || 'Upload failed.'}`
      )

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
      const result = await api(
        `/api/b2/download?id=${encodeURIComponent(item.id)}`
      )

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

  
  async function deleteFile(item) {
    if (!window.confirm(
      `Permanently delete "${item.filename}" from your cloud vault? Your laptop and Mcqueen local files will NOT be deleted.`
    )) return
  
    setError('')
    setNotice('')
    setDeleting(`file:${item.id}`)
  
    try {
      await api('/api/b2/delete', {
        method: 'POST',
        body: JSON.stringify({
          fileId: item.id,
        }),
      })
  
      setNotice(`${item.filename} deleted from cloud successfully.`)
      await load()
    } catch (e) {
      setError(`File deletion failed: ${e.message}`)
      await load()
    } finally {
      setDeleting('')
    }
  }
  
  async function deleteFolder(folderName) {
    const folderPath = currentFolder
      ? `${currentFolder}/${folderName}`
      : folderName
  
    if (!window.confirm(
      `Permanently delete all cloud files inside "${folderPath}"? Your laptop and Mcqueen local files will NOT be deleted.`
    )) return
  
    setError('')
    setNotice('')
    setDeleting(`folder:${folderPath}`)
  
    let totalDeleted = 0
  
    try {
      let hasMore = true
  
      while (hasMore) {
        setProgress(
          `Deleting ${folderPath} · ${totalDeleted} files removed...`
        )
  
        const result = await api('/api/b2/delete-folder', {
          method: 'POST',
          body: JSON.stringify({
            relativePath: folderPath,
          }),
        })
  
        totalDeleted += Number(result.deletedCount || 0)
        hasMore = Boolean(result.hasMore)
  
        if (hasMore && result.deletedCount === 0) {
          throw new Error('Deletion made no progress. Refresh and retry.')
        }
      }
  
      setNotice(
        `${totalDeleted} cloud files deleted from ${folderPath}.`
      )
  
      await load()
    } catch (e) {
      setError(
        `Folder deletion stopped after ${totalDeleted} files: ${e.message}`
      )
  
      await load()
    } finally {
      setDeleting('')
      setProgress('')
    }
  }
  
  const folderView = useMemo(() => {
    const folders = new Set()
    const files = []

    const prefix = currentFolder
      ? `${currentFolder}/`
      : ''

    for (const item of objects) {
      const fullPath = pathOf(item)

      if (currentFolder && !fullPath.startsWith(prefix)) {
        continue
      }

      const remainingPath = currentFolder
        ? fullPath.slice(prefix.length)
        : fullPath

      if (!remainingPath) continue

      const parts = remainingPath.split('/')

      if (parts.length > 1) {
        folders.add(parts[0])
      } else {
        files.push(item)
      }
    }

    return {
      folders: Array.from(folders).sort((a, b) =>
        a.localeCompare(b)
      ),
      files,
    }
  }, [objects, currentFolder])

  const visibleFiles = useMemo(() => {
    const term = search.trim().toLowerCase()

    const matching = term
      ? objects.filter(item =>
          `${visibleName(item)} ${pathOf(item)}`
            .toLowerCase()
            .includes(term)
        )
      : folderView.files

    return [...matching].sort((a, b) => {
      if (sortBy === 'name') {
        return visibleName(a).localeCompare(visibleName(b))
      }

      if (sortBy === 'size') {
        return Number(b.size_bytes || 0) -
          Number(a.size_bytes || 0)
      }

      const dateA = new Date(
        a.updated_at || a.created_at || 0
      ).getTime()

      const dateB = new Date(
        b.updated_at || b.created_at || 0
      ).getTime()

      return dateB - dateA
    })
  }, [objects, folderView.files, search, sortBy])

  const used = Number(quota.usedBytes || 0)
  const reserved = Number(quota.reservedBytes || 0)
  const limit = Number(quota.limitBytes || DEFAULT_LIMIT)

  const percentage = limit > 0
    ? Math.min(100, Math.max(0, ((used + reserved) / limit) * 100))
    : 0

  const breadcrumbs = currentFolder
    .split('/')
    .filter(Boolean)

  const searching = Boolean(search.trim())

  function openFolder(folder) {
    setCurrentFolder(
      currentFolder
        ? `${currentFolder}/${folder}`
        : folder
    )
  }

  return (
    <section
      className="panel vault-panel"
      aria-label="Online Cloud Vault"
    >
      <div className="vault-header">
        <div className="vault-title">
          <span className="vault-icon">
            <Cloud size={21} />
          </span>

          <div>
            <span className="card-overline">
              PHASE 5 / LIVE ONLINE STORAGE
            </span>

            <h3>Private Cloud Vault</h3>

            <p>
              Your files are stored privately in Backblaze B2,
              independently of Mcqueen.
            </p>
          </div>
        </div>

        <div className="vault-actions">
          <button
            type="button"
            className="vault-refresh"
            onClick={load}
            disabled={loading || uploading}
            title="Refresh online files"
          >
            <RefreshCw size={16} />
            Refresh
          </button>

          <input
            ref={inputRef}
            type="file"
            multiple
            hidden
            onChange={upload}
            aria-label="Choose files to upload"
          />

          <input
            ref={folderInputRef}
            type="file"
            multiple
            hidden
            webkitdirectory=""
            onChange={upload}
            aria-label="Choose a folder to upload"
          />

          <button
            type="button"
            className="vault-folder-upload"
            onClick={() => folderInputRef.current?.click()}
            disabled={uploading}
          >
            <Folder size={16} />
            UPLOAD FOLDER
          </button>

          <button
            type="button"
            className="btn-primary vault-upload"
            onClick={() => inputRef.current?.click()}
            disabled={uploading}
          >
            {uploading
              ? <LoaderCircle size={16} className="vault-spin" />
              : <UploadCloud size={16} />
            }

            {uploading ? 'UPLOADING…' : 'UPLOAD FILES'}
          </button>
        </div>
      </div>

      <div className="vault-privacy">
        <LockKeyhole size={15} />
        Private B2 bucket · Firebase-authenticated access
      </div>

      <div className="vault-storage">
        <div className="vault-storage-top">
          <span>ONLINE STORAGE USAGE</span>
          <b>
            {readableBytes(used + reserved)} / {readableBytes(limit)}
          </b>
        </div>

        <div
          className="vault-storage-track"
          role="progressbar"
          aria-valuenow={Math.round(percentage)}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label="Cloud storage usage"
        >
          <div
            className="vault-storage-fill"
            style={{ width: `${percentage}%` }}
          />
        </div>

        <small>
          {readableBytes(used)} stored · {readableBytes(reserved)} reserved ·
          {' '}{percentage.toFixed(1)}% of application quota
        </small>
      </div>

      {error && (
        <div role="alert" className="form-alert error vault-message">
          {error}
        </div>
      )}

      {notice && (
        <div role="status" className="form-alert success vault-message">
          {notice}
        </div>
      )}

      {progress && (
        <div className="vault-loading">
          <LoaderCircle size={18} className="vault-spin" />
          {progress}
        </div>
      )}

      <div className="vault-toolbar">
        <div className="vault-search">
          <Search size={16} />

          <input
            type="search"
            value={search}
            onChange={event => setSearch(event.target.value)}
            placeholder="Search files and folders..."
            aria-label="Search cloud files"
          />
        </div>

        <select
          className="vault-sort"
          value={sortBy}
          onChange={event => setSortBy(event.target.value)}
          aria-label="Sort cloud files"
        >
          <option value="recent">Recently updated</option>
          <option value="name">Name A–Z</option>
          <option value="size">Largest first</option>
        </select>
      </div>

      <div className="vault-breadcrumbs">
        <button
          type="button"
          onClick={() => setCurrentFolder('')}
          className={!currentFolder ? 'current' : ''}
        >
          <Home size={14} />
          Cloud Root
        </button>

        {!searching && breadcrumbs.map((crumb, index) => (
          <span className="vault-crumb-part" key={`${crumb}-${index}`}>
            <ChevronRight size={14} />

            <button
              type="button"
              className={
                index === breadcrumbs.length - 1 ? 'current' : ''
              }
              onClick={() =>
                setCurrentFolder(
                  breadcrumbs.slice(0, index + 1).join('/')
                )
              }
            >
              {crumb}
            </button>
          </span>
        ))}

        {searching && (
          <span className="vault-search-label">
            Search results across loaded files
          </span>
        )}
      </div>

      {loading ? (
        <div className="vault-loading">
          <LoaderCircle size={20} className="vault-spin" />
          Checking online vault…
        </div>
      ) : (
        <>
          {visibleFiles.length === 0 &&
          (searching || folderView.folders.length === 0) ? (
            <div className="vault-empty">
              <UploadCloud size={28} />

              <b>
                {searching
                  ? 'No matching files'
                  : currentFolder
                    ? 'This folder is empty'
                    : 'No online files yet'
                }
              </b>

              <span>
                {searching
                  ? 'Try another search term.'
                  : 'Upload files or a folder to your private online vault.'
                }
              </span>
            </div>
          ) : (
            <div className="vault-table">
            
{!searching && folderView.folders.map(folder => {
  const folderPath = currentFolder
    ? `${currentFolder}/${folder}`
    : folder

  return (
    <div className="vault-folder-entry" key={folder}>
      <button
        type="button"
        className="vault-folder-row"
        onClick={() => openFolder(folder)}
        disabled={Boolean(deleting) || uploading}
      >
        <span>
          <Folder size={19} />
          <b>{folder}</b>
        </span>

        <ChevronRight size={17} />
      </button>

      <button
        type="button"
        className="vault-delete"
        title={`Delete folder ${folder}`}
        aria-label={`Delete folder ${folder}`}
        disabled={Boolean(deleting) || uploading}
        onClick={() => deleteFolder(folder)}
      >
        {deleting === `folder:${folderPath}`
          ? <LoaderCircle size={16} className="vault-spin" />
          : <Trash2 size={16} />
        }
      </button>
    </div>
  )
})}


              {visibleFiles.map(item => (
                <div className="vault-file" key={item.id}>
                  <span className="vault-filename">
                    <FileText size={18} />

                    <span>
                      <b title={visibleName(item)}>
                        {visibleName(item)}
                      </b>

                      <small>
                        {readableBytes(item.size_bytes)} · {pathOf(item)}
                      </small>
                    </span>
                  </span>

                  <button
                    type="button"
                    className="vault-download"
                    disabled={Boolean(downloading) || Boolean(deleting)}
                    onClick={() => download(item)}
                  >
                    {downloading === item.id
                      ? <LoaderCircle size={15} className="vault-spin" />
                      : <ArrowDownToLine size={16} />
                    }

                    Download
                  </button>
                  <button
  type="button"
  className="vault-delete"
  title={`Delete ${visibleName(item)}`}
  aria-label={`Delete ${visibleName(item)}`}
  disabled={Boolean(downloading) || Boolean(deleting)}
  onClick={() => deleteFile(item)}
>
  {deleting === `file:${item.id}`
    ? <LoaderCircle size={16} className="vault-spin" />
    : <Trash2 size={16} />
  }
</button>

                </div>
              ))}
            </div>
          )}
        </>
      )}

      <p className="vault-footnote">
        Showing up to 100 recent cloud objects. Search and folder navigation
        work across the files currently loaded from the vault. Uploads use
        direct multipart transfer from your browser to a private Backblaze B2
        bucket. Firebase Storage is not used.
      </p>
    </section>
  )
}
