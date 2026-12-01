import { readFileSync } from 'node:fs'
import { PutBucketCorsCommand, S3Client } from '@aws-sdk/client-s3'

// Load local .env.b2 without adding a dotenv dependency.
try {
  const contents = readFileSync('.env.b2', 'utf8')
  for (const line of contents.split(/\r?\n/)) {
    const match = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line)
    if (match && !process.env[match[1]]) {
      process.env[match[1]] = match[2].replace(/^['"]|['"]$/g, '')
    }
  }
} catch {
  console.error('Create .env.b2 from .env.b2.example first.')
  process.exit(1)
}

const {
  B2_ENDPOINT,
  B2_REGION,
  B2_BUCKET,
  B2_CORS_SETUP_KEY_ID,
  B2_CORS_SETUP_APPLICATION_KEY,
  B2_CORS_ORIGINS,
} = process.env

if (![B2_ENDPOINT, B2_REGION, B2_BUCKET, B2_CORS_SETUP_KEY_ID,
  B2_CORS_SETUP_APPLICATION_KEY, B2_CORS_ORIGINS].every(Boolean)) {
  console.error('Missing B2 settings in local .env.b2.')
  process.exit(1)
}

const origins = B2_CORS_ORIGINS.split(',').map(value => value.trim()).filter(Boolean)
if (!origins.length || origins.some(origin =>
  !/^https:\/\/[^/]+$/.test(origin) &&
  !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)
)) {
  console.error('Use exact HTTPS origins, plus localhost origins for development. Do not add URL paths.')
  process.exit(1)
}

const client = new S3Client({
  endpoint: B2_ENDPOINT,
  region: B2_REGION,
  forcePathStyle: true,
  credentials: {
    accessKeyId: B2_CORS_SETUP_KEY_ID,
    secretAccessKey: B2_CORS_SETUP_APPLICATION_KEY,
  },
})

await client.send(new PutBucketCorsCommand({
  Bucket: B2_BUCKET,
  CORSConfiguration: {
    CORSRules: [{
      AllowedOrigins: origins,
      AllowedMethods: ['PUT', 'GET', 'HEAD'],
      AllowedHeaders: ['*'],
      ExposeHeaders: ['ETag'],
      MaxAgeSeconds: 3600,
    }],
  },
}))

console.log(`B2 bucket CORS configured for: ${origins.join(', ')}`)
console.log('IMPORTANT: revoke the temporary writeBuckets key in Backblaze Application Keys now.')
