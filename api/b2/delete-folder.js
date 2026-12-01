
import { DeleteObjectCommand } from '@aws-sdk/client-s3'
import { adminDb } from '../_lib/firebaseAdmin.js'
import { b2Client, b2Config } from '../_lib/b2.js'
import {
  HttpError,
  MAX_BYTES,
  methodNotAllowed,
  requireUser,
  safeRelativePath,
  sendError,
} from '../_lib/http.js'

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return methodNotAllowed(res, ['POST'])
  }

  try {
    const user = await requireUser(req)
    const rawPath = String(req.body?.relativePath || '').trim()

    if (!rawPath || rawPath.length > 1024) {
      throw new HttpError(400, 'A valid folder path is required.')
    }

    const folderPath = safeRelativePath(rawPath)
    const prefix = `${folderPath}/`

    const db = adminDb()
    const filesCollection = db.collection(
      `users/${user.uid}/files`
    )

    const folderQuery = filesCollection
      .where('relative_path', '>=', prefix)
      .where('relative_path', '<', `${prefix}\uf8ff`)
      .orderBy('relative_path')

    const snapshot = await folderQuery.limit(50).get()

    if (snapshot.empty) {
      return res.status(200).json({
        ok: true,
        deletedCount: 0,
        hasMore: false,
      })
    }

    const entries = snapshot.docs.map(doc => ({
      ref: doc.ref,
      id: doc.id,
      data: doc.data(),
    }))

    // Validate every item before deleting anything.
    for (const entry of entries) {
      const data = entry.data

      if (data.storage_provider !== 'backblaze-b2') {
        throw new HttpError(
          409,
          'Folder contains an unsupported storage item.'
        )
      }

      if (
        typeof data.cloud_object_key !== 'string' ||
        !data.cloud_object_key.startsWith(`private/${user.uid}/`)
      ) {
        throw new HttpError(
          403,
          'Invalid cloud object ownership.'
        )
      }
    }

    const config = b2Config()
    const client = b2Client()

    // Delete cloud objects. If a request partially fails,
    // metadata remains so the operation can safely be retried.
    await Promise.all(
      entries.map(entry =>
        client.send(
          new DeleteObjectCommand({
            Bucket: config.bucket,
            Key: entry.data.cloud_object_key,
          })
        )
      )
    )

    const quotaRef = db.doc(
      `users/${user.uid}/system/storageQuota`
    )

    const result = await db.runTransaction(async transaction => {
      const fileSnapshots = await Promise.all(
        entries.map(entry => transaction.get(entry.ref))
      )

      const quotaSnapshot = await transaction.get(quotaRef)
      const quota = quotaSnapshot.data() || {}

      let deletedCount = 0
      let deletedBytes = 0

      for (let index = 0; index < entries.length; index++) {
        const freshFile = fileSnapshots[index]

        if (!freshFile.exists) continue

        const current = freshFile.data()

        if (
          current.cloud_object_key !==
          entries[index].data.cloud_object_key
        ) {
          throw new HttpError(
            409,
            'Folder contents changed. Refresh and retry.'
          )
        }

        deletedCount++
        deletedBytes += Math.max(
          0,
          Number(current.size_bytes || 0)
        )

        transaction.delete(entries[index].ref)
      }

      if (deletedCount > 0) {
        transaction.set(quotaRef, {
          used_bytes: Math.max(
            0,
            Number(quota.used_bytes || 0) - deletedBytes
          ),
          reserved_bytes: Math.max(
            0,
            Number(quota.reserved_bytes || 0)
          ),
          limit_bytes: MAX_BYTES,
          updated_at: new Date().toISOString(),
        }, { merge: true })
      }

      return { deletedCount }
    })

    const remaining = await folderQuery.limit(1).get()

    return res.status(200).json({
      ok: true,
      deletedCount: result.deletedCount,
      hasMore: !remaining.empty,
    })
  } catch (error) {
    return sendError(res, error)
  }
}
