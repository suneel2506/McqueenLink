import { adminAuth } from './firebaseAdmin.js'

export class HttpError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

export async function requireUser(req) {
  const match = /^Bearer\s+(.+)$/i.exec(req.headers.authorization || '')
  if (!match) throw new HttpError(401, 'Sign in to continue.')

  try {
    // Firebase Admin verifies the Firebase Authentication ID token.
    return await adminAuth().verifyIdToken(match[1], true)
  } catch {
    throw new HttpError(401, 'Your session is invalid or expired. Sign in again.')
  }
}

export function methodNotAllowed(res, methods) {
  res.setHeader('Allow', methods.join(', '))
  return res.status(405).json({ error: 'Method not allowed.' })
}

export function sendError(res, error) {
  const status = Number(error.status) || 500
  if (status >= 500) console.error('[McqueenLink API]', error)
  return res.status(status).json({
    error: status >= 500
      ? 'Cloud service error. Check the Vercel function logs and environment variables.'
      : error.message,
  })
}

export const MAX_BYTES = Number(process.env.MCQUEEN_STORAGE_LIMIT_BYTES || 10_000_000_000)
export const CHUNK_BYTES = 64 * 1024 * 1024

export function safeFilename(value) {
  const cleaned = String(value || 'file')
    .normalize('NFKC')
    .split(/[\\/]/)
    .pop()
    .replace(/[^a-zA-Z0-9._()-]/g, '_')
    .replace(/^\.+/, '')
    .slice(0, 150)
  return cleaned || 'file'
}
