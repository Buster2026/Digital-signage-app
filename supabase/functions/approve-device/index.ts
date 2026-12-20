import { createClient } from 'npm:@supabase/supabase-js@2'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (request.method !== 'POST') return jsonResponse({ error: 'Method not allowed.' }, 405)

  const url = Deno.env.get('SUPABASE_URL')
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY')
  const authorization = request.headers.get('Authorization')
  if (!url || !anonKey) return jsonResponse({ error: 'Pairing service is not configured.' }, 500)
  if (!authorization?.startsWith('Bearer ')) return jsonResponse({ error: 'Sign in to pair a screen.' }, 401)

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
  const code = typeof body.code === 'string' ? body.code.trim().toUpperCase() : ''
  const name = typeof body.name === 'string' ? body.name.trim().slice(0, 120) : ''
  const location = typeof body.location === 'string' ? body.location.trim().slice(0, 80) || 'Unassigned' : 'Unassigned'
  const workspaceId = typeof body.workspace_id === 'string' ? body.workspace_id : ''
  if (!/^[A-HJ-NP-Z2-9]{8}$/.test(code)) return jsonResponse({ error: 'Enter the eight-character code shown on the player.' }, 400)
  if (!name) return jsonResponse({ error: 'Give this screen a name.' }, 400)
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(workspaceId)) {
    return jsonResponse({ error: 'Choose a valid workspace before pairing a screen.' }, 400)
  }

  const userClient = createClient(url, anonKey, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const { data, error } = await userClient.rpc('approve_device', {
    p_code: code,
    p_name: name,
    p_workspace_id: workspaceId,
    p_location: location,
  })

  if (error) {
    console.error('Could not approve pairing request:', error.message)
    return jsonResponse({ error: error.message }, error.code === '42501' ? 401 : 400)
  }
  const device = Array.isArray(data) ? data[0] : data
  if (!device) return jsonResponse({ error: 'Could not pair this screen. Please try again.' }, 404)
  return jsonResponse(device)
})
