
import startHandler from './_upload-start.js'
import completeHandler from './_upload-complete.js'
import abortHandler from './_upload-abort.js'

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return res.status(405).json({
      ok: false,
      error: 'Method not allowed.',
    })
  }

  const action = String(
    req.query?.action || ''
  ).trim().toLowerCase()

  switch (action) {
    case 'start':
      return startHandler(req, res)

    case 'complete':
      return completeHandler(req, res)

    case 'abort':
      return abortHandler(req, res)

    default:
      return res.status(400).json({
        ok: false,
        error: 'Invalid upload action.',
      })
  }
}
