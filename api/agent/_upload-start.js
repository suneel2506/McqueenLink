import { createHash, randomUUID } from 'node:crypto'

import {
  AbortMultipartUploadCommand,
  CreateMultipartUploadCommand,
  UploadPartCommand,
} from '@aws-sdk/client-s3'

import { getSignedUrl } from '@aws-sdk/s3-request-presigner'

import { adminDb } from '../_lib/firebaseAdmin.js'
import { b2Client, b2Config } from '../_lib/b2.js'
import { requireAgent } from '../_lib/agentAuth.js'

import {
  CHUNK_BYTES,
  HttpError,
  MAX_BYTES,
  methodNotAllowed,
  safeFilename,
  safeRelativePath,
  sendError,
} from '../_lib/http.js'


function stableFileId(uid, relativePath) {
  const hex = createHash('sha256')
    .update(`${uid}\0${relativePath}`)
    .digest('hex')
    .slice(0, 32)

  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    `5${hex.slice(13, 16)}`,
    `a${hex.slice(17, 20)}`,
    hex.slice(20, 32),
  ].join('-')
}


export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return methodNotAllowed(res, ['POST'])
  }

  let agent
  let db
  let uploadRef
  let quotaRef
  let client
  let config

  let uploadCreated = false
  let objectKey
  let b2UploadId

  try {
    agent = await requireAgent(req)

    const {
      relativePath,
      sizeBytes,
      contentType,
    } = req.body || {}

    const size = Number(sizeBytes)

    if (!Number.isSafeInteger(size) || size <= 0) {
      throw new HttpError(400, 'Invalid file size.')
    }

    if (size > MAX_BYTES) {
      throw new HttpError(413, 'File exceeds the storage quota.')
    }

    if (
      typeof relativePath !== 'string' ||
      !relativePath.trim() ||
      relativePath.length > 1024
    ) {
      throw new HttpError(400, 'Invalid relative file path.')
    }

    const sanitizedPath = safeRelativePath(
      relativePath,
      relativePath
    )

    const filename = safeFilename(
      sanitizedPath.split('/').pop()
    )

    const mimeType = String(
      contentType || 'application/octet-stream'
    ).slice(0, 160)

    config = b2Config()
    client = b2Client()
    db = adminDb()

    const uploadId = randomUUID()
    const fileId = stableFileId(
      agent.uid,
      sanitizedPath
    )

    uploadRef = db.doc(
      `users/${agent.uid}/uploads/${uploadId}`
    )

    quotaRef = db.doc(
      `users/${agent.uid}/system/storageQuota`
    )

    const fileRef = db.doc(
      `users/${agent.uid}/files/${fileId}`
    )

    let reservedBytes = 0
    let previousSizeBytes = 0

    await db.runTransaction(async transaction => {
      const [quotaSnapshot, fileSnapshot] =
        await Promise.all([
          transaction.get(quotaRef),
          transaction.get(fileRef),
        ])

      const existingFile = fileSnapshot.exists
        ? fileSnapshot.data()
        : null

      if (
        existingFile &&
        existingFile.source_device_id !== agent.deviceId
      ) {
        throw new HttpError(
          409,
          'File belongs to another storage source.'
        )
      }

      previousSizeBytes = Number(
        existingFile?.size_bytes || 0
      )

      const quota = quotaSnapshot.data() || {}

      const used = Number(quota.used_bytes || 0)
      const reserved = Number(quota.reserved_bytes || 0)

      reservedBytes = Math.max(
        0,
        size - previousSizeBytes
      )

      if (
        used + reserved + reservedBytes > MAX_BYTES
      ) {
        throw new HttpError(
          413,
          'Your 10 GB storage quota would be exceeded.'
        )
      }

      transaction.set(quotaRef, {
        used_bytes: used,
        reserved_bytes: reserved + reservedBytes,
        limit_bytes: MAX_BYTES,
        updated_at: new Date().toISOString(),
      }, { merge: true })

      transaction.create(uploadRef, {
        status: 'preparing',
        source: 'mcqueen-agent',
        source_device_id: agent.deviceId,

        target_file_id: fileId,
        filename,
        relative_path: sanitizedPath,

        size_bytes: size,
        previous_size_bytes: previousSizeBytes,
        reserved_bytes: reservedBytes,

        content_type: mimeType,
        created_at: new Date().toISOString(),
      })
    })

    uploadCreated = true

    // Stable object key: updates the same cloud file
    // when the same local relative path changes.
    objectKey =
      `private/${agent.uid}/mcqueen/${fileId}/${filename}`

    const created = await client.send(
      new CreateMultipartUploadCommand({
        Bucket: config.bucket,
        Key: objectKey,
        ContentType: mimeType,
        Metadata: {
          'mcqueen-upload-id': uploadId,
        },
      })
    )

    b2UploadId = created.UploadId

    if (!b2UploadId) {
      throw new Error('B2 did not return an upload ID.')
    }

    const partCount = Math.ceil(size / CHUNK_BYTES)

    if (partCount > 10000) {
      throw new HttpError(413, 'Too many upload parts.')
    }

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
            expiresIn: 21600,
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

    res.setHeader('Cache-Control', 'no-store')

    return res.status(200).json({
      ok: true,
      uploadId,
      fileId,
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
        console.error('[McqueenLink] B2 abort failed:', cleanupError)
      }
    }

    if (uploadCreated && db && uploadRef && quotaRef) {
      try {
        await db.runTransaction(async transaction => {
          const [uploadSnapshot, quotaSnapshot] =
            await Promise.all([
              transaction.get(uploadRef),
              transaction.get(quotaRef),
            ])

          if (!uploadSnapshot.exists) return

          const upload = uploadSnapshot.data()

          if (
            ['completed', 'aborted', 'failed'].includes(
              upload.status
            )
          ) return

          const quota = quotaSnapshot.data() || {}

          transaction.set(quotaRef, {
            used_bytes: Number(quota.used_bytes || 0),
            reserved_bytes: Math.max(
              0,
              Number(quota.reserved_bytes || 0) -
                Number(upload.reserved_bytes || 0)
            ),
            limit_bytes: MAX_BYTES,
            updated_at: new Date().toISOString(),
          }, { merge: true })

          transaction.update(uploadRef, {
            status: 'failed',
            failed_at: new Date().toISOString(),
          })
        })
      } catch (cleanupError) {
        console.error('[McqueenLink] Quota cleanup failed:', cleanupError)
      }
    }

    return sendError(res, error)
  }
}