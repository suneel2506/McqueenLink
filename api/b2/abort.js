import { AbortMultipartUploadCommand } from '@aws-sdk/client-s3'
import { adminDb } from '../_lib/firebaseAdmin.js'
import { b2Client, b2Config } from '../_lib/b2.js'
import { MAX_BYTES, methodNotAllowed, requireUser, sendError } from '../_lib/http.js'

export default async function handler(req, res) {
  if (req.method !== 'POST') return methodNotAllowed(res, ['POST'])

  try {
    const user = await requireUser(req)
    const { uploadId } = req.body || {}
    if (typeof uploadId !== 'string') return res.status(400).json({ error: 'Upload ID is required.' })

    const db = adminDb()
    const uploadRef = db.doc(`users/${user.uid}/uploads/${uploadId}`)
    const snapshot = await uploadRef.get()
    if (!snapshot.exists) return res.status(200).json({ ok: true })

    const upload = snapshot.data()
    if (['completed', 'aborted'].includes(upload.status)) return res.status(200).json({ ok: true })

    if (upload.b2_upload_id && upload.object_key) {
      const config = b2Config()
      try {
        await b2Client().send(new AbortMultipartUploadCommand({
          Bucket: config.bucket,
          Key: upload.object_key,
          UploadId: upload.b2_upload_id,
        }))
      } catch (error) {
        console.error('[McqueenLink] B2 abort request failed:', error)
      }
    }

    const quotaRef = db.doc(`users/${user.uid}/system/storageQuota`)
    await db.runTransaction(async transaction => {
      const [freshUpload, quotaSnapshot] = await Promise.all([
        transaction.get(uploadRef),
        transaction.get(quotaRef),
      ])
      if (!freshUpload.exists || ['completed', 'aborted'].includes(freshUpload.data().status)) return
      const quota = quotaSnapshot.data() || {}
      transaction.set(quotaRef, {
        used_bytes: Number(quota.used_bytes || 0),
        reserved_bytes: Math.max(0, Number(quota.reserved_bytes || 0) - Number(freshUpload.data().size_bytes || 0)),
        limit_bytes: MAX_BYTES,
        updated_at: new Date().toISOString(),
      }, { merge: true })
      transaction.update(uploadRef, { status: 'aborted', aborted_at: new Date().toISOString() })
    })

    return res.status(200).json({ ok: true })
  } catch (error) {
    return sendError(res, error)
  }
}
