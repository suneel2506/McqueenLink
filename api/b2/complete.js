
import {
  CompleteMultipartUploadCommand,
  DeleteObjectCommand,
  HeadObjectCommand,
} from '@aws-sdk/client-s3'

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

    const { uploadId, parts } = req.body || {}

    if (typeof uploadId !== 'string' || !Array.isArray(parts)) {
      throw new HttpError(
        400,
        'Invalid upload completion request.'
      )
    }

    const db = adminDb()

    const uploadRef = db.doc(
      `users/${user.uid}/uploads/${uploadId}`
    )

    const uploadSnapshot = await uploadRef.get()

    if (!uploadSnapshot.exists) {
      throw new HttpError(404, 'Upload session not found.')
    }

    const upload = uploadSnapshot.data()

    if (upload.status === 'completed') {
      return res.status(200).json({
        ok: true,
        fileId: uploadId,
      })
    }

    if (
      upload.status !== 'uploading' ||
      parts.length !== Number(upload.part_count)
    ) {
      throw new HttpError(
        409,
        'Upload is incomplete or no longer active.'
      )
    }

    const normalizedParts = parts
      .map(part => ({
        PartNumber: Number(part.partNumber),
        ETag: String(part.etag || ''),
      }))
      .sort((a, b) => a.PartNumber - b.PartNumber)

    normalizedParts.forEach((part, index) => {
      if (
        part.PartNumber !== index + 1 ||
        !part.ETag ||
        part.ETag.length > 256
      ) {
        throw new HttpError(
          400,
          'Invalid multipart ETag data.'
        )
      }
    })

    const config = b2Config()
    const client = b2Client()

    try {
      await client.send(
        new CompleteMultipartUploadCommand({
          Bucket: config.bucket,
          Key: upload.object_key,
          UploadId: upload.b2_upload_id,
          MultipartUpload: {
            Parts: normalizedParts,
          },
        })
      )
    } catch (completionError) {
      // Allow retry if B2 completed but Firestore was not updated.
      try {
        await client.send(
          new HeadObjectCommand({
            Bucket: config.bucket,
            Key: upload.object_key,
          })
        )
      } catch {
        throw completionError
      }
    }

    const head = await client.send(
      new HeadObjectCommand({
        Bucket: config.bucket,
        Key: upload.object_key,
      })
    )

    const actualBytes = Number(head.ContentLength || 0)

    if (actualBytes !== Number(upload.size_bytes)) {
      try {
        await client.send(
          new DeleteObjectCommand({
            Bucket: config.bucket,
            Key: upload.object_key,
          })
        )
      } catch (cleanupError) {
        console.error(
          '[McqueenLink] Invalid-size object cleanup failed:',
          cleanupError
        )
      }

      throw new HttpError(
        409,
        'Uploaded file size did not match the expected size.'
      )
    }

    const quotaRef = db.doc(
      `users/${user.uid}/system/storageQuota`
    )

    const fileRef = db.doc(
      `users/${user.uid}/files/${uploadId}`
    )

    const now = new Date().toISOString()

    await db.runTransaction(async transaction => {
      const [freshUpload, quotaSnapshot] = await Promise.all([
        transaction.get(uploadRef),
        transaction.get(quotaRef),
      ])

      if (!freshUpload.exists) {
        throw new HttpError(
          404,
          'Upload session no longer exists.'
        )
      }

      if (freshUpload.data().status === 'completed') return

      const uploadData = freshUpload.data()
      const quota = quotaSnapshot.data() || {}

      const used = Number(quota.used_bytes || 0)
      const reserved = Number(quota.reserved_bytes || 0)
      const expected = Number(uploadData.size_bytes || 0)

      if (
        used +
        Math.max(0, reserved - expected) +
        actualBytes > MAX_BYTES
      ) {
        throw new HttpError(413, 'Storage quota exceeded.')
      }

      transaction.set(fileRef, {
        filename: uploadData.filename,
        relative_path:
          uploadData.relative_path || uploadData.filename,
        size_bytes: actualBytes,
        mime_type:
          uploadData.content_type || 'application/octet-stream',
        cloud_object_key: uploadData.object_key,
        storage_provider: 'backblaze-b2',
        created_at: now,
        updated_at: now,
      })

      transaction.set(quotaRef, {
        used_bytes: used + actualBytes,
        reserved_bytes: Math.max(0, reserved - expected),
        limit_bytes: MAX_BYTES,
        updated_at: now,
      }, { merge: true })

      transaction.update(uploadRef, {
        status: 'completed',
        completed_at: now,
      })
    })

    return res.status(200).json({
      ok: true,
      fileId: uploadId,
    })
  } catch (error) {
    return sendError(res, error)
  }
}
