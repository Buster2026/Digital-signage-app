import { createClient } from 'npm:@supabase/supabase-js@2'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const alphabet = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}

function createPairingCode() {
  const random = new Uint8Array(8)
  crypto.getRandomValues(random)
  return Array.from(random, (value) => alphabet[value % alphabet.length]).join('')
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (request.method !== 'POST') return jsonResponse({ error: 'Method not allowed.' }, 405)

  const url = Deno.env.get('SUPABASE_URL')
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  if (!url || !serviceKey) return jsonResponse({ error: 'Pairing service is not configured.' }, 500)

  let body: Record<string, unknown>
  try {
    const parsed: unknown = await request.json()
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return jsonResponse({ error: 'Request body must be an object.' }, 400)
    }
    body = parsed as Record<string, unknown>
  } catch {
    return jsonResponse({ error: 'Request body must be valid JSON.' }, 400)
  }
  const requestedName = body.name
  const name = typeof requestedName === 'string' ? requestedName.trim().slice(0, 120) || 'New screen' : 'New screen'

  const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } })
  const { error: cleanupError } = await admin.from('devices').delete()
    .eq('status', 'pending')
    .lt('pairing_expires_at', new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString())
  if (cleanupError) console.warn('Could not clean up expired pairing requests:', cleanupError.message)
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const code = createPairingCode()
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString()
    const { data, error } = await admin.from('devices').insert({
      name,
      pairing_code: code,
      pairing_expires_at: expiresAt,
      status: 'pending',
    }).select('id').single()
    if (!error) return jsonResponse({ id: data.id, code, expires_at: expiresAt })
    if (error.code !== '23505') {
      console.error('Could not create pairing request:', error.message)
      return jsonResponse({ error: 'Could not create a pairing request.' }, 500)
    }
  }

  return jsonResponse({ error: 'Could not generate a unique pairing code. Please try again.' }, 503)
})
