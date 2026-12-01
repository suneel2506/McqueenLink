
import { cert, getApps, initializeApp } from 'firebase-admin/app'
import { getAuth } from 'firebase-admin/auth'
import { getFirestore } from 'firebase-admin/firestore'

function adminApp() {
  const existing = getApps().find(
    item => item.name === 'mcqueenlink-server'
  )

  if (existing) return existing

  const projectId =
    process.env.FIREBASE_PROJECT_ID || 'mcqueenlink-62a67'

  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL

  const privateKey = process.env.FIREBASE_PRIVATE_KEY
    ?.replace(/\\n/g, '\n')

  if (!clientEmail || !privateKey) {
    throw new Error(
      'Firebase Admin credentials are missing. Configure FIREBASE_CLIENT_EMAIL and FIREBASE_PRIVATE_KEY.'
    )
  }

  return initializeApp({
    credential: cert({
      projectId,
      clientEmail,
      privateKey,
    }),
    projectId,
  }, 'mcqueenlink-server')
}

export function adminAuth() {
  return getAuth(adminApp())
}

export function adminDb() {
  return getFirestore(adminApp())
}
