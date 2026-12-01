
import { randomUUID } from 'node:crypto'
import {
  AbortMultipartUploadCommand,
  CreateMultipartUploadCommand,
  UploadPartCommand,
} from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import { adminDb } from '../_lib/firebaseAdmin.js'
import { b2Client, b2Config } from '../_lib/b2.js'
import {
  CHUNK_BYTES,
  HttpError,
  MAX_BYTES,
  methodNotAllowed,
  requireUser,
  safeFilename,
  safeRelativePath,
  sendError,
} from '../_lib/http.js'

export default async function handler(req, res) {
  if (req.method !== 'POST') return methodNotAllowed(res, ['POST'])

  let userId
  let uploadRef
  let quotaRef
  let reservedBytes = 0
  let objectKey
  let b2UploadId
  let client
  let config

  try {
    const user = await requireUser(req)
    userId = user.uid

    const {
      fileName,
      relativePath,
      sizeBytes,
      contentType,
    } = req.body || {}

    const size = Number(sizeBytes)

    if (!Number.isSafeInteger(size) || size <= 0) {
      throw new HttpError(400, 'Choose a non-empty file.')
    }

    if (size > MAX_BYTES) {
      throw new HttpError(
        413,
        'A single file cannot exceed the 10 GB application quota.'
      )
    }

    const sanitizedPath = safeRelativePath(
      relativePath || fileName,
      fileName
    )

    const filename = safeFilename(
      sanitizedPath.split('/').pop() || fileName
    )

    config = b2Config()
    client = b2Client()

    const db = adminDb()
    const uploadId = randomUUID()

    uploadRef = db.doc(`users/${userId}/uploads/${uploadId}`)
    quotaRef = db.doc(`users/${userId}/system/storageQuota`)

    await db.runTransaction(async transaction => {
      const quotaSnapshot = await transaction.get(quotaRef)
      const quota = quotaSnapshot.data() || {}

      const used = Number(quota.used_bytes || 0)
      const reserved = Number(quota.reserved_bytes || 0)

      if (used + reserved + size > MAX_BYTES) {
        throw new HttpError(
          413,
          'Your 10 GB McqueenLink storage quota would be exceeded.'
        )
      }

      transaction.set(quotaRef, {
        used_bytes: used,
        reserved_bytes: reserved + size,
        limit_bytes: MAX_BYTES,
        updated_at: new Date().toISOString(),
      }, { merge: true })

      transaction.create(uploadRef, {
        status: 'preparing',
        filename,
        relative_path: sanitizedPath,
        size_bytes: size,
        content_type: String(
          contentType || 'application/octet-stream'
        ).slice(0, 160),
        created_at: new Date().toISOString(),
      })
    })

    reservedBytes = size

    objectKey = `private/${userId}/${uploadId}/${filename}`

    const created = await client.send(
      new CreateMultipartUploadCommand({
        Bucket: config.bucket,
        Key: objectKey,
        ContentType: String(
          contentType || 'application/octet-stream'
        ).slice(0, 160),
      })
    )

    b2UploadId = created.UploadId

    if (!b2UploadId) {
      throw new Error(
        'Backblaze did not return a multipart upload ID.'
      )
    }

    const partCount = Math.ceil(size / CHUNK_BYTES)

    const parts = await Promise.all(
      Array.from({ length: partCount }, async (_, index) => {
        const partNumber = index + 1

        const command = new UploadPartCommand({
          Bucket: config.bucket,
          Key: objectKey,
          UploadId: b2UploadId,
          PartNumber: partNumber,
        })

        return {
          partNumber,
          url: await getSignedUrl(client, command, {
            expiresIn: 7200,
          }),
        }
      })
    )

    await uploadRef.update({
      status: 'uploading',
      object_key: objectKey,
      b2_upload_id: b2UploadId,
      part_count: partCount,
      chunk_bytes: CHUNK_BYTES,
    })

    return res.status(200).json({
      uploadId,
      chunkBytes: CHUNK_BYTES,
      parts,
    })
  } catch (error) {
    if (b2UploadId && client && config && objectKey) {
      try {
        await client.send(
          new AbortMultipartUploadCommand({
            Bucket: config.bucket,
            Key: objectKey,
            UploadId: b2UploadId,
          })
        )
      } catch (cleanupError) {
        console.error(
          '[McqueenLink] B2 multipart cleanup failed:',
          cleanupError
        )
      }
    }

    if (reservedBytes && userId && uploadRef && quotaRef) {
      try {
        await adminDb().runTransaction(async transaction => {
          const [uploadSnapshot, quotaSnapshot] = await Promise.all([
            transaction.get(uploadRef),
            transaction.get(quotaRef),
          ])

          if (
            !uploadSnapshot.exists ||
            uploadSnapshot.data().status === 'completed'
          ) return

          const quota = quotaSnapshot.data() || {}

          transaction.set(quotaRef, {
            used_bytes: Number(quota.used_bytes || 0),
            reserved_bytes: Math.max(
              0,
              Number(quota.reserved_bytes || 0) - reservedBytes
            ),
            limit_bytes: MAX_BYTES,
            updated_at: new Date().toISOString(),
          }, { merge: true })

          transaction.set(uploadRef, {
            status: 'failed',
          }, { merge: true })
        })
      } catch (cleanupError) {
        console.error(
          '[McqueenLink] Quota reservation cleanup failed:',
          cleanupError
        )
      }
    }

    return sendError(res, error)
  }
}
