import { GetObjectCommand } from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import { adminDb } from '../_lib/firebaseAdmin.js'
import { b2Client, b2Config } from '../_lib/b2.js'
import { HttpError, methodNotAllowed, requireUser, sendError } from '../_lib/http.js'

export default async function handler(req, res) {
  if (req.method !== 'GET') return methodNotAllowed(res, ['GET'])

  try {
    const user = await requireUser(req)
    const fileId = String(req.query?.id || '')
    if (!/^[a-f0-9-]{36}$/i.test(fileId)) throw new HttpError(400, 'Invalid file ID.')

    const fileSnapshot = await adminDb().doc(`users/${user.uid}/files/${fileId}`).get()
    if (!fileSnapshot.exists || fileSnapshot.data().storage_provider !== 'backblaze-b2') {
      throw new HttpError(404, 'File not found.')
    }

    const file = fileSnapshot.data()
    const config = b2Config()
    const safeName = String(file.filename || 'download').replace(/["\\\r\n]/g, '_')
    const command = new GetObjectCommand({
      Bucket: config.bucket,
      Key: file.cloud_object_key,
      ResponseContentDisposition: `attachment; filename="${safeName}"`,
    })
    const url = await getSignedUrl(b2Client(), command, { expiresIn: 90 })

    res.setHeader('Cache-Control', 'no-store')
    return res.status(200).json({ url, filename: file.filename })
  } catch (error) {
    return sendError(res, error)
  }
}
