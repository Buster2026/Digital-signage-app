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
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  if (!url || !serviceKey) return jsonResponse({ error: 'Player service is not configured.' }, 500)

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
  const token = typeof body.token === 'string' ? body.token : ''
  const code = typeof body.code === 'string' ? body.code.trim().toUpperCase() : ''
  if (!token && !/^[A-HJ-NP-Z2-9]{8}$/.test(code)) return jsonResponse({ status: 'invalid' }, 400)

  const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } })
  const deviceQuery = token
    ? admin.from('devices').select('id,status,playlist_id,current_media_id,player_token,pairing_expires_at,playback_state,playback_command,playback_command_id').eq('player_token', token).eq('status', 'paired')
    : admin.from('devices').select('id,status,playlist_id,current_media_id,player_token,pairing_expires_at,playback_state,playback_command,playback_command_id').eq('pairing_code', code)
  const { data: device, error: deviceError } = await deviceQuery.maybeSingle()
  if (deviceError) {
    console.error('Could not read player pairing state:', deviceError.message)
    return jsonResponse({ error: 'Could not read player state.' }, 500)
  }
  if (!device) return jsonResponse({ status: token ? 'invalid' : 'expired' }, token ? 401 : 200)

  if (!token && device.pairing_expires_at && new Date(device.pairing_expires_at).getTime() <= Date.now()) {
    return jsonResponse({ status: 'expired' })
  }
  if (device.status === 'pending') return jsonResponse({ status: 'pending' })
  if (!device.player_token) return jsonResponse({ status: 'invalid' }, 401)

  let items: Record<string, unknown>[] = []
  let mediaIds: string[] = []
  if (device.playlist_id) {
    const { data: playlistItems, error: itemsError } = await admin.from('playlist_items')
      .select('media_id,position')
      .eq('playlist_id', device.playlist_id)
      .order('position')
    if (itemsError) {
      console.error('Could not read playlist items:', itemsError.message)
      return jsonResponse({ error: 'Could not load the published playlist.' }, 500)
    }

    mediaIds = (playlistItems ?? []).map((item) => item.media_id)
    if (mediaIds.length) {
      const { data: media, error: mediaError } = await admin.from('media_assets')
        .select('id,title,type,source_url,duration_seconds')
        .in('id', mediaIds)
      if (mediaError) {
        console.error('Could not read playlist media:', mediaError.message)
        return jsonResponse({ error: 'Could not load the published playlist.' }, 500)
      }
      const mediaById = new Map((media ?? []).map((item) => [item.id, item]))
      items = (playlistItems ?? []).flatMap((item) => {
        const asset = mediaById.get(item.media_id)
        return asset ? [{
          id: asset.id,
          title: asset.title,
          type: asset.type,
          source_url: asset.source_url,
          duration_seconds: asset.duration_seconds,
          position: item.position,
        }] : []
      })
    }
  }

  const requestedMediaId = body.current_media_id
  const currentMediaId = Object.hasOwn(body, 'current_media_id')
    ? typeof requestedMediaId === 'string' && mediaIds.includes(requestedMediaId) ? requestedMediaId : null
    : device.current_media_id
  const { error: heartbeatError } = await admin.from('devices')
    .update({ last_seen_at: new Date().toISOString(), current_media_id: currentMediaId })
    .eq('id', device.id)
  if (heartbeatError) {
    console.error('Could not update player heartbeat:', heartbeatError.message)
    return jsonResponse({ error: 'Could not update player heartbeat.' }, 500)
  }

  return jsonResponse({
    status: 'paired',
    device_id: device.id,
    token: token ? undefined : device.player_token,
    playback_state: device.playback_state,
    playback_command: device.playback_command,
    playback_command_id: device.playback_command_id,
    current_media_id: currentMediaId,
    items,
  })
})
