import {
    CompleteMultipartUploadCommand,
    HeadObjectCommand,
  } from '@aws-sdk/client-s3'
  
  import { adminDb } from '../_lib/firebaseAdmin.js'
  import { b2Client, b2Config } from '../_lib/b2.js'
  import { requireAgent } from '../_lib/agentAuth.js'
  
  import {
    HttpError,
    MAX_BYTES,
    methodNotAllowed,
    sendError,
  } from '../_lib/http.js'
  
  
  export default async function handler(req, res) {
    if (req.method !== 'POST') {
      return methodNotAllowed(res, ['POST'])
    }
  
    try {
      const agent = await requireAgent(req)
  
      const { uploadId, parts } = req.body || {}
  
      if (
        typeof uploadId !== 'string' ||
        !/^[a-f0-9-]{36}$/i.test(uploadId) ||
        !Array.isArray(parts)
      ) {
        throw new HttpError(400, 'Invalid upload completion request.')
      }
  
      const db = adminDb()
  
      const uploadRef = db.doc(
        `users/${agent.uid}/uploads/${uploadId}`
      )
  
      const uploadSnapshot = await uploadRef.get()
  
      if (!uploadSnapshot.exists) {
        throw new HttpError(404, 'Upload session not found.')
      }
  
      const upload = uploadSnapshot.data()
  
      if (
        upload.source !== 'mcqueen-agent' ||
        upload.source_device_id !== agent.deviceId
      ) {
        throw new HttpError(403, 'Upload does not belong to Mcqueen.')
      }
  
      if (upload.status === 'completed') {
        return res.status(200).json({
          ok: true,
          fileId: upload.target_file_id,
          message: 'Upload already completed.',
        })
      }
  
      if (
        upload.status !== 'uploading' ||
        !upload.object_key ||
        !upload.b2_upload_id ||
        !upload.target_file_id
      ) {
        throw new HttpError(409, 'Upload session is not active.')
      }
  
      if (
        !upload.object_key.startsWith(
          `private/${agent.uid}/mcqueen/`
        )
      ) {
        throw new HttpError(403, 'Invalid object ownership.')
      }
  
      const expectedParts = Number(upload.part_count)
  
      if (
        !Number.isInteger(expectedParts) ||
        expectedParts < 1 ||
        parts.length !== expectedParts
      ) {
        throw new HttpError(400, 'Uploaded parts are incomplete.')
      }
  
      const normalizedParts = parts
        .map(part => ({
          PartNumber: Number(part.partNumber),
          ETag: String(part.etag || '').trim(),
        }))
        .sort((a, b) => a.PartNumber - b.PartNumber)
  
      normalizedParts.forEach((part, index) => {
        if (
          part.PartNumber !== index + 1 ||
          !Number.isInteger(part.PartNumber) ||
          !part.ETag ||
          part.ETag.length > 256 ||
          /[\r\n]/.test(part.ETag)
        ) {
          throw new HttpError(400, 'Invalid multipart ETag data.')
        }
      })
  
      const config = b2Config()
      const client = b2Client()
  
      let head
  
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
        // Recover if B2 completed the object but the
        // HTTP response was interrupted.
        try {
          head = await client.send(
            new HeadObjectCommand({
              Bucket: config.bucket,
              Key: upload.object_key,
            })
          )
        } catch {
          throw completionError
        }
  
        if (
          head.Metadata?.['mcqueen-upload-id'] !== uploadId
        ) {
          throw completionError
        }
      }
  
      if (!head) {
        head = await client.send(
          new HeadObjectCommand({
            Bucket: config.bucket,
            Key: upload.object_key,
          })
        )
      }
  
      if (
        head.Metadata?.['mcqueen-upload-id'] !== uploadId
      ) {
        throw new HttpError(
          409,
          'B2 object does not match this upload session.'
        )
      }
  
      const actualBytes = Number(head.ContentLength || 0)
      const expectedBytes = Number(upload.size_bytes)
  
      if (
        !Number.isSafeInteger(actualBytes) ||
        actualBytes !== expectedBytes
      ) {
        throw new HttpError(
          409,
          'Uploaded file size does not match the expected size. Reservation retained for recovery.'
        )
      }
  
      const fileId = upload.target_file_id
  
      const fileRef = db.doc(
        `users/${agent.uid}/files/${fileId}`
      )
  
      const quotaRef = db.doc(
        `users/${agent.uid}/system/storageQuota`
      )
  
      const now = new Date().toISOString()
  
      await db.runTransaction(async transaction => {
        const [freshUpload, quotaSnapshot, fileSnapshot] =
          await Promise.all([
            transaction.get(uploadRef),
            transaction.get(quotaRef),
            transaction.get(fileRef),
          ])
  
        if (!freshUpload.exists) {
          throw new HttpError(404, 'Upload session not found.')
        }
  
        const fresh = freshUpload.data()
  
        if (fresh.status === 'completed') return
  
        if (fresh.status !== 'uploading') {
          throw new HttpError(409, 'Upload is no longer active.')
        }
  
        const oldFile = fileSnapshot.exists
          ? fileSnapshot.data()
          : null
  
        if (
          oldFile &&
          oldFile.source_device_id !== agent.deviceId
        ) {
          throw new HttpError(409, 'Cloud file ownership changed.')
        }
  
        const currentSize = Number(oldFile?.size_bytes || 0)
  
        if (
          currentSize !== Number(fresh.previous_size_bytes || 0)
        ) {
          throw new HttpError(
            409,
            'Cloud file changed during upload. Retry synchronization.'
          )
        }
  
        const quota = quotaSnapshot.data() || {}
  
        const used = Number(quota.used_bytes || 0)
        const reserved = Number(quota.reserved_bytes || 0)
  
        const reservedForUpload = Number(
          fresh.reserved_bytes || 0
        )
  
        const usedAfter =
          Math.max(0, used - currentSize) + actualBytes
  
        const reservedAfter = Math.max(
          0,
          reserved - reservedForUpload
        )
  
        if (usedAfter + reservedAfter > MAX_BYTES) {
          throw new HttpError(413, 'Storage quota exceeded.')
        }
  
        transaction.set(fileRef, {
          filename: fresh.filename,
          relative_path: fresh.relative_path,
          size_bytes: actualBytes,
          mime_type:
            fresh.content_type || 'application/octet-stream',
          cloud_object_key: fresh.object_key,
          storage_provider: 'backblaze-b2',
          source_device_id: agent.deviceId,
          created_at: oldFile?.created_at || now,
          updated_at: now,
        })
  
        transaction.set(quotaRef, {
          used_bytes: usedAfter,
          reserved_bytes: reservedAfter,
          limit_bytes: MAX_BYTES,
          updated_at: now,
        }, { merge: true })
  
        transaction.update(uploadRef, {
          status: 'completed',
          completed_at: now,
        })
      })
  
      res.setHeader('Cache-Control', 'no-store')
  
      return res.status(200).json({
        ok: true,
        fileId,
        uploadedBytes: actualBytes,
      })
  
    } catch (error) {
      return sendError(res, error)
    }
  }