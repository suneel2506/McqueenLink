
import { DeleteObjectCommand } from '@aws-sdk/client-s3'
import { adminDb } from '../_lib/firebaseAdmin.js'
import { b2Client, b2Config } from '../_lib/b2.js'
import {
  HttpError,
  MAX_BYTES,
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
    const fileId = String(req.body?.fileId || '')

    if (!/^[a-f0-9-]{36}$/i.test(fileId)) {
      throw new HttpError(400, 'Invalid file ID.')
    }

    const db = adminDb()
    const fileRef = db.doc(
      `users/${user.uid}/files/${fileId}`
    )

    const snapshot = await fileRef.get()

    if (
      !snapshot.exists ||
      snapshot.data().storage_provider !== 'backblaze-b2'
    ) {
      throw new HttpError(404, 'Cloud file not found.')
    }

    const file = snapshot.data()
    const objectKey = String(file.cloud_object_key || '')

    if (!objectKey.startsWith(`private/${user.uid}/`)) {
      throw new HttpError(403, 'Invalid cloud object ownership.')
    }

    const config = b2Config()

    // Delete the actual cloud object first.
    await b2Client().send(
      new DeleteObjectCommand({
        Bucket: config.bucket,
        Key: objectKey,
      })
    )

    const quotaRef = db.doc(
      `users/${user.uid}/system/storageQuota`
    )

    const deleted = await db.runTransaction(async transaction => {
      const [freshFile, quotaSnapshot] = await Promise.all([
        transaction.get(fileRef),
        transaction.get(quotaRef),
      ])

      // Another request may already have deleted this file.
      if (!freshFile.exists) return false

      const current = freshFile.data()

      if (current.cloud_object_key !== objectKey) {
        throw new HttpError(
          409,
          'File metadata changed. Refresh and try again.'
        )
      }

      const quota = quotaSnapshot.data() || {}
      const size = Math.max(0, Number(current.size_bytes || 0))

      transaction.set(quotaRef, {
        used_bytes: Math.max(
          0,
          Number(quota.used_bytes || 0) - size
        ),
        reserved_bytes: Math.max(
          0,
          Number(quota.reserved_bytes || 0)
        ),
        limit_bytes: MAX_BYTES,
        updated_at: new Date().toISOString(),
      }, { merge: true })

      transaction.delete(fileRef)

      return true
    })

    return res.status(200).json({
      ok: true,
      deleted,
    })
  } catch (error) {
    return sendError(res, error)
  }
}
