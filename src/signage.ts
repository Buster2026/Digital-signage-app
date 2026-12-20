export type MediaType = 'image' | 'video' | 'audio' | 'youtube' | 'slides'

export interface MediaAsset {
  id: string
  name: string
  type: MediaType
  url: string
  duration: number
  createdAt: string
}

export interface Playlist {
  id: string
  name: string
  assetIds: string[]
}

export type PlaybackState = 'playing' | 'paused' | 'black'
export type PlaybackCommand = 'play' | 'pause' | 'next' | 'previous' | 'black'

export interface ScreenDevice {
  id: string
  name: string
  location: string
  status: 'online' | 'offline' | 'pending'
  lastSeenAt: string | null
  playlistId: string | null
  currentMediaId: string | null
  playbackState: PlaybackState
  playbackCommand: PlaybackCommand | null
  playbackCommandId: string | null
}

export interface SignageTemplate {
  id: string
  title: string
  category: string
  message: string
  theme: 'template-peach' | 'template-blue' | 'template-green' | 'template-lilac'
  createdAt: string
}

export interface DashboardData {
  assets: MediaAsset[]
  playlists: Playlist[]
  devices: ScreenDevice[]
  templates: SignageTemplate[]
}

export const DEMO_DATA_KEY = 'luma-signage-demo-v1'
const DEMO_KEY = DEMO_DATA_KEY
export const DEMO_PAIRING_KEY = 'luma-signage-demo-pairing-v1'
export const PAIRING_CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'

export interface DemoPairingRequest {
  code: string
  createdAt: string
  status: 'pending' | 'paired'
  deviceId?: string
  deviceName?: string
}

const starterData: DashboardData = {
  assets: [
    {
      id: 'welcome-image',
      name: 'Welcome to the lobby',
      type: 'image',
      url: 'https://images.unsplash.com/photo-1497366754035-f200968a6e72?auto=format&fit=crop&w=1600&q=85',
      duration: 12,
      createdAt: new Date().toISOString(),
    },
    {
      id: 'brand-video',
      name: 'Brand film',
      type: 'youtube',
      url: 'https://www.youtube.com/watch?v=ScMzIvxBSi4',
      duration: 20,
      createdAt: new Date().toISOString(),
    },
    {
      id: 'today-slides',
      name: 'Today at a glance',
      type: 'slides',
      url: 'https://docs.google.com/presentation/d/1/edit',
      duration: 20,
      createdAt: new Date().toISOString(),
    },
  ],
  playlists: [{ id: 'welcome-loop', name: 'Welcome loop', assetIds: ['welcome-image', 'brand-video', 'today-slides'] }],
  devices: [],
  templates: [],
}

export function createId() {
  return crypto.randomUUID()
}

export function readDemoData(): DashboardData {
  try {
    const saved = localStorage.getItem(DEMO_KEY)
    if (!saved) return starterData
    const parsed = JSON.parse(saved) as DashboardData
    if (!Array.isArray(parsed.assets) || !Array.isArray(parsed.playlists) || !Array.isArray(parsed.devices)) {
      return starterData
    }
    return {
      ...parsed,
      devices: parsed.devices.map((device) => ({
        ...device,
        location: device.location || 'Unassigned',
        currentMediaId: device.currentMediaId ?? null,
        playbackState: device.playbackState === 'black' ? 'black' : device.playbackState === 'paused' ? 'paused' : 'playing',
        playbackCommand: device.playbackCommand ?? null,
        playbackCommandId: device.playbackCommandId ?? null,
      })),
      templates: Array.isArray(parsed.templates) ? parsed.templates : [],
    }
  } catch {
    return starterData
  }
}

export function saveDemoData(data: DashboardData) {
  localStorage.setItem(DEMO_KEY, JSON.stringify(data))
}

export function createPairingCode() {
  const random = new Uint8Array(8)
  crypto.getRandomValues(random)
  return Array.from(random, (value) => PAIRING_CODE_ALPHABET[value % PAIRING_CODE_ALPHABET.length]).join('')
}

export function readDemoPairingRequest(): DemoPairingRequest | null {
  try {
    const saved = localStorage.getItem(DEMO_PAIRING_KEY)
    if (!saved) return null
    const request: unknown = JSON.parse(saved)
    if (!request || typeof request !== 'object') return null
    const pairing = request as Partial<DemoPairingRequest>
    if (!/^[A-HJ-NP-Z2-9]{8}$/.test(pairing.code ?? '')) return null
    if (!pairing.createdAt || !Number.isFinite(Date.parse(pairing.createdAt))) return null
    if (pairing.status !== 'pending' && pairing.status !== 'paired') return null
    return pairing as DemoPairingRequest
  } catch {
    return null
  }
}

export function saveDemoPairingRequest(request: DemoPairingRequest) {
  localStorage.setItem(DEMO_PAIRING_KEY, JSON.stringify(request))
}

export function detectMediaType(url: string): MediaType {
  const parsed = new URL(url)
  const path = parsed.pathname.toLowerCase()
  if (parsed.hostname.includes('youtube.com') || parsed.hostname === 'youtu.be') return 'youtube'
  if (parsed.hostname === 'docs.google.com' && path.includes('/presentation/')) return 'slides'
  if (/\.(mp4|webm|mov|m4v)$/.test(path)) return 'video'
  if (/\.(mp3|wav|ogg|m4a|aac)$/.test(path)) return 'audio'
  return 'image'
}

export function toEmbedUrl(asset: MediaAsset): string {
  if (asset.type === 'youtube') {
    const parsed = new URL(asset.url)
    const videoId = parsed.hostname === 'youtu.be'
      ? parsed.pathname.slice(1)
      : parsed.searchParams.get('v') ?? parsed.pathname.split('/').filter(Boolean).at(-1) ?? ''
    return `https://www.youtube-nocookie.com/embed/${encodeURIComponent(videoId)}?autoplay=1&mute=1&controls=0&loop=1&playlist=${encodeURIComponent(videoId)}&rel=0&enablejsapi=1&origin=${encodeURIComponent(window.location.origin)}`
  }
  if (asset.type === 'slides') {
    return asset.url.replace(/\/edit(?:\?.*)?$/, '/embed?start=true&loop=true&delayms=10000')
  }
  return asset.url
}

export function getPlayerUrl() {
  return `${window.location.origin}/player`
}

export function isDeviceOnline(lastSeenAt: string | null) {
  return Boolean(lastSeenAt && Date.now() - new Date(lastSeenAt).getTime() < 90_000)
}
