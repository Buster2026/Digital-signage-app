import { useEffect, useRef, useState } from 'react'
import { ArrowUpRight, LoaderCircle, Maximize2, Minimize2, Monitor, Music2, RefreshCw, Sparkles, Tv2 } from 'lucide-react'
import {
  createPairingCode, DEMO_PAIRING_KEY, readDemoData, readDemoPairingRequest, saveDemoData, saveDemoPairingRequest, toEmbedUrl,
  type MediaAsset, type MediaType, type PlaybackState, type ScreenDevice,
} from './signage'
import { cloudConfigured, supabase } from './supabase'
import './App.css'

export default function PlayerApp() {
  const [code, setCode] = useState('')
  const [token, setToken] = useState(() => localStorage.getItem('luma-player-token') ?? '')
  const [assets, setAssets] = useState<MediaAsset[]>([])
  const [index, setIndex] = useState(0)
  const [pairError, setPairError] = useState('')
  const [connected, setConnected] = useState(false)
  const [audioEnabled, setAudioEnabled] = useState(false)
  const [playbackState, setPlaybackState] = useState<PlaybackState>('playing')
  const [reconnecting, setReconnecting] = useState(false)
  const [pairAttempt, setPairAttempt] = useState(0)
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const activeDeviceId = useRef('')
  const lastPlaybackCommandId = useRef<string | null>(null)
  const playbackSyncInitialized = useRef(false)
  const assetCount = useRef(assets.length)
  const current = assets[index % Math.max(assets.length, 1)]
  const currentMediaIdValue = current?.id ?? null
  const currentMediaIdRef = useRef<string | null>(currentMediaIdValue)

  useEffect(() => {
    assetCount.current = assets.length
  }, [assets.length])

  useEffect(() => {
    currentMediaIdRef.current = currentMediaIdValue
    if (cloudConfigured || !connected || !currentMediaIdValue) return
    const demoData = readDemoData()
    const device = demoData.devices.find((item) => item.id === activeDeviceId.current)
    if (!device || device.currentMediaId === currentMediaIdValue) return
    saveDemoData({
      ...demoData,
      devices: demoData.devices.map((item) => item.id === device.id ? { ...item, currentMediaId: currentMediaIdValue } : item),
    })
  }, [connected, currentMediaIdValue])

  function previous() {
    setIndex((currentIndex) => assetCount.current ? (currentIndex - 1 + assetCount.current) % assetCount.current : 0)
  }

  function syncPlayback(deviceId: string, state: PlaybackState, command: ScreenDevice['playbackCommand'], commandId: string | null) {
    if (activeDeviceId.current !== deviceId) {
      activeDeviceId.current = deviceId
      lastPlaybackCommandId.current = null
      playbackSyncInitialized.current = false
    }
    setPlaybackState(state)
    if (!playbackSyncInitialized.current) {
      playbackSyncInitialized.current = true
      lastPlaybackCommandId.current = commandId
      return
    }
    if (!commandId || commandId === lastPlaybackCommandId.current) return
    lastPlaybackCommandId.current = commandId
    if (command === 'next') setIndex((current) => assetCount.current ? (current + 1) % assetCount.current : 0)
    if (command === 'previous') previous()
  }

  useEffect(() => {
    if (cloudConfigured) return
    let active = true

    function syncDemoPairing() {
      if (!active) return
      let request = readDemoPairingRequest()
      if (!request || (request.status === 'pending' && Date.now() - new Date(request.createdAt).getTime() > 10 * 60 * 1000)) {
        request = { code: createPairingCode(), createdAt: new Date().toISOString(), status: 'pending' }
        saveDemoPairingRequest(request)
      }

      if (request.status !== 'paired' || !request.deviceId) {
        setCode(request.code)
        setConnected(false)
        setAssets([])
        return
      }

      const demoData = readDemoData()
      const device = demoData.devices.find((item) => item.id === request.deviceId)
      const playlist = demoData.playlists.find((item) => item.id === device?.playlistId)
      const playlistAssets = playlist?.assetIds
        .map((id) => demoData.assets.find((asset) => asset.id === id))
        .filter((asset): asset is MediaAsset => Boolean(asset)) ?? []
      setCode('')
      setConnected(true)
      if (device) syncPlayback(device.id, device.playbackState, device.playbackCommand, device.playbackCommandId)
      setAssets((current) => current.length === playlistAssets.length && current.every((asset, index) => asset.id === playlistAssets[index]?.id)
        ? current
        : playlistAssets)
    }

    syncDemoPairing()
    const timer = window.setInterval(syncDemoPairing, 1000)
    window.addEventListener('storage', syncDemoPairing)
    return () => {
      active = false
      window.clearInterval(timer)
      window.removeEventListener('storage', syncDemoPairing)
    }
  }, [pairAttempt])

  useEffect(() => {
    if (!cloudConfigured || !supabase) return
    let active = true
    let firstRequest = true
    async function requestPairing() {
      try {
        const { data, error } = await supabase!.functions.invoke('pair-request', { body: { name: `${navigator.userAgent.includes('TV') ? 'TV' : 'New'} screen` } })
        if (error) throw error
        if (active) setCode(data.code)
      } catch (error) {
        if (active) setPairError(`Unable to start pairing: ${(error as Error).message}`)
      }
    }
    async function sync() {
      try {
        const { data, error } = await supabase!.functions.invoke('device-content', { body: token ? { token, current_media_id: currentMediaIdRef.current } : { code } })
        if (error) throw error
        if (!active) return
        if (data.status === 'expired' && !token) {
          setPairError('Your code expired. We’re requesting a new one.')
          setCode('')
          return
        }
        if (data.status === 'paired' && data.token && !token) {
          setPairError('')
          localStorage.setItem('luma-player-token', data.token)
          setToken(data.token)
        }
        if (data.status === 'paired' && typeof data.device_id === 'string') {
          syncPlayback(
            data.device_id,
            data.playback_state === 'black' ? 'black' : data.playback_state === 'paused' ? 'paused' : 'playing',
            data.playback_command,
            typeof data.playback_command_id === 'string' ? data.playback_command_id : null,
          )
        }
        if (Array.isArray(data.items)) {
          const playlistAssets: MediaAsset[] = data.items.map((row: Record<string, unknown>) => ({
            id: String(row.id),
            name: String(row.title),
            type: row.type as MediaType,
            url: String(row.source_url),
            duration: Number(row.duration_seconds ?? 12),
            createdAt: new Date().toISOString(),
          }))
          setAssets((current) => current.length === playlistAssets.length && current.every((asset, index) => {
            const nextAsset = playlistAssets[index]
            return asset.id === nextAsset?.id && asset.url === nextAsset.url && asset.duration === nextAsset.duration
          }) ? current : playlistAssets)
          localStorage.setItem('luma-last-playlist', JSON.stringify(playlistAssets))
        }
        setConnected(data.status === 'paired')
        setReconnecting(false)
      } catch {
        if (!active) return
        setConnected(false)
        setReconnecting(true)
        if (firstRequest) {
          try {
            const cached = JSON.parse(localStorage.getItem('luma-last-playlist') ?? '[]') as MediaAsset[]
            if (cached.length) setAssets(cached)
          } catch {
            localStorage.removeItem('luma-last-playlist')
          }
        }
      } finally {
        firstRequest = false
      }
    }
    if (!token && !code) void requestPairing()
    if (token || code) void sync()
    const timer = window.setInterval(() => {
      if (token || code) void sync()
    }, 5_000)
    return () => { active = false; window.clearInterval(timer) }
  }, [token, code, pairAttempt])

  useEffect(() => {
    if (assets.length < 2) return
    if (playbackState !== 'playing') return
    const asset = assets[index % assets.length]
    if (asset.type === 'video' || asset.type === 'youtube' || asset.type === 'audio') return
    const timer = window.setTimeout(() => setIndex((current) => (current + 1) % assets.length), Math.max(asset.duration, 5) * 1000)
    return () => window.clearTimeout(timer)
  }, [assets, index, playbackState])

  useEffect(() => {
    let wakeLock: WakeLockSentinel | undefined
    if ('wakeLock' in navigator) {
      navigator.wakeLock.request('screen').then((lock) => { wakeLock = lock }).catch(() => undefined)
    }
    return () => { void wakeLock?.release() }
  }, [])

  function next() { setIndex((currentIndex) => assets.length ? (currentIndex + 1) % assets.length : 0) }
  if (!cloudConfigured) {
    return <div className={`player-shell ${playbackState === 'black' ? 'player-screen-black' : ''}`}><div className="player-top"><span className="player-brand"><span className="brand-mark"><Sparkles size={16} /></span> luma<span>screen</span></span><span className={`player-demo ${connected ? 'player-connected' : ''}`}><i /> {connected ? 'PAIRED · LOCAL DEMO' : 'PAIRING CODE'}</span><div className="player-top-actions"><FullscreenButton /><a className="player-exit" href="/">Open dashboard <ArrowUpRight size={14} /></a></div></div><div className="player-stage">{current ? <PlayerMedia asset={current} onEnded={next} audioEnabled={audioEnabled} playbackState={playbackState === 'playing' ? 'playing' : 'paused'} onAudioElement={(element) => { audioRef.current = element }} /> : code ? <PairCodeScreen code={code} localDemo /> : <div className="player-wait"><div className="player-wait-icon"><Monitor size={27} /></div><h1>Screen paired.</h1><p>Choose a playlist for this screen from the dashboard.</p><button className="button button-light" onClick={() => { localStorage.removeItem(DEMO_PAIRING_KEY); setPairAttempt((attempt) => attempt + 1) }}>Get a new pairing code <RefreshCw size={14} /></button></div>}</div><div className="player-footer"><span><span className={`status-dot ${connected ? 'online' : 'offline'}`} /> {connected ? 'Paired in this browser' : 'Local demo · same browser only'}</span><span>{current ? `${String(index + 1).padStart(2, '0')} / ${String(assets.length).padStart(2, '0')}` : connected ? 'Waiting for a published playlist' : 'Enter this code in the dashboard'}</span>{current && playbackState === 'paused' && <span>Playback paused</span>}{current && <button onClick={() => { setAudioEnabled(true); void audioRef.current?.play().catch(() => undefined) }}>Enable audio</button>}</div></div>
  }

  return <div className={`player-shell ${playbackState === 'black' ? 'player-screen-black' : ''}`}><div className="player-top"><span className="player-brand"><span className="brand-mark"><Sparkles size={16} /></span> luma<span>screen</span></span><span className={`player-demo ${connected ? 'player-connected' : ''}`}><i /> {connected ? 'CONNECTED' : reconnecting ? 'RECONNECTING' : 'PAIRING PLAYER'}</span><div className="player-top-actions"><FullscreenButton /><button className="player-exit" onClick={() => { localStorage.removeItem('luma-player-token'); localStorage.removeItem('luma-last-playlist'); setToken(''); setAssets([]); setCode('') }}>Reset player <RefreshCw size={13} /></button></div></div><div className="player-stage">
    {current ? <PlayerMedia asset={current} onEnded={next} audioEnabled={audioEnabled} playbackState={playbackState === 'playing' ? 'playing' : 'paused'} onAudioElement={(element) => { audioRef.current = element }} /> : code ? <PairCodeScreen code={code} /> : <div className="player-wait"><div className="player-wait-icon"><LoaderCircle className="spin" size={26} /></div><h1>{pairError ? 'We hit a small snag.' : 'Your screen is ready.'}</h1><p>{pairError || 'Your screen is paired. Choose a playlist in your dashboard to start playing.'}</p>{pairError && <button className="button button-light" onClick={() => { setPairError(''); setCode(''); setReconnecting(false); setPairAttempt((attempt) => attempt + 1) }}>Try again <RefreshCw size={14} /></button>}</div>}
  </div><div className="player-footer"><span><span className={`status-dot ${connected ? 'online' : 'offline'}`} /> {connected ? 'Connected to your workspace' : reconnecting ? 'Playing the last synced playlist' : 'Waiting for your playlist'}</span><span>{current ? `${String(index + 1).padStart(2, '0')} / ${String(assets.length).padStart(2, '0')}` : 'Pair once, publish from anywhere'}</span>{current && playbackState === 'paused' && <span>Playback paused</span>}{current && <button onClick={() => { setAudioEnabled(true); void audioRef.current?.play().catch(() => undefined) }}>Enable audio</button>}</div></div>
}

function PlayerMedia({ asset, onEnded, audioEnabled, playbackState, onAudioElement }: { asset: MediaAsset; onEnded: () => void; audioEnabled: boolean; playbackState: 'playing' | 'paused'; onAudioElement: (element: HTMLAudioElement | null) => void }) {
  const mediaRef = useRef<HTMLVideoElement | HTMLAudioElement | null>(null)
  const iframeRef = useRef<HTMLIFrameElement | null>(null)
  useEffect(() => {
    if (asset.type === 'video' || asset.type === 'audio') {
      if (playbackState === 'paused') mediaRef.current?.pause()
      else void mediaRef.current?.play().catch(() => undefined)
    }
    if (asset.type === 'youtube') {
      iframeRef.current?.contentWindow?.postMessage(JSON.stringify({
        event: 'command',
        func: playbackState === 'paused' ? 'pauseVideo' : 'playVideo',
        args: [],
      }), 'https://www.youtube-nocookie.com')
    }
  }, [asset.id, asset.type, playbackState])

  function sendYoutubePlayback() {
    if (asset.type !== 'youtube') return
    iframeRef.current?.contentWindow?.postMessage(JSON.stringify({
      event: 'command',
      func: playbackState === 'paused' ? 'pauseVideo' : 'playVideo',
      args: [],
    }), 'https://www.youtube-nocookie.com')
  }

  if (asset.type === 'image') return <div className="player-image" style={{ backgroundImage: `url("${asset.url}")` }} aria-label={asset.name}><span>{asset.name}</span></div>
  if (asset.type === 'youtube' || asset.type === 'slides') return <iframe ref={iframeRef} className="player-iframe" src={asset.type === 'slides' && playbackState === 'paused' ? toEmbedUrl(asset).replace('start=true&loop=true', 'start=false&loop=false') : toEmbedUrl(asset)} title={asset.name} allow="autoplay; encrypted-media; fullscreen" allowFullScreen onLoad={sendYoutubePlayback} />
  if (asset.type === 'video') return <video ref={(element) => { mediaRef.current = element }} className="player-video" src={asset.url} autoPlay muted={!audioEnabled} playsInline onEnded={onEnded} />
  return <div className="player-audio"><div className="audio-cover"><Music2 size={44} /></div><span className="eyebrow">NOW PLAYING</span><h2>{asset.name}</h2><audio ref={(element) => { mediaRef.current = element; onAudioElement(element) }} src={asset.url} autoPlay={audioEnabled && playbackState === 'playing'} controls onEnded={onEnded} /></div>
}

function PairCodeScreen({ code, localDemo = false }: { code: string; localDemo?: boolean }) {
  return <div className="pair-screen"><div className="pair-screen-icon"><Tv2 size={25} /></div><span className="eyebrow">PAIR THIS TV</span><h1>One little code.<br /><em>One big screen.</em></h1><p>On your computer or phone, open LumaScreen, choose <strong>Pair a screen</strong>, and enter this code.</p><div className="pair-code">{code.split('').map((character, characterIndex) => <span key={characterIndex}>{character}</span>)}</div><small>{localDemo ? 'Demo code · works in another tab in this browser only.' : 'This code expires in 10 minutes.'}</small></div>
}

function FullscreenButton() {
  const [fullscreen, setFullscreen] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    function updateFullscreen() {
      setFullscreen(Boolean(document.fullscreenElement))
    }
    document.addEventListener('fullscreenchange', updateFullscreen)
    return () => document.removeEventListener('fullscreenchange', updateFullscreen)
  }, [])

  async function toggleFullscreen() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen()
      else await document.documentElement.requestFullscreen()
      setError('')
    } catch {
      setError('Use the TV browser menu to enter fullscreen.')
    }
  }

  return <span className="fullscreen-action">
    <button className="player-fullscreen" aria-label={fullscreen ? 'Exit fullscreen' : 'Enter fullscreen'} title={fullscreen ? 'Exit fullscreen' : 'Enter fullscreen'} onClick={toggleFullscreen}>
      {fullscreen ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
      <span>{fullscreen ? 'Exit fullscreen' : 'Fullscreen'}</span>
    </button>
    {error && <span className="fullscreen-error" role="status">{error}</span>}
  </span>
}
