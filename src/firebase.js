
import { getApp, getApps, initializeApp } from 'firebase/app'
import { getAuth } from 'firebase/auth'
import { getFirestore } from 'firebase/firestore'
import { getAnalytics, isSupported } from 'firebase/analytics'

// McqueenLink Firebase configuration
const firebaseConfig = {
  apiKey: "AIzaSyBSPBsZUpVeKjUro43qvdB8RVX2dBEp6WM",
  authDomain: "mcqueenlink-62a67.firebaseapp.com",
  projectId: "mcqueenlink-62a67",
  storageBucket: "mcqueenlink-62a67.firebasestorage.app",
  messagingSenderId: "720680861667",
  appId: "1:720680861667:web:b2f5e0080eb170146a2ad6",
  measurementId: "G-G221FFD7PR"
}

// Initialize Firebase
export const configured = Boolean(
  firebaseConfig.apiKey && firebaseConfig.projectId
)

export const app = getApps().length
  ? getApp()
  : initializeApp(firebaseConfig)

// Firebase Authentication
export const auth = getAuth(app)

// Cloud Firestore
export const db = getFirestore(app)

// Optional Firebase Analytics
export const analyticsReady =
  typeof window !== 'undefined'
    ? isSupported()
        .then((supported) => supported ? getAnalytics(app) : null)
        .catch(() => null)
    : Promise.resolve(null)
