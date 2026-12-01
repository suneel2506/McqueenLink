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

    const ref = adminDb().doc(
      `users/${user.uid}/devices/mcqueen`
    )

    const snapshot = await ref.get()

    if (!snapshot.exists || !snapshot.data()?.agent_token_hash) {
      return res.status(404).json({
        error: 'Mcqueen has not been paired yet.',
      })
    }

    await ref.set({
      agent_token_revoked: true,
      status: 'offline',
      updated_at: new Date().toISOString(),
    }, { merge: true })

    return res.status(200).json({
      ok: true,
      message: 'Device token revoked.',
    })
  } catch (error) {
    return sendError(res, error)
  }
}