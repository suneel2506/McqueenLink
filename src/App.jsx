import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Activity, ArrowDownToLine, ArrowRight, Bell, CheckCircle2, ChevronRight,
  CircleHelp, Cloud, CloudOff, Database, ExternalLink, File, FileText,
  FolderClosed, Gauge, HardDrive, KeyRound, LayoutDashboard, LockKeyhole,
  LogOut, Menu, RefreshCw, Search, Server, Settings2, ShieldCheck,
  Sparkles, TerminalSquare, UploadCloud, WifiOff, X,
} from 'lucide-react'
import { configured, auth, db } from './firebase.js'
import {
  createUserWithEmailAndPassword, signInWithEmailAndPassword,
  sendEmailVerification, sendPasswordResetEmail, confirmPasswordReset,
  updatePassword, signOut, onAuthStateChanged,
} from 'firebase/auth'
import { collection, doc, getDoc, getDocs, limit, orderBy, query } from 'firebase/firestore'
import CloudVault from './cloudVault.jsx'

const TABS = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'files', label: 'Cloud Library', icon: FolderClosed },
  { id: 'activity', label: 'Sync Activity', icon: Activity },
  { id: 'settings', label: 'Settings', icon: Settings2 },
]

function bytes(n) {
  if (n == null || !Number.isFinite(Number(n))) return '—'
  let value = Number(n)
  if (value < 1024) return `${value} B`
  const units = ['KB', 'MB', 'GB', 'TB']
  for (const unit of units) {
    value /= 1024
    if (value < 1024) return `${value < 10 ? value.toFixed(1) : Math.round(value)} ${unit}`
  }
  return `${value.toFixed(1)} PB`
}

function relativeTime(iso) {
  if (!iso) return 'Never synced'
  const timestamp = typeof iso?.toDate === 'function'
    ? iso.toDate().getTime()
    : new Date(iso).getTime()
  if (!Number.isFinite(timestamp)) return 'Unknown'
  const diff = Math.max(0, Math.floor((Date.now() - timestamp) / 1000))
  if (diff < 60) return 'Just now'
  if (diff < 3600) return `${Math.floor(diff / 60)} min ago`
  if (diff < 86400) return `${Math.floor(diff / 3600)} hr ago`
  return `${Math.floor(diff / 86400)} days ago`
}

function isOnline(lastSeenAt, deviceStatus) {
  if (deviceStatus === 'offline') return false

  const timestamp = typeof lastSeenAt?.toDate === 'function'
    ? lastSeenAt.toDate().getTime()
    : new Date(lastSeenAt).getTime()

  return Boolean(
    lastSeenAt &&
    Number.isFinite(timestamp) &&
    Date.now() - timestamp < 120000
  )
}

function Brand({ compact = false }) {
  return (
    <div className="brand">
      <div className="brand-icon">
        <div className="brand-glyph">M</div>
      </div>

      {!compact && (
        <div className="brand-copy">
          <b>MCQUEEN<span>LINK</span></b>
          <small>HYBRID CLOUD / V8.0</small>
        </div>
      )}
    </div>
  )
}

function StatusBadge({ online, hasDevice }) {
  const label = !hasDevice ? 'NOT CONNECTED' : online ? 'SERVER ONLINE' : 'SERVER OFFLINE'
  return <span className={`status-badge ${online ? 'online' : 'offline'}`}>
    <i className={online ? 'status-dot pulse' : 'status-dot'} /> {label}
  </span>
}

function PlaceholderIcon({ icon: Icon = CloudOff }) {
  return <div className="empty-icon"><Icon size={26} strokeWidth={1.5} /></div>
}

function SetupScreen() {
  return <div className="public-shell">
    <header className="public-header"><Brand /><span className="small-chip">PHASE 01 / INITIAL SETUP</span></header>
    <div className="auth-layout">
      <div className="auth-intro">
        <div className="eyebrow"><span className="mini-line"/> THE NEXT CHAPTER OF YOUR CLOUD</div>
        <h1>YOUR CLOUD.<br/><span>ALWAYS THERE.</span></h1>
        <p>McqueenLink V8 is ready to be deployed independently of your home server. Configure Firebase Authentication and Firestore to activate secure login and private metadata.</p>
        <div className="intro-points"><div><CheckCircle2 size={17}/> Website works when Mcqueen is off</div><div><ShieldCheck size={17}/> Private, account-scoped metadata</div><div><Cloud size={17}/> Offline-available files in a future sync phase</div></div>
      </div>
      <div className="auth-card setup-card">
        <span className="card-overline">ACTIVATION REQUIRED</span>
        <div className="setup-lock"><TerminalSquare size={29}/></div>
        <h2>Connect your cloud identity</h2>
        <p>Your Firebase web app configuration is included in <code>src/firebase.js</code>. Enable Email/Password Authentication and create a Firestore database in the Firebase Console.</p>
        <div className="code-preview">Firebase Auth: Email/Password<br/>Firestore: Create database</div>
        <span className="fine-print">Never place a Firebase Admin service-account private key in frontend code.</span>
      </div>
    </div>
    <footer className="public-footer">MCQUEENLINK V8 · SAFE INITIALIZATION · NO SERVER CONNECTION REQUIRED</footer>
  </div>
}

function AuthScreen({ initialMode = 'signin' }) {
  const [mode, setMode] = useState(initialMode)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')

  const [actionCode, setActionCode] = useState('')

  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const code = params.get('oobCode')
    if (params.get('mode') === 'resetPassword' && code) {
      setActionCode(code)
      setMode('updatepassword')
      setNotice('Choose a new account password.')
    }
  }, [])

  async function submit(e) {
    e.preventDefault()
    setBusy(true)
    setNotice('')
    setError('')
    try {
      if (mode === 'signin') {
        await signInWithEmailAndPassword(auth, email.trim(), password)
      } else if (mode === 'signup') {
        const credential = await createUserWithEmailAndPassword(auth, email.trim(), password)
        await sendEmailVerification(credential.user)
        await signOut(auth)
        setNotice('Account created. Check your email for the verification link, then sign in.')
      } else if (mode === 'reset') {
        await sendPasswordResetEmail(auth, email.trim())
        setNotice('If an account exists for this address, a password-reset email will arrive shortly.')
      } else if (mode === 'updatepassword') {
        if (actionCode) await confirmPasswordReset(auth, actionCode, newPassword)
        else if (auth.currentUser) await updatePassword(auth.currentUser, newPassword)
        else throw new Error('Open the password-reset link from your email to continue.')
        await signOut(auth)
        setMode('signin')
        setActionCode('')
        window.history.replaceState({}, document.title, window.location.pathname)
        setNotice('Password updated. Please sign in again.')
      }
    } catch (e2) { setError(e2.message || 'Authentication failed') }
    finally { setBusy(false) }
  }

  return <div className="public-shell">
    <header className="public-header"><Brand/><span className="small-chip"><LockKeyhole size={13}/> PRIVATE ACCESS</span></header>
    <div className="auth-layout">
      <div className="auth-intro">
        <div className="eyebrow"><span className="mini-line"/> YOUR PRIVATE HYBRID CLOUD</div>
        <h1>CONTROL<br/>YOUR <span>UNIVERSE.</span></h1>
        <p>One secure command center for Mcqueen, Spidey and your future online file vault. Your website stays reachable even when the home server is powered off.</p>
        <div className="intro-points"><div><Cloud size={17}/> Always-hosted web portal</div><div><HardDrive size={17}/> 500 GB local storage stays at home</div><div><ShieldCheck size={17}/> Private authentication, built for syncing</div></div>
      </div>
      <form className="auth-card" onSubmit={submit}>
        <div className="auth-top"><div className="auth-top-icon"><KeyRound size={24}/></div><span className="small-chip">AUTHORIZED USERS ONLY</span></div>
        <span className="card-overline">WELCOME TO MCQUEENLINK</span>
        <h2>{mode === 'signin' ? 'Sign in to continue' : mode === 'signup' ? 'Create an account' : mode === 'reset' ? 'Recover access' : 'Set a new password'}</h2>
        <p>{mode === 'reset' ? 'Enter the email registered with your cloud.' : mode === 'updatepassword' ? 'Use a strong, unique password.' : 'Access your hybrid cloud command center.'}</p>
        {mode !== 'updatepassword' && <label className="input-label">Email address<input type="email" autoComplete="email" required value={email} onChange={e => setEmail(e.target.value)} placeholder="you@example.com" /></label>}
        {(mode === 'signin' || mode === 'signup') && <label className="input-label">Password<input type="password" autoComplete={mode === 'signup' ? 'new-password' : 'current-password'} required minLength={6} value={password} onChange={e => setPassword(e.target.value)} placeholder="••••••••••" /></label>}
        {mode === 'updatepassword' && <label className="input-label">New password<input type="password" required minLength={8} autoComplete="new-password" value={newPassword} onChange={e => setNewPassword(e.target.value)} placeholder="At least 8 characters" /></label>}
        {error && <div className="form-alert error" role="alert">{error}</div>}
        {notice && <div className="form-alert success" role="status">{notice}</div>}
        <button className="btn-primary auth-submit" type="submit" disabled={busy}>{busy ? 'Please wait…' : mode === 'signin' ? 'ACCESS DASHBOARD' : mode === 'signup' ? 'CREATE ACCOUNT' : mode === 'reset' ? 'SEND RECOVERY LINK' : 'UPDATE PASSWORD'}<ArrowRight size={17}/></button>
        <div className="auth-links">
          {mode === 'signin' && <><button type="button" onClick={() => { setMode('reset'); setError(''); setNotice('') }}>Forgot password?</button><button type="button" onClick={() => { setMode('signup'); setError(''); setNotice('') }}>Create account</button></>}
          {mode !== 'signin' && <button type="button" onClick={() => { setMode('signin'); setError(''); setNotice('') }}>Back to sign in</button>}
        </div>
        <div className="auth-secure"><ShieldCheck size={15}/> Account login protected by Firebase Authentication</div>
      </form>
    </div>
    <footer className="public-footer">MCQUEENLINK V8 · ALWAYS-ONLINE PORTAL · FILE SYNCHRONIZATION COMING NEXT</footer>
  </div>
}

function StatCard({ icon: Icon, eyebrow, value, foot, accent = false }) {
  return <section className={`stat-card panel ${accent ? 'accent' : ''}`}>
    <div className="stat-card-top"><span>{eyebrow}</span><div className="stat-icon"><Icon size={18}/></div></div>
    <strong>{value}</strong><small>{foot}</small>
  </section>
}

function EmptyFiles({ onSelect }) {
  return <div className="empty-state">
    <PlaceholderIcon icon={CloudOff}/>
    <h3>No synced files yet</h3>
    <p>Your Spidey HDD files are still on Mcqueen. We will connect the private cloud bucket and sync agent in the next phase.</p>
    {onSelect && <button type="button" className="quiet-link" onClick={onSelect}>View sync plan <ArrowRight size={15}/></button>}
  </div>
}

function FilesView({ files, session }) {
  const [query, setQuery] = useState('')
  const result = useMemo(() => files.filter(f => (`${f.filename} ${f.relative_path}`).toLowerCase().includes(query.toLowerCase())), [files, query])
  return <div className="view-content">
    <div className="view-header"><div><span className="card-overline">SPIDEY / PRIVATE CLOUD</span><h2>File Library</h2><p>Upload files to your private online vault; access them even when Mcqueen is powered off.</p></div><span className="outlined-tag"><LockKeyhole size={14}/> ACCOUNT PRIVATE</span></div>
    <CloudVault session={session} />
    <section className="panel library-panel"><div className="panel-heading"><div><h3>Indexed files <span className="small-number">{files.length}</span></h3><span className="subtle">Metadata scoped to your account</span></div><div className="search-wrap"><Search size={16}/><input aria-label="Search files" placeholder="Search your files" value={query} onChange={e=>setQuery(e.target.value)}/></div></div>
      {result.length === 0 ? files.length === 0 ? <EmptyFiles/> : <div className="no-match">No files match your search.</div> :
        <div className="file-table">
          <div className="file-row file-head"><span>NAME</span><span>SIZE</span><span>AVAILABILITY</span><span>UPDATED</span></div>
          {result.map(f => <div className="file-row" key={f.id}><span className="file-name"><FileText size={19}/><span><b>{f.filename}</b><small>{f.relative_path}</small></span></span><span>{bytes(f.size_bytes)}</span><span className="file-availability">{f.cloud_object_key ? <><Cloud size={15}/> Copy indexed *</> : <><HardDrive size={15}/> Local only</>}</span><span>{relativeTime(f.updated_at)}</span></div>)}
          <p className="table-note">* Cloud copies are stored in your private Backblaze B2 bucket. Spidey HDD synchronization will be added in a later phase.</p>
        </div>}
    </section>
  </div>
}


function ActivityView({ device }) {
  const paired = Boolean(
    device?.agent_token_hash &&
    device?.agent_token_revoked === false
  )

  const online = isOnline(
    device?.last_seen_at,
    device?.status
  )

  const hasHeartbeat = Boolean(device?.last_seen_at)
  const hasSynced = Boolean(device?.last_sync_at)

  const pendingCount = Number.isFinite(device?.pending_count)
    ? Math.max(0, Math.floor(device.pending_count))
    : null

  const memoryPercent =
    device?.memory_total_bytes > 0
      ? Math.round(
          (device.memory_used_bytes / device.memory_total_bytes) * 100
        )
      : null

  const diskPercent =
    device?.total_bytes > 0
      ? Math.round((device.used_bytes / device.total_bytes) * 100)
      : null

  function formatBytes(value) {
    if (!Number.isFinite(value) || value < 0) return '—'
    if (value === 0) return '0 B'

    const units = ['B', 'KB', 'MB', 'GB', 'TB']
    const index = Math.min(
      Math.floor(Math.log(value) / Math.log(1024)),
      units.length - 1
    )

    return `${(value / Math.pow(1024, index)).toFixed(
      index === 0 ? 0 : 1
    )} ${units[index]}`
  }

  const connectionLabel = online
    ? 'ONLINE'
    : paired
      ? 'PAIRED · WAITING'
      : 'NOT PAIRED'

  return (
    <div className="view-content">
      <div className="view-header">
        <div>
          <span className="card-overline">SYNC ENGINE / STATUS</span>
          <h2>Sync Activity</h2>
          <p>Monitor Mcqueen connectivity, device health and synchronization.</p>
        </div>
      </div>

      {/* Device connection */}
      <section className="panel activity-live">
        <div className="activity-live-heading">
          <div>
            <span className="card-overline">DEVICE MONITOR</span>
            <h3>{device?.hostname || device?.device_name || 'Mcqueen'}</h3>
            <p>
              {device?.operating_system || 'Debian / Linux'}
              {device?.agent_version
                ? ` · Agent ${device.agent_version}`
                : ''}
            </p>
          </div>

          <span className={`pair-state ${online ? 'active' : ''}`}>
            {connectionLabel}
          </span>
        </div>

        <div className="activity-live-grid">
          <div>
            <span>Last heartbeat</span>
            <b>
              {hasHeartbeat
                ? relativeTime(device.last_seen_at)
                : 'Not received'}
            </b>
          </div>

          <div>
            <span>Last successful sync</span>
            <b>
              {hasSynced
                ? relativeTime(device.last_sync_at)
                : 'Not synced yet'}
            </b>
          </div>

          <div>
            <span>Pending queue</span>
            <b>
              {pendingCount === null ? '—' : pendingCount}
            </b>
          </div>

          <div>
            <span>Agent pairing</span>
            <b>{paired ? 'Configured' : 'Not configured'}</b>
          </div>
        </div>
      </section>

      {/* Device metrics */}
      <section className="panel activity-metrics">
        <div className="activity-section-heading">
          <div>
            <span className="card-overline">SYSTEM TELEMETRY</span>
            <h3>Mcqueen Health</h3>
          </div>
          <span className="step-tag">
            {hasHeartbeat ? 'DEVICE DATA' : 'AWAITING AGENT'}
          </span>
        </div>

        <div className="activity-metric-grid">
          <div className="activity-metric">
            <span>CPU Usage</span>
            <strong>
              {Number.isFinite(device?.cpu_percent)
                ? `${device.cpu_percent.toFixed(1)}%`
                : '—'}
            </strong>
          </div>

          <div className="activity-metric">
            <span>Memory Usage</span>
            <strong>
              {memoryPercent === null ? '—' : `${memoryPercent}%`}
            </strong>
            <small>
              {formatBytes(device?.memory_used_bytes)} / {formatBytes(device?.memory_total_bytes)}
            </small>
          </div>

          <div className="activity-metric">
            <span>Sync Disk Usage</span>
            <strong>
              {diskPercent === null ? '—' : `${diskPercent}%`}
            </strong>
            <small>
              {formatBytes(device?.used_bytes)} / {formatBytes(device?.total_bytes)}
            </small>
          </div>

          <div className="activity-metric">
            <span>Temperature</span>
            <strong>
              {Number.isFinite(device?.temperature_celsius)
                ? `${device.temperature_celsius.toFixed(1)}°C`
                : '—'}
            </strong>
          </div>
        </div>

        {!hasHeartbeat && (
          <p className="activity-empty">
            System telemetry will appear here after the Mcqueen
            sync agent is installed and sends its first heartbeat.
          </p>
        )}
      </section>

      {/* Setup progress */}
      <section className="panel activity-card">
        <div className="activity-section-heading">
          <div>
            <span className="card-overline">PLATFORM READINESS</span>
            <h3>Integration Progress</h3>
          </div>
        </div>

        <div className="activity-step done">
          <span className="step-dot" />
          <div>
            <b>Always-online website</b>
            <p>Frontend hosted independently on Vercel.</p>
          </div>
          <CheckCircle2 size={18} />
        </div>

        <div className="activity-step done">
          <span className="step-dot" />
          <div>
            <b>Secure private metadata</b>
            <p>Firebase Authentication and owner-scoped Firestore rules.</p>
          </div>
          <CheckCircle2 size={18} />
        </div>

        <div className="activity-step done">
          <span className="step-dot" />
          <div>
            <b>Private Backblaze B2 cloud vault</b>
            <p>Authenticated multipart uploads and temporary signed downloads.</p>
          </div>
          <CheckCircle2 size={18} />
        </div>

        <div className={`activity-step ${paired ? 'done' : ''}`}>
          <span className="step-dot" />
          <div>
            <b>Mcqueen device pairing</b>
            <p>
              {paired
                ? 'Device authentication credentials configured.'
                : 'Generate a device token from Settings.'}
            </p>
          </div>
          {paired
            ? <CheckCircle2 size={18} />
            : <span className="step-tag">PENDING</span>}
        </div>

        <div className={`activity-step ${online ? 'done' : ''}`}>
          <span className="step-dot" />
          <div>
            <b>Device heartbeat</b>
            <p>
              {online
                ? 'Mcqueen is reporting its device status.'
                : 'Waiting for the first successful agent heartbeat.'}
            </p>
          </div>
          {online
            ? <CheckCircle2 size={18} />
            : <span className="step-tag">PENDING</span>}
        </div>

        <div className={`activity-step ${hasSynced ? 'done' : ''}`}>
          <span className="step-dot" />
          <div>
            <b>Selected folder synchronization</b>
            <p>
              {hasSynced
                ? 'A sync timestamp has been reported by the device.'
                : 'Waiting for the first folder synchronization.'}
            </p>
          </div>
          {hasSynced
            ? <CheckCircle2 size={18} />
            : <span className="step-tag">PENDING</span>}
        </div>
      </section>

      {/* Activity history */}
      <section className="panel last-sync">
        <span>LAST SERVER SYNC</span>
        <strong>
          {hasSynced
            ? relativeTime(device.last_sync_at)
            : 'No sync recorded'}
        </strong>
        <small>
          File-level upload and download history will appear here
          after activity logging is implemented.
        </small>
      </section>
    </div>
  )
}

function SettingsView({ session, device, onRefresh }) {
  const [pairingBusy, setPairingBusy] = useState(false)
  const [revoking, setRevoking] = useState(false)
  const [deviceToken, setDeviceToken] = useState('')
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')

  const hasCredential = Boolean(device?.agent_token_hash)
  const tokenActive = hasCredential && device?.agent_token_revoked === false
  const canRevoke = tokenActive

  const credentialState = !hasCredential
    ? 'NOT PAIRED'
    : device.agent_token_revoked
      ? 'TOKEN REVOKED'
      : 'TOKEN ACTIVE'

  const connectionState = isOnline(
    device?.last_seen_at,
    device?.status
  )
    ? 'Online'
    : tokenActive
      ? 'Paired · waiting for heartbeat'
      : 'Offline'

  async function postApi(path) {
    const idToken = await session.user.getIdToken()

    const response = await fetch(path, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${idToken}`,
      },
    })

    const result = await response.json().catch(() => ({}))

    if (!response.ok) {
      throw new Error(
        result.error || `Request failed (${response.status})`
      )
    }

    return result
  }

  async function generateToken() {
    if (
      tokenActive &&
      !window.confirm(
        'Generate a new token? The currently installed device token will immediately stop working.'
      )
    ) {
      return
    }

    setPairingBusy(true)
    setError('')
    setNotice('')
    setDeviceToken('')

    try {
      const result = await postApi('/api/agent/pair')

      if (!result.token) {
        throw new Error('The pairing API did not return a device token.')
      }

      setDeviceToken(result.token)

      setNotice(
        'Device token generated. Copy and securely save it now. It will not be shown again after leaving this page.'
      )

      await onRefresh()
    } catch (err) {
      setError(err.message || 'Could not generate device token.')
    } finally {
      setPairingBusy(false)
    }
  }

  async function copyToken() {
    try {
      await navigator.clipboard.writeText(deviceToken)
      setNotice('Device token copied successfully.')
      setError('')
    } catch {
      setError(
        'Clipboard access failed. Select and copy the token manually.'
      )
    }
  }

  async function revokeToken() {
    if (
      !window.confirm(
        'Revoke the Mcqueen device token? The installed agent will no longer authenticate.'
      )
    ) {
      return
    }

    setRevoking(true)
    setError('')
    setNotice('')

    try {
      await postApi('/api/agent/revoke')

      setDeviceToken('')
      setNotice('Device token revoked successfully.')

      await onRefresh()
    } catch (err) {
      setError(err.message || 'Could not revoke device token.')
    } finally {
      setRevoking(false)
    }
  }

  return (
    <div className="view-content">
      <div className="view-header">
        <div>
          <span className="card-overline">ACCOUNT / ENVIRONMENT</span>
          <h2>Settings</h2>
          <p>Your connected identity and deployment notes.</p>
        </div>
      </div>

      <section className="panel settings-panel">
        <div className="setting-line">
          <span>Signed-in email</span>
          <b>{session.user.email}</b>
        </div>

        <div className="setting-line">
          <span>Website hosting</span>
          <b>Independent of Mcqueen server</b>
        </div>

        <div className="setting-line">
          <span>File storage provider</span>
          <b>Private Backblaze B2 bucket (10 GB app quota)</b>
        </div>

        <div className="setting-line">
          <span>Device sync agent</span>
          <b className="warm">Pairing setup in progress</b>
        </div>

        <div className="setting-line">
          <span>Custom domain</span>
          <b>mcqueenlink.duckdns.org (DNS currently separate)</b>
        </div>
      </section>

      <section className="panel device-pair-panel">
        <div className="pair-header">
          <div>
            <span className="card-overline">DEVICE AUTHENTICATION</span>
            <h3>Mcqueen Device Pairing</h3>
            <p>
              Securely connect your Debian home server to your
              McqueenLink account.
            </p>
          </div>

          <span className={`pair-state ${tokenActive ? 'active' : ''}`}>
            {credentialState}
          </span>
        </div>

        <div className="setting-line pair-connection">
          <span>Server connection</span>
          <b>{connectionState}</b>
        </div>

        <div className="pair-actions">
          <button
            type="button"
            className="btn-primary pair-btn"
            onClick={generateToken}
            disabled={pairingBusy || revoking}
          >
            {pairingBusy
              ? 'GENERATING TOKEN...'
              : tokenActive
                ? 'ROTATE DEVICE TOKEN'
                : 'GENERATE DEVICE TOKEN'}
            <KeyRound size={16} />
          </button>

          {canRevoke && (
            <button
              type="button"
              className="pair-secondary danger"
              onClick={revokeToken}
              disabled={pairingBusy || revoking}
            >
              {revoking ? 'REVOKING...' : 'REVOKE TOKEN'}
            </button>
          )}
        </div>

        {deviceToken && (
          <div className="pair-token-box">
            <span>ONE-TIME DEVICE TOKEN</span>
            <code>{deviceToken}</code>

            <button
              type="button"
              className="pair-secondary"
              onClick={copyToken}
            >
              <KeyRound size={15} />
              COPY TOKEN
            </button>
          </div>
        )}

        {error && (
          <div className="form-alert error" role="alert">
            {error}
          </div>
        )}

        {notice && (
          <div className="form-alert success" role="status">
            {notice}
          </div>
        )}

        <div className="pair-note">
          <ShieldCheck size={18} />
          <p>
            The token is displayed only once and is stored on the
            server as a SHA-256 hash. Generating a new token invalidates
            the previous one. Never share this token publicly.
          </p>
        </div>
      </section>

      <div className="message-box">
        <ShieldCheck size={20} />
        <div>
          <b>Keep your old V7 server private</b>
          <p>
            V8 does not require port forwarding, a Cloudflare tunnel
            or publishing Mcqueen's existing 8090/8080 services.
            The future sync agent will connect outbound.
          </p>
        </div>
      </div>
    </div>
  )
}

function Dashboard({ session }) {
  const [tab, setTab] = useState('overview')
  const [menuOpen, setMenuOpen] = useState(false)
  const [device, setDevice] = useState(null)
  const [files, setFiles] = useState([])
  const [fetchError, setFetchError] = useState('')
  const [loading, setLoading] = useState(true)
  const [now, setNow] = useState(Date.now())

  const refresh = useCallback(async () => {
    const userId = session.user.uid
    try {
      const [devSnap, filesSnap] = await Promise.all([
        getDoc(doc(db, 'users', userId, 'devices', 'mcqueen')),
        getDocs(query(collection(db, 'users', userId, 'files'), orderBy('updated_at', 'desc'), limit(500))),
      ])
      setFetchError('')
      setDevice(devSnap.exists() ? { id: devSnap.id, ...devSnap.data() } : null)
      setFiles(filesSnap.docs.map(item => ({ id: item.id, ...item.data() })))
    } catch (err) {
      setFetchError('Cloud database could not be loaded. Create Firestore and publish firestore.rules. (' + err.message + ')')
    }
    setLoading(false)
  }, [session.user.uid])

  useEffect(() => {
    refresh()
    const interval = setInterval(() => { setNow(Date.now()); refresh() }, 30000)
    return () => clearInterval(interval)
  }, [refresh])

  const online = isOnline(device?.last_seen_at, device?.status)
  const cloudCopies = files.filter(f => f.cloud_object_key).length
  const storagePercent = device?.total_bytes > 0 ? Math.min(100, Math.round(Number(device.used_bytes) / Number(device.total_bytes) * 100)) : 0

  return <div className="dashboard-shell">
    <aside className={`sidebar ${menuOpen ? 'open' : ''}`}>
      <div className="sidebar-top"><Brand/><button className="mobile-close" aria-label="Close menu" onClick={()=>setMenuOpen(false)}><X size={20}/></button></div>
      <div className="sidebar-section-label">WORKSPACE</div>
      <nav className="nav-list" aria-label="Dashboard navigation">
        {TABS.map(t => <button key={t.id} className={`nav-item ${tab===t.id?'selected':''}`} onClick={()=>{ setTab(t.id);setMenuOpen(false) }}><t.icon size={18}/><span>{t.label}</span>{tab===t.id && <span className="nav-selected-dot"/>}</button>)}
      </nav>
      <div className="sidebar-spacer" />
      <div className="sidebar-node"><span className="node-eyebrow"><Server size={14}/> CONNECTED HARDWARE</span><div className="node-label"><span className="node-icon"><HardDrive size={21}/></span><span><b>MCQUEEN</b><small>Debian · Spidey Vault</small></span></div><StatusBadge online={online} hasDevice={Boolean(device)}/></div>
      <div className="side-footer"><span className="avatar">{(session.user.email?.[0] || 'U').toUpperCase()}</span><span className="side-user"><b>Cloud Owner</b><small title={session.user.email}>{session.user.email}</small></span><button title="Sign out" aria-label="Sign out" onClick={()=>signOut(auth)}><LogOut size={18}/></button></div>
    </aside>
    {menuOpen && <button className="mobile-shade" aria-label="Close menu" onClick={()=>setMenuOpen(false)} />}
    <main className="main-area">
      <header className="topbar"><div className="topbar-left"><button className="mobile-menu" aria-label="Open menu" onClick={()=>setMenuOpen(true)}><Menu size={21}/></button><span className="breadcrumbs">WORKSPACE <ChevronRight size={13}/> <b>{TABS.find(t=>t.id===tab)?.label}</b></span></div><div className="topbar-right"><span className="topbar-mode"><span className="topbar-led"/> HYBRID CLOUD v8.0</span><button className="refresh-btn" aria-label="Refresh data" title="Refresh data" onClick={refresh}><RefreshCw size={17}/></button><span className="topbar-avatar">{(session.user.email?.[0] || 'U').toUpperCase()}</span></div></header>
      {fetchError && <div className="error-banner" role="alert"><CircleHelp size={19}/>{fetchError}</div>}
      {tab === 'overview' && <div className="view-content">
        <div className="welcome-row"><div><span className="eyebrow"><span className="mini-line"/> PERSONAL CLOUD / CONTROL CENTER</span><h1>Command <span>Center.</span></h1><p>Your files. Your server. One always-available control panel.</p></div><span className="date-pill"><Sparkles size={15}/> V8 · PHASE 01</span></div>
        <section className="hero panel"><div className="hero-left"><span className="hero-overline">MCQUEEN / CURRENT SYSTEM STATE</span><StatusBadge online={online} hasDevice={Boolean(device)}/><h2>{!device ? 'Awaiting first sync.' : online ? 'Mcqueen is online.' : 'Mcqueen is offline.'}</h2><p>{!device ? 'Your website is ready. Install the sync agent in a later phase to connect your real server and file vault.' : online ? 'The device recently reported in. Your website remains independently hosted.' : 'The device has stopped reporting. Your hosted website remains available; private cloud copies remain accessible from the online vault.'}</p><div className="hero-foot"><span><RefreshCw size={15}/> Last contact: {relativeTime(device?.last_seen_at)}</span><span><Cloud size={15}/> Website: hosted separately</span></div></div><div className="core-graphic"><div className="core-glow"/><div className="ring ring-1"/><div className="ring ring-2"/><div className="ring ring-3"/><div className="core-center"><Server size={37} strokeWidth={1.3}/><small>MCQUEEN</small></div><div className="core-orbit orbit-a"/><div className="core-orbit orbit-b"/></div></section>
        <div className="stat-grid">
          <StatCard icon={FolderClosed} eyebrow="INDEXED FILES" value={loading ? '…' : files.length.toLocaleString()} foot="From your private file catalog"/>
          <StatCard icon={Cloud} eyebrow="CLOUD COPIES INDEXED" value={loading ? '…' : cloudCopies.toLocaleString()} foot="Private Backblaze B2 copies" accent/>
          <StatCard icon={HardDrive} eyebrow="SPIDEY DISK USAGE" value={device?.total_bytes ? `${storagePercent}%` : '—'} foot={device?.total_bytes ? `${bytes(device.used_bytes)} of ${bytes(device.total_bytes)}` : 'Waiting for device metrics'}/>
          <StatCard icon={RefreshCw} eyebrow="SYNC QUEUE" value={device ? device.pending_count : '—'} foot="Automatic sync agent not connected"/>
        </div>
        <div className="lower-grid"><section className="panel lower-card"><div className="panel-heading"><div><span className="card-overline">STORAGE / SPIDEY</span><h3>Your data, two places.</h3></div><HardDrive size={19}/></div><div className="storage-bar"><div style={{width:`${storagePercent}%`}}/></div><div className="storage-labels"><span>{device?.total_bytes ? bytes(device.used_bytes) + ' used' : 'Storage metrics pending'}</span><span>{device?.total_bytes ? bytes(device.total_bytes) + ' total' : '500 GB local HDD'}</span></div><div className="storage-info"><div><span className="storage-indicator local"/><div><b>Local / Spidey HDD</b><small>Physical files stay on Mcqueen</small></div></div><div><span className="storage-indicator cloud"/><div><b>Online vault</b><small>Independent private Backblaze B2 copies</small></div></div></div></section>
          <section className="panel lower-card next-card"><div className="panel-heading"><div><span className="card-overline">UP NEXT / HYBRID ENGINE</span><h3>Automatic synchronization.</h3></div><UploadCloud size={20}/></div><p>Once online storage and a trusted sync agent are connected, Mcqueen will send pending changes whenever it powers on.</p><div className="next-steps"><span><CheckCircle2 size={16}/> Hosted website foundation</span><span><CheckCircle2 size={16}/> Secure account database</span><span className="pending"><span className="hollow-dot"/> B2 vault ready · sync agent pending</span></div><button className="quiet-link" onClick={()=>setTab('activity')}>Explore roadmap <ArrowRight size={15}/></button></section></div>
        <section className="panel lower-card recent-panel"><div className="panel-heading"><div><span className="card-overline">FILE VAULT</span><h3>Recent files</h3></div><button className="quiet-link" onClick={()=>setTab('files')}>Browse library <ArrowRight size={15}/></button></div>{files.length===0?<EmptyFiles onSelect={()=>setTab('activity')}/>:<div className="recent-files">{files.slice(0,4).map(f=><div className="recent-item" key={f.id}><span><File size={17}/>{f.filename}</span><small>{bytes(f.size_bytes)} · {relativeTime(f.updated_at)}</small></div>)}</div>}</section>
      </div>}
      {tab === 'files' && <FilesView files={files} session={session}/ >}
      {tab === 'activity' && <ActivityView device={device}/ >}
      {tab === 'settings' && (
  <SettingsView
    session={session}
    device={device}
    onRefresh={refresh}
  />
)}
      <footer className="dash-footer"><span>MCQUEENLINK // CLOUD CONTROL · V8.0</span><span>ENCRYPTED LOGIN · SERVER CONNECTION IS OPTIONAL FOR WEBSITE ACCESS</span></footer>
    </main>
  </div>
}

export default function App() {
  const [session, setSession] = useState(null)
  const [checking, setChecking] = useState(true)
  const [recovery, setRecovery] = useState(false)
  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    setRecovery(params.get('mode') === 'resetPassword' && Boolean(params.get('oobCode')))
    const unsubscribe = onAuthStateChanged(auth, user => {
      setSession(user ? { user } : null)
      setChecking(false)
    })
    return unsubscribe
  }, [])
  if (!configured) return <SetupScreen />
  if (checking) return <div className="loading-screen"><Brand/><div className="loading-ring"/><span>STARTING PRIVATE CLOUD PORTAL</span></div>
  if (recovery) return <AuthScreen initialMode="updatepassword" />
  return session ? <Dashboard session={session} /> : <AuthScreen />
}
