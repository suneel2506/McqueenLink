
import { randomBytes, createHash } from 'node:crypto'
import { adminDb } from '../_lib/firebaseAdmin.js'
import {
  methodNotAllowed,
  requireUser,
  sendError,
} from '../_lib/http.js'

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return methodNotAllowed(res, ['POST'])
  }

  try {
    const user = await requireUser(req)
    const db = adminDb()

    const deviceId = 'mcqueen'
    const ref = db.doc(
      `users/${user.uid}/devices/${deviceId}`
    )

    const secret = randomBytes(32).toString('base64url')

    const token = 'mqa1.' + Buffer.from(
      JSON.stringify({
        uid: user.uid,
        deviceId,
        secret,
      })
    ).toString('base64url')

    const tokenHash = createHash('sha256')
      .update(secret)
      .digest('hex')

    const now = new Date().toISOString()

    await ref.set({
      device_id: deviceId,
      device_name: 'Mcqueen',
      agent_token_hash: tokenHash,
      agent_token_revoked: false,
      pairing_created_at: now,
      status: 'offline',
    }, { merge: true })

    return res.status(200).json({
      ok: true,
      deviceId,
      token,
      message: 'Save this token securely. It will only be shown once.',
    })
  } catch (error) {
    return sendError(res, error)
  }
}
