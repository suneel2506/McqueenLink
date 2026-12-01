import { adminDb } from '../_lib/firebaseAdmin.js'
import { MAX_BYTES, methodNotAllowed, requireUser, sendError } from '../_lib/http.js'

export default async function handler(req, res) {
  if (req.method !== 'GET') return methodNotAllowed(res, ['GET'])

  try {
    const user = await requireUser(req)
    const db = adminDb()
    const [filesSnapshot, quotaSnapshot] = await Promise.all([
      db.collection(`users/${user.uid}/files`).orderBy('updated_at', 'desc').limit(100).get(),
      db.doc(`users/${user.uid}/system/storageQuota`).get(),
    ])

    const quota = quotaSnapshot.data() || {}
    const files = filesSnapshot.docs
      .map(item => ({ id: item.id, ...item.data() }))
      .filter(item => item.storage_provider === 'backblaze-b2')

    res.setHeader('Cache-Control', 'no-store')
    return res.status(200).json({
      files,
      quota: {
        usedBytes: Number(quota.used_bytes || 0),
        reservedBytes: Number(quota.reserved_bytes || 0),
        limitBytes: Number(quota.limit_bytes || MAX_BYTES),
      },
    })
  } catch (error) {
    return sendError(res, error)
  }
}
