import { createClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL?.trim()
const key = import.meta.env.VITE_SUPABASE_ANON_KEY?.trim()

export const configured = Boolean(
  url && key &&
  !url.includes('YOUR-PROJECT') &&
  !key.includes('YOUR-PUBLISHABLE') &&
  /^https:\/\//.test(url)
)

// Never put a Supabase service_role key here. All browser queries are protected by RLS.
export const supabase = configured ? createClient(url, key, {
  auth: { autoRefreshToken: true, persistSession: true, detectSessionInUrl: true },
}) : null
