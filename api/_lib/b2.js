import { S3Client } from '@aws-sdk/client-s3'

let cachedClient

export function b2Config() {
  const config = {
    endpoint: process.env.B2_ENDPOINT,
    region: process.env.B2_REGION,
    bucket: process.env.B2_BUCKET,
    accessKeyId: process.env.B2_KEY_ID,
    secretAccessKey: process.env.B2_APPLICATION_KEY,
  }

  if (Object.values(config).some(value => !value)) {
    throw new Error('Backblaze B2 environment variables are incomplete.')
  }
  if (!/^https:\/\/s3\./.test(config.endpoint)) {
    throw new Error('B2_ENDPOINT must be the exact HTTPS S3 endpoint shown in your Backblaze bucket details.')
  }
  return config
}

export function b2Client() {
  if (cachedClient) return cachedClient
  const config = b2Config()
  cachedClient = new S3Client({
    endpoint: config.endpoint,
    region: config.region,
    forcePathStyle: true,
    credentials: {
      accessKeyId: config.accessKeyId,
      secretAccessKey: config.secretAccessKey,
    },
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
  })
  return cachedClient
}
