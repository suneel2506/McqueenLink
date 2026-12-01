import {
    AbortMultipartUploadCommand,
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
  
      const { uploadId } = req.body || {}
  
      if (
        typeof uploadId !== 'string' ||
        !/^[a-f0-9-]{36}$/i.test(uploadId)
      ) {
        throw new HttpError(400, 'Invalid upload ID.')
      }
  
      const db = adminDb()
  
      const uploadRef = db.doc(
        `users/${agent.uid}/uploads/${uploadId}`
      )
  
      const snapshot = await uploadRef.get()
  
      if (!snapshot.exists) {
        return res.status(200).json({ ok: true })
      }
  
      const upload = snapshot.data()
  
      if (
        upload.source !== 'mcqueen-agent' ||
        upload.source_device_id !== agent.deviceId
      ) {
        throw new HttpError(403, 'Upload does not belong to Mcqueen.')
      }
  
      if (upload.status === 'completed') {
        return res.status(200).json({
          ok: true,
          alreadyCompleted: true,
        })
      }
  
      if (['aborted', 'failed'].includes(upload.status)) {
        return res.status(200).json({ ok: true })
      }
  
      if (upload.b2_upload_id && upload.object_key) {
        const config = b2Config()
        const client = b2Client()
  
        try {
          await client.send(
            new AbortMultipartUploadCommand({
              Bucket: config.bucket,
              Key: upload.object_key,
              UploadId: upload.b2_upload_id,
            })
          )
        } catch (error) {
          // Do not release quota if the object was actually
          // completed. Let the client retry completion.
          try {
            const head = await client.send(
              new HeadObjectCommand({
                Bucket: config.bucket,
                Key: upload.object_key,
              })
            )
  
            if (
              head.Metadata?.['mcqueen-upload-id'] === uploadId
            ) {
              throw new HttpError(
                409,
                'Object may already be completed. Retry upload-complete.'
              )
            }
          } catch (headError) {
            if (headError.status === 409) throw headError
          }
  
          if (
            error.name !== 'NoSuchUpload' &&
            error.Code !== 'NoSuchUpload'
          ) {
            throw error
          }
        }
      }
  
      const quotaRef = db.doc(
        `users/${agent.uid}/system/storageQuota`
      )
  
      await db.runTransaction(async transaction => {
        const [freshUpload, quotaSnapshot] =
          await Promise.all([
            transaction.get(uploadRef),
            transaction.get(quotaRef),
          ])
  
        if (!freshUpload.exists) return
  
        const fresh = freshUpload.data()
  
        if (fresh.status === 'completed') return
  
        if (['aborted', 'failed'].includes(fresh.status)) return
  
        const quota = quotaSnapshot.data() || {}
  
        transaction.set(quotaRef, {
          used_bytes: Number(quota.used_bytes || 0),
          reserved_bytes: Math.max(
            0,
            Number(quota.reserved_bytes || 0) -
              Number(fresh.reserved_bytes || 0)
          ),
          limit_bytes: MAX_BYTES,
          updated_at: new Date().toISOString(),
        }, { merge: true })
  
        transaction.update(uploadRef, {
          status: 'aborted',
          aborted_at: new Date().toISOString(),
        })
      })
  
      return res.status(200).json({ ok: true })
  
    } catch (error) {
      return sendError(res, error)
    }
  }