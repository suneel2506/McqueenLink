
import { createHash, timingSafeEqual } from 'node:crypto'
import { adminDb } from './firebaseAdmin.js'

export async function requireAgent(req) {
  const match = /^Bearer\s+(.+)$/i.exec(
    req.headers.authorization || ''
  )

  if (!match) {
    const error = new Error('Device authentication required.')
    error.status = 401
    throw error
  }

  try {
    const token = match[1]

    if (!token.startsWith('mqa1.')) {
      throw new Error('Invalid token format.')
    }

    const payload = JSON.parse(
      Buffer.from(token.slice(5), 'base64url').toString('utf8')
    )

    const { uid, deviceId, secret } = payload

    if (
      typeof uid !== 'string' ||
      typeof deviceId !== 'string' ||
      typeof secret !== 'string' ||
      deviceId !== 'mcqueen'
    ) {
      throw new Error('Invalid device identity.')
    }

    const ref = adminDb().doc(
      `users/${uid}/devices/${deviceId}`
    )

    const snapshot = await ref.get()

    if (!snapshot.exists) {
      throw new Error('Device is not registered.')
    }

    const data = snapshot.data()

    if (data.agent_token_revoked !== false) {
      throw new Error('Device token has been revoked.')
    }

    const receivedHash = createHash('sha256')
      .update(secret)
      .digest()

    const storedHash = Buffer.from(
      data.agent_token_hash || '',
      'hex'
    )

    if (
      storedHash.length !== receivedHash.length ||
      !timingSafeEqual(storedHash, receivedHash)
    ) {
      throw new Error('Invalid device token.')
    }

    return { uid, deviceId, ref }
  } catch {
    const error = new Error('Invalid or revoked device credentials.')
    error.status = 401
    throw error
  }
}
