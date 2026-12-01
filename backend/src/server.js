import dotenv from 'dotenv'
import { fileURLToPath } from 'node:url'
import { createServer } from './serverApp.js'

dotenv.config({ path: fileURLToPath(new URL('../.env', import.meta.url)) })

const missing = ['SUPABASE_URL']
  .filter((name) => !process.env[name])
const supabaseSecretKey = process.env.SUPABASE_SECRET_KEY || ''
if (!supabaseSecretKey) {
  missing.push('SUPABASE_SECRET_KEY')
}
if (supabaseSecretKey &&
  (supabaseSecretKey.startsWith('sb_publishable_') ||
   supabaseSecretKey.includes('replace-with'))) {
  missing.push('SUPABASE_SECRET_KEY must be a server-only secret key')
}
if (!process.env.FASTAPI_AUTH_TOKEN && !process.env.INFERENCE_API_TOKEN) {
  missing.push('FASTAPI_AUTH_TOKEN (or INFERENCE_API_TOKEN)')
}

if (missing.length) {
  console.error(`Missing required backend environment variables: ${missing.join(', ')}`)
  process.exitCode = 1
} else {
  const port = Number(process.env.PORT || 3001)
  const app = createServer()
  app.listen(port, () => console.info(`IDShield API listening on port ${port}`))
}
