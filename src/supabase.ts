import { createClient, type SupabaseClient } from '@supabase/supabase-js'

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY
export const clerkPublishableKey = import.meta.env.VITE_CLERK_PUBLISHABLE_KEY

export const cloudConfigured = Boolean(supabaseUrl && supabaseAnonKey && clerkPublishableKey)
export const supabase = supabaseUrl && supabaseAnonKey ? createClient(supabaseUrl, supabaseAnonKey) : null

export function createClerkSupabaseClient(getToken: () => Promise<string | null>): SupabaseClient {
  if (!supabaseUrl || !supabaseAnonKey) throw new Error('Supabase URL and publishable key are required.')
  return createClient(supabaseUrl, supabaseAnonKey, { accessToken: getToken })
}
