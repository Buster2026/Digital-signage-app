import { useCallback, useEffect, useMemo, useRef, useState, type Dispatch, type FormEvent, type SetStateAction } from 'react'
import {
  ArrowRight, ArrowUpRight, AudioLines, Bell, Check, ChevronDown, CircleHelp, Clapperboard,
  Cloud, FileImage, Film, Grid2X2, LayoutTemplate, Link2, LoaderCircle, LogOut, Monitor,
  MapPin, MoreHorizontal, Moon, Music2, Pause, Play, Plus, Radio, RefreshCw, Search, ShieldCheck, Sparkles,
  Maximize2, Minimize2, SkipBack, SkipForward, Sun, Trash2, Tv2, Unlink, Upload, Users, X,
} from 'lucide-react'
import type { SupabaseClient, User } from '@supabase/supabase-js'
import Cropper, { type Area } from 'react-easy-crop'
import {
  createId, createPairingCode, detectMediaType, DEMO_DATA_KEY, DEMO_PAIRING_KEY, getPlayerUrl, isDeviceOnline,
  readDemoData, readDemoPairingRequest, saveDemoData, saveDemoPairingRequest, toEmbedUrl,
  type DashboardData, type MediaAsset, type MediaType, type PlaybackCommand, type PlaybackState, type Playlist, type ScreenDevice,
  type SignageTemplate,
} from './signage'
import { cloudConfigured, supabase } from './supabase'
import './App.css'

type ViewName = 'overview' | 'library' | 'playlists' | 'screens' | 'templates'
type Notice = { tone: 'success' | 'error' | 'info'; text: string }
type Workspace = { id: string; name: string; role: 'owner' | 'admin' | 'member'; createdAt: string }
type WorkspaceMember = { userId: string; email: string; role: Workspace['role'] }
type WorkspaceInvite = { id: string; email: string; createdAt: string; expiresAt: string }

const emptyData: DashboardData = { assets: [], playlists: [], devices: [], templates: [] }
const TODAY_LABEL = new Intl.DateTimeFormat('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }).format(new Date()).toUpperCase()
const sections: { id: ViewName; label: string; icon: typeof Grid2X2 }[] = [
  { id: 'overview', label: 'Overview', icon: Grid2X2 },
  { id: 'library', label: 'Content library', icon: Clapperboard },
  { id: 'playlists', label: 'Playlists', icon: LayoutTemplate },
  { id: 'screens', label: 'Screens', icon: Monitor },
  { id: 'templates', label: 'Templates', icon: Sparkles },
]

function App() {
  if (window.location.pathname.startsWith('/player')) return <PlayerApp />
  if (!cloudConfigured || !supabase) return <DashboardApp authLoaded userId={null} userEmail={null} supabaseClient={null} onSignOut={async () => undefined} />
  return <SupabaseDashboard client={supabase} />
}

function SupabaseDashboard({ client }: { client: SupabaseClient }) {
  const [authLoaded, setAuthLoaded] = useState(false)
  const [user, setUser] = useState<User | null>(null)

  useEffect(() => {
    const { data: { subscription } } = client.auth.onAuthStateChange((_event, session) => {
      setUser(session?.user ?? null)
      setAuthLoaded(true)
    })
    return () => subscription.unsubscribe()
  }, [client])

  const signOut = useCallback(async () => {
    const { error } = await client.auth.signOut()
    if (error) throw error
  }, [client])

  return <DashboardApp
    key={user?.id ?? 'signed-out'}
    authLoaded={authLoaded}
    userId={user?.id ?? null}
    userEmail={user?.email ?? null}
    supabaseClient={client}
    onSignOut={signOut}
  />
}

function DashboardApp({ authLoaded, userId, userEmail, supabaseClient, onSignOut }: {
  authLoaded: boolean
  userId: string | null
  userEmail: string | null
  supabaseClient: SupabaseClient | null
  onSignOut: () => Promise<void>
}) {
  const [view, setView] = useState<ViewName>('overview')
  const [workspaces, setWorkspaces] = useState<Workspace[]>([])
  const [activeWorkspaceId, setActiveWorkspaceId] = useState<string | null>(null)
  const [workspacesLoaded, setWorkspacesLoaded] = useState(!cloudConfigured)
  const [workspaceError, setWorkspaceError] = useState('')
  const [workspaceRetry, setWorkspaceRetry] = useState(0)
  const [workspaceMembers, setWorkspaceMembers] = useState<WorkspaceMember[]>([])
  const [workspaceInvites, setWorkspaceInvites] = useState<WorkspaceInvite[]>([])
  const [workspaceDetailsRefresh, setWorkspaceDetailsRefresh] = useState(0)
  const [inviteUrl, setInviteUrl] = useState('')
  const [dataState, setDataState] = useState<{ ownerId: string | null; workspaceId: string | null; value: DashboardData }>(() => ({
    ownerId: userId,
    workspaceId: null,
    value: cloudConfigured ? emptyData : readDemoData(),
  }))
  const data = cloudConfigured && (dataState.ownerId !== userId || dataState.workspaceId !== activeWorkspaceId) ? emptyData : dataState.value
  const setData = useCallback<Dispatch<SetStateAction<DashboardData>>>((action) => {
    setDataState((current) => {
      const currentValue = cloudConfigured && (current.ownerId !== userId || current.workspaceId !== activeWorkspaceId) ? emptyData : current.value
      return { ownerId: userId, workspaceId: activeWorkspaceId, value: typeof action === 'function' ? action(currentValue) : action }
    })
  }, [activeWorkspaceId, userId])
  const [notice, setNotice] = useState<Notice | null>(null)
  const [modal, setModal] = useState<'content' | 'playlist' | 'pair' | 'template' | 'move' | 'workspace' | null>(null)
  const [busy, setBusy] = useState(false)
  const [search, setSearch] = useState('')
  const [playlistPreset, setPlaylistPreset] = useState('')
  const [editingPlaylist, setEditingPlaylist] = useState<Playlist | null>(null)
  const [editingTemplate, setEditingTemplate] = useState<SignageTemplate | null>(null)
  const [movingDevice, setMovingDevice] = useState<ScreenDevice | null>(null)
  const userIdRef = useRef(userId)
  const processedInviteToken = useRef<string | null>(null)

  useEffect(() => {
    userIdRef.current = userId
  }, [userId])

  function openPlaylist(preset = '', playlist: Playlist | null = null) {
    setPlaylistPreset(preset)
    setEditingPlaylist(playlist)
    setModal('playlist')
  }

  function openMove(device: ScreenDevice) {
    setMovingDevice(device)
    setModal('move')
  }

  function openTemplate(template: SignageTemplate | null = null) {
    setEditingTemplate(template)
    setModal('template')
  }

  const notify = useCallback((tone: Notice['tone'], text: string) => {
    setNotice({ tone, text })
    window.setTimeout(() => setNotice(null), 4200)
  }, [])

  const activeWorkspace = workspaces.find((workspace) => workspace.id === activeWorkspaceId) ?? null

  useEffect(() => {
    if (!cloudConfigured) return
    if (!authLoaded || !userId || !supabaseClient) return

    let active = true
    async function loadWorkspaces() {
      setWorkspaceError('')
      let invitationWorkspaceId: string | null = null
      try {
        const token = new URLSearchParams(window.location.search).get('invite')
        if (token && processedInviteToken.current !== token) {
          processedInviteToken.current = token
          try {
            const { data: acceptedInvite, error: inviteError } = await supabaseClient!.rpc('accept_workspace_invite', { p_token: token })
            if (inviteError) throw inviteError
            invitationWorkspaceId = acceptedInvite?.workspace_id ?? null
            window.history.replaceState(null, '', window.location.pathname)
            notify('success', `You joined ${acceptedInvite?.workspace_name ?? 'the workspace'}.`)
          } catch (error) {
            processedInviteToken.current = null
            notify('error', `Could not accept workspace invitation: ${(error as Error).message}`)
          }
        }

        const { data: membershipRows, error: membershipError } = await supabaseClient!.from('workspace_members')
          .select('workspace_id,role')
          .eq('user_id', userId)
        if (membershipError) throw membershipError
        let memberships = membershipRows ?? []
        if (memberships.length === 0) {
          const { data: createdWorkspace, error: createError } = await supabaseClient!.rpc('create_workspace', {
            p_name: `${userEmail?.split('@')[0] || 'My'} Studio`,
          })
          if (createError) throw createError
          memberships = [{ workspace_id: createdWorkspace.id, role: 'owner' }]
        }

        const workspaceIds = memberships.map((membership) => membership.workspace_id)
        const { data: workspaceRows, error: workspaceQueryError } = await supabaseClient!.from('workspaces')
          .select('id,name,created_at')
          .in('id', workspaceIds)
          .order('created_at')
        if (workspaceQueryError) throw workspaceQueryError
        const availableWorkspaces: Workspace[] = (workspaceRows ?? []).map((workspace) => ({
          id: workspace.id,
          name: workspace.name,
          createdAt: workspace.created_at,
          role: memberships.find((membership) => membership.workspace_id === workspace.id)?.role ?? 'member',
        }))
        if (!active) return
        setWorkspaces(availableWorkspaces)

        const storedWorkspaceId = localStorage.getItem(`luma-active-workspace-${userId}`)
        const selectedWorkspaceId = availableWorkspaces.some((workspace) => workspace.id === invitationWorkspaceId)
          ? invitationWorkspaceId
          : availableWorkspaces.some((workspace) => workspace.id === storedWorkspaceId)
            ? storedWorkspaceId
            : availableWorkspaces[0]?.id ?? null
        setActiveWorkspaceId(selectedWorkspaceId)
        if (selectedWorkspaceId) localStorage.setItem(`luma-active-workspace-${userId}`, selectedWorkspaceId)
      } catch (error) {
        if (!active) return
        setWorkspaceError((error as Error).message)
        notify('error', `Could not load your workspaces: ${(error as Error).message}`)
      } finally {
        if (active) setWorkspacesLoaded(true)
      }
    }
    void loadWorkspaces()
    return () => { active = false }
  }, [authLoaded, notify, supabaseClient, userEmail, userId, workspaceRetry])

  function selectWorkspace(workspaceId: string) {
    if (!workspaces.some((workspace) => workspace.id === workspaceId)) return
    setActiveWorkspaceId(workspaceId)
    if (userId) localStorage.setItem(`luma-active-workspace-${userId}`, workspaceId)
    setWorkspaceMembers([])
    setWorkspaceInvites([])
    setInviteUrl('')
  }

  const reload = useCallback(async (currentUserId: string, currentWorkspaceId = activeWorkspaceId) => {
    if (!cloudConfigured || !supabaseClient || !currentUserId || !currentWorkspaceId) return
    const [assetsResult, playlistsResult, itemsResult, devicesResult, templatesResult] = await Promise.all([
      supabaseClient.from('media_assets').select('id,title,type,source_url,duration_seconds,created_at').eq('workspace_id', currentWorkspaceId).order('created_at', { ascending: false }),
      supabaseClient.from('playlists').select('id,name').eq('workspace_id', currentWorkspaceId).order('created_at', { ascending: false }),
      supabaseClient.from('playlist_items').select('playlist_id,media_id,position').order('position'),
      supabaseClient.from('devices').select('id,name,location,status,last_seen_at,playlist_id,current_media_id,playback_state,playback_command,playback_command_id').eq('workspace_id', currentWorkspaceId).order('created_at', { ascending: false }),
      supabaseClient.from('signage_templates').select('id,title,category,message,theme,created_at').eq('workspace_id', currentWorkspaceId).order('created_at', { ascending: false }),
    ])
    const issue = assetsResult.error ?? playlistsResult.error ?? itemsResult.error ?? devicesResult.error ?? templatesResult.error
    if (issue) throw issue
    if (userIdRef.current !== currentUserId) return
    const assets: MediaAsset[] = (assetsResult.data ?? []).map((row) => ({
      id: row.id,
      name: row.title,
      type: row.type as MediaType,
      url: row.source_url,
      duration: row.duration_seconds ?? 12,
      createdAt: row.created_at,
    }))
    const items = itemsResult.data ?? []
    const playlists: Playlist[] = (playlistsResult.data ?? []).map((row) => ({
      id: row.id,
      name: row.name,
      assetIds: items.filter((item) => item.playlist_id === row.id).map((item) => item.media_id),
    }))
    const devices: ScreenDevice[] = (devicesResult.data ?? []).map((row) => ({
      id: row.id,
      name: row.name,
      location: row.location || 'Unassigned',
      status: row.status === 'pending' ? 'pending' : isDeviceOnline(row.last_seen_at) ? 'online' : 'offline',
      lastSeenAt: row.last_seen_at,
      playlistId: row.playlist_id,
      currentMediaId: row.current_media_id,
      playbackState: row.playback_state === 'black' ? 'black' : row.playback_state === 'paused' ? 'paused' : 'playing',
      playbackCommand: row.playback_command,
      playbackCommandId: row.playback_command_id,
    }))
    const templates: SignageTemplate[] = (templatesResult.data ?? []).map((row) => ({
      id: row.id,
      title: row.title,
      category: row.category,
      message: row.message,
      theme: row.theme as SignageTemplate['theme'],
      createdAt: row.created_at,
    }))
    setData({ assets, playlists, devices, templates })
  }, [activeWorkspaceId, setData, supabaseClient])

  useEffect(() => {
    if (!cloudConfigured || !authLoaded) return
    if (!userId || !supabaseClient || !activeWorkspaceId) {
      return
    }
    const load = () => {
      void reload(userId).catch((error: Error) => notify('error', `Could not load your workspace: ${error.message}`))
    }
    load()
    const refreshTimer = window.setInterval(load, 30_000)
    return () => {
      window.clearInterval(refreshTimer)
    }
  }, [activeWorkspaceId, authLoaded, notify, reload, supabaseClient, userId])

  useEffect(() => {
    if (modal !== 'workspace' || !cloudConfigured || !supabaseClient || !activeWorkspaceId) return
    let active = true
    async function loadWorkspaceDetails() {
      try {
        const { data: members, error: membersError } = await supabaseClient!.from('workspace_members')
          .select('user_id,email,role')
          .eq('workspace_id', activeWorkspaceId)
          .order('created_at')
        if (membersError) throw membersError
        let invitations: WorkspaceInvite[] = []
        if (activeWorkspace?.role === 'owner' || activeWorkspace?.role === 'admin') {
          const { data: invites, error: invitesError } = await supabaseClient!.from('workspace_invites')
            .select('id,email,created_at,expires_at')
            .eq('workspace_id', activeWorkspaceId)
            .is('accepted_at', null)
            .gt('expires_at', new Date().toISOString())
            .order('created_at', { ascending: false })
          if (invitesError) throw invitesError
          invitations = (invites ?? []).map((invite) => ({
            id: invite.id,
            email: invite.email,
            createdAt: invite.created_at,
            expiresAt: invite.expires_at,
          }))
        }
        if (!active) return
        setWorkspaceMembers((members ?? []).map((member) => ({
          userId: member.user_id,
          email: member.email,
          role: member.role,
        })))
        setWorkspaceInvites(invitations)
      } catch (error) {
        if (active) notify('error', `Could not load workspace members: ${(error as Error).message}`)
      }
    }
    void loadWorkspaceDetails()
    return () => { active = false }
  }, [activeWorkspace?.role, activeWorkspaceId, modal, notify, supabaseClient, workspaceDetailsRefresh])

  useEffect(() => {
    if (!cloudConfigured) saveDemoData(data)
  }, [data])

  useEffect(() => {
    if (cloudConfigured) return
    const syncDemoData = (event: StorageEvent) => {
      if (event.key === DEMO_DATA_KEY) setData(readDemoData())
    }
    window.addEventListener('storage', syncDemoData)
    return () => window.removeEventListener('storage', syncDemoData)
  }, [setData])

  async function createWorkspace(name: string) {
    if (!supabaseClient || !userId) throw new Error('Sign in before creating a workspace.')
    setBusy(true)
    try {
      const { data: createdWorkspace, error } = await supabaseClient.rpc('create_workspace', { p_name: name })
      if (error) throw error
      const workspace: Workspace = {
        id: createdWorkspace.id,
        name: createdWorkspace.name,
        role: 'owner',
        createdAt: new Date().toISOString(),
      }
      setWorkspaces((current) => [...current, workspace])
      setActiveWorkspaceId(workspace.id)
      localStorage.setItem(`luma-active-workspace-${userId}`, workspace.id)
      setWorkspaceMembers([{ userId, email: userEmail ?? '', role: 'owner' }])
      setWorkspaceInvites([])
      setInviteUrl('')
      notify('success', `${workspace.name} is ready.`)
    } finally {
      setBusy(false)
    }
  }

  async function inviteWorkspaceMember(email: string) {
    if (!supabaseClient || !userId || !activeWorkspaceId) throw new Error('Open a workspace before inviting members.')
    setBusy(true)
    try {
      const { data: invitation, error } = await supabaseClient.from('workspace_invites')
        .insert({
          workspace_id: activeWorkspaceId,
          email: email.trim().toLowerCase(),
          role: 'member',
          invited_by: userId,
        })
        .select('token')
        .single()
      if (error) throw error
      const url = new URL(window.location.origin)
      url.searchParams.set('invite', invitation.token)
      setInviteUrl(url.toString())
      setWorkspaceDetailsRefresh((current) => current + 1)
      notify('success', `Invitation link created for ${email.trim()}.`)
    } finally {
      setBusy(false)
    }
  }

  async function revokeWorkspaceInvite(invite: WorkspaceInvite) {
    if (!supabaseClient) throw new Error('Sign in before changing invitations.')
    setBusy(true)
    try {
      const { error } = await supabaseClient.from('workspace_invites').delete().eq('id', invite.id)
      if (error) throw error
      setWorkspaceDetailsRefresh((current) => current + 1)
      notify('success', `Invitation for ${invite.email} was revoked.`)
    } catch (error) {
      notify('error', `Could not revoke invitation: ${(error as Error).message}`)
    } finally {
      setBusy(false)
    }
  }

  async function addContent(input: { name: string; url?: string; file?: File; duration: number }) {
    setBusy(true)
    try {
      const type = input.file ? fileType(input.file) : detectMediaType(input.url!)
      let url = input.url ?? ''
      let name = input.name || input.file?.name || 'Untitled content'
      if (cloudConfigured) {
        if (!supabaseClient || !userId || !activeWorkspaceId) throw new Error('Select a workspace before adding content.')
        if (input.file) {
          const safeName = input.file.name.replace(/[^a-zA-Z0-9._-]/g, '-')
          const path = `${activeWorkspaceId}/${userId}/${createId()}-${safeName}`
          const { error: uploadError } = await supabaseClient.storage.from('signage-media').upload(path, input.file, {
            contentType: input.file.type || undefined,
            upsert: false,
          })
          if (uploadError) throw uploadError
          url = supabaseClient.storage.from('signage-media').getPublicUrl(path).data.publicUrl
          name = input.name || input.file.name
        }
        const { error } = await supabaseClient.from('media_assets').insert({
          owner_id: userId,
          workspace_id: activeWorkspaceId,
          title: name,
          type,
          source_url: url,
          duration_seconds: input.duration,
        })
        if (error) throw error
        await reload(userId)
      } else {
        if (input.file) {
          if (input.file.size > 3_000_000) throw new Error('Demo uploads are limited to 3 MB. Connect Supabase for larger cloud uploads.')
          url = await fileAsDataUrl(input.file)
        }
        const asset: MediaAsset = { id: createId(), name, type, url, duration: input.duration, createdAt: new Date().toISOString() }
        setData((current) => ({ ...current, assets: [asset, ...current.assets] }))
      }
      setModal(null)
      notify('success', cloudConfigured ? 'Content added to your cloud library.' : 'Content added to this browser’s demo library.')
    } catch (error) {
      notify('error', `Could not add content: ${(error as Error).message}`)
    } finally {
      setBusy(false)
    }
  }

  async function createPlaylist(name: string, assetIds: string[], playlistId?: string) {
    setBusy(true)
    try {
      if (cloudConfigured) {
        if (!supabaseClient || !userId || !activeWorkspaceId) throw new Error('Select a workspace before creating a playlist.')
        let targetId = playlistId
        if (targetId) {
          const { error } = await supabaseClient.rpc('update_playlist', {
            p_playlist_id: targetId,
            p_name: name,
            p_media_ids: assetIds,
          })
          if (error) throw error
        } else {
          const { data: playlist, error } = await supabaseClient.from('playlists')
            .insert({ owner_id: userId, workspace_id: activeWorkspaceId, name })
            .select('id')
            .single()
          if (error) throw error
          targetId = playlist.id
        }
        if (assetIds.length) {
          const { error: itemError } = await supabaseClient.from('playlist_items').insert(
            assetIds.map((mediaId, position) => ({ playlist_id: targetId, media_id: mediaId, position })),
          )
          if (itemError) throw itemError
        }
        await reload(userId)
      } else {
        if (playlistId) {
          setData((current) => ({
            ...current,
            playlists: current.playlists.map((item) => item.id === playlistId ? { ...item, name, assetIds } : item),
          }))
        } else {
          const playlist: Playlist = { id: createId(), name, assetIds }
          setData((current) => ({ ...current, playlists: [playlist, ...current.playlists] }))
        }
      }
      setModal(null)
      notify('success', playlistId ? 'Playlist updated.' : 'Playlist created.')
    } catch (error) {
      notify('error', `Could not create playlist: ${(error as Error).message}`)
    } finally {
      setBusy(false)
    }
  }

  async function pairDevice(code: string, name: string, location: string) {
    setBusy(true)
    try {
      if (!cloudConfigured) {
        const request = readDemoPairingRequest()
        if (!request || request.status !== 'pending' || Date.now() - new Date(request.createdAt).getTime() > 10 * 60 * 1000) {
          throw new Error('This demo code is expired. Refresh the player screen to get a new code.')
        }
        if (request.code !== code.trim().toUpperCase()) {
          throw new Error('That code does not match the code on the player screen.')
        }
        const deviceId = createId()
        const device: ScreenDevice = {
          id: deviceId,
          name,
          location,
          status: 'online',
          lastSeenAt: new Date().toISOString(),
          playlistId: null,
          currentMediaId: null,
          playbackState: 'playing',
          playbackCommand: null,
          playbackCommandId: null,
        }
        setData((current) => ({ ...current, devices: [device, ...current.devices] }))
        saveDemoPairingRequest({ ...request, status: 'paired', deviceId, deviceName: name })
        setModal(null)
        notify('success', `${name} is paired in this browser demo. Choose a playlist to publish.`)
        return
      }
      if (!supabaseClient || !userId || !activeWorkspaceId) throw new Error('Select a workspace before pairing a screen.')
      const { error } = await supabaseClient.functions.invoke('approve-device', { body: { code: code.trim().toUpperCase(), name, location, workspace_id: activeWorkspaceId } })
      if (error) throw error
      await reload(userId)
      setModal(null)
      notify('success', `${name} is paired and ready for a playlist.`)
    } finally {
      setBusy(false)
    }
  }

  async function publish(device: ScreenDevice, playlistId: string) {
    if (!cloudConfigured) {
      if (!playlistId) return
      setData((current) => ({
        ...current,
        devices: current.devices.map((item) => item.id === device.id ? { ...item, playlistId, currentMediaId: null } : item),
      }))
      if (!cloudConfigured) notify('success', 'Playlist published to this browser demo screen.')
      return
    }
    if (!playlistId) return
    if (!supabaseClient || !userId) return
    setBusy(true)
    try {
      const { error } = await supabaseClient.from('devices').update({ playlist_id: playlistId, current_media_id: null }).eq('id', device.id)
      if (error) throw error
      await reload(userId)
      notify('success', 'Playlist published. The screen will pick it up automatically.')
    } catch (error) {
      notify('error', `Could not publish playlist: ${(error as Error).message}`)
    } finally {
      setBusy(false)
    }
  }

  async function controlDevice(device: ScreenDevice, action: PlaybackCommand) {
    if (!device.playlistId && action !== 'black' && !(action === 'play' && device.playbackState === 'black')) return
    const playbackState: PlaybackState = action === 'black' ? 'black' : action === 'play' ? 'playing' : action === 'pause' ? 'paused' : device.playbackState
    const playbackCommandId = createId()
    setBusy(true)
    try {
      if (cloudConfigured) {
        if (!supabaseClient || !userId) throw new Error('Sign in before controlling a screen.')
        const { error } = await supabaseClient.from('devices').update({
          playback_state: playbackState,
          playback_command: action,
          playback_command_id: playbackCommandId,
        }).eq('id', device.id)
        if (error) throw error
        await reload(userId)
      } else {
        setData((current) => ({
          ...current,
          devices: current.devices.map((item) => item.id === device.id
            ? { ...item, playbackState, playbackCommand: action, playbackCommandId }
            : item),
        }))
      }
    } catch (error) {
      notify('error', `Could not control ${device.name}: ${(error as Error).message}`)
    } finally {
      setBusy(false)
    }
  }

  async function deleteDevice(device: ScreenDevice) {
    if (!window.confirm(`Unpair "${device.name}" and remove it from your screen directory?`)) return
    setBusy(true)
    try {
      if (cloudConfigured) {
        if (!supabaseClient || !userId) throw new Error('Sign in before removing a screen.')
        const { error } = await supabaseClient.from('devices').delete().eq('id', device.id)
        if (error) throw error
        await reload(userId)
      } else {
        const request = readDemoPairingRequest()
        if (request?.deviceId === device.id) localStorage.removeItem(DEMO_PAIRING_KEY)
        setData((current) => ({ ...current, devices: current.devices.filter((item) => item.id !== device.id) }))
      }
      notify('success', `${device.name} was removed from your screen directory.`)
    } catch (error) {
      notify('error', `Could not remove screen: ${(error as Error).message}`)
    } finally {
      setBusy(false)
    }
  }

  async function moveDevice(device: ScreenDevice, location: string) {
    setBusy(true)
    try {
      if (cloudConfigured) {
        if (!supabaseClient || !userId) throw new Error('Sign in before moving a screen.')
        const { error } = await supabaseClient.from('devices').update({ location }).eq('id', device.id)
        if (error) throw error
        await reload(userId)
      } else {
        setData((current) => ({
          ...current,
          devices: current.devices.map((item) => item.id === device.id ? { ...item, location } : item),
        }))
      }
      setModal(null)
      setMovingDevice(null)
      notify('success', `${device.name} moved to ${location}.`)
    } catch (error) {
      notify('error', `Could not move screen: ${(error as Error).message}`)
    } finally {
      setBusy(false)
    }
  }

  async function createTemplate(input: Omit<SignageTemplate, 'id' | 'createdAt'>, templateId?: string) {
    setBusy(true)
    try {
      if (cloudConfigured) {
        if (!supabaseClient || !userId || !activeWorkspaceId) throw new Error('Select a workspace before saving a template.')
        const values = {
          title: input.title,
          category: input.category,
          message: input.message,
          theme: input.theme,
        }
        const { error } = templateId
          ? await supabaseClient.from('signage_templates').update(values).eq('id', templateId)
          : await supabaseClient.from('signage_templates').insert({ owner_id: userId, workspace_id: activeWorkspaceId, ...values })
        if (error) throw error
        await reload(userId)
      } else {
        if (templateId) {
          setData((current) => ({
            ...current,
            templates: current.templates.map((template) => template.id === templateId ? { ...template, ...input } : template),
          }))
        } else {
          const template: SignageTemplate = { ...input, id: createId(), createdAt: new Date().toISOString() }
          setData((current) => ({ ...current, templates: [template, ...current.templates] }))
        }
      }
      setModal(null)
      notify('success', templateId ? 'Your template has been updated.' : 'Your template has been saved.')
    } catch (error) {
      notify('error', `Could not save template: ${(error as Error).message}`)
    } finally {
      setBusy(false)
    }
  }

  async function deleteTemplate(template: SignageTemplate) {
    if (!window.confirm(`Delete the template "${template.title}"?`)) return
    try {
      if (cloudConfigured) {
        if (!supabaseClient || !userId) throw new Error('Sign in before deleting a template.')
        const { error } = await supabaseClient.from('signage_templates').delete().eq('id', template.id)
        if (error) throw error
        await reload(userId)
      } else {
        setData((current) => ({ ...current, templates: current.templates.filter((item) => item.id !== template.id) }))
      }
      notify('success', `${template.title} was deleted.`)
    } catch (error) {
      notify('error', `Could not delete template: ${(error as Error).message}`)
    }
  }

  async function deletePlaylist(playlist: Playlist) {
    if (!window.confirm(`Delete the playlist "${playlist.name}"? Screens using it will be left unpublished.`)) return
    try {
      if (cloudConfigured) {
        if (!supabaseClient || !userId) throw new Error('Sign in before deleting a playlist.')
        const { error } = await supabaseClient.from('playlists').delete().eq('id', playlist.id)
        if (error) throw error
        await reload(userId)
      } else {
        setData((current) => ({
          ...current,
          playlists: current.playlists.filter((item) => item.id !== playlist.id),
          devices: current.devices.map((device) => device.playlistId === playlist.id ? { ...device, playlistId: null } : device),
        }))
      }
      notify('success', `${playlist.name} was deleted.`)
    } catch (error) {
      notify('error', `Could not delete playlist: ${(error as Error).message}`)
    }
  }

  async function deleteAsset(asset: MediaAsset) {
    if (!window.confirm(`Delete "${asset.name}"? It will also be removed from playlists.`)) return
    try {
      if (cloudConfigured) {
        if (!supabaseClient || !userId) throw new Error('Sign in before deleting content.')
        const { error } = await supabaseClient.from('media_assets').delete().eq('id', asset.id)
        if (error) throw error
        await reload(userId)
        const storageMarker = '/storage/v1/object/public/signage-media/'
        const pathStart = asset.url.indexOf(storageMarker)
        if (pathStart >= 0) {
          const path = decodeURIComponent(asset.url.slice(pathStart + storageMarker.length).split(/[?#]/, 1)[0])
          const { error: storageError } = await supabaseClient.storage.from('signage-media').remove([path])
          if (storageError) {
            notify('error', `Content was removed, but its uploaded file could not be deleted: ${storageError.message}`)
            return
          }
        }
      } else {
        setData((current) => ({
          ...current,
          assets: current.assets.filter((item) => item.id !== asset.id),
          playlists: current.playlists.map((playlist) => ({
            ...playlist,
            assetIds: playlist.assetIds.filter((id) => id !== asset.id),
          })),
        }))
      }
      notify('success', `${asset.name} was deleted.`)
    } catch (error) {
      notify('error', `Could not delete content: ${(error as Error).message}`)
    }
  }

  async function signOut() {
    try {
      await onSignOut()
    } catch (error) {
      notify('error', `Could not sign out: ${(error as Error).message}`)
    }
  }

  const visibleAssets = useMemo(() => {
    const query = search.trim().toLowerCase()
    return query ? data.assets.filter((asset) => asset.name.toLowerCase().includes(query) || asset.type.includes(query)) : data.assets
  }, [data.assets, search])

  if (cloudConfigured && !authLoaded) {
    return <div className="loading-screen"><LoaderCircle className="spin" size={24} /> Connecting to your workspace…</div>
  }
  if (cloudConfigured && !userId) {
    return supabaseClient ? <AuthScreen client={supabaseClient} /> : <div className="loading-screen">Supabase authentication is not configured.</div>
  }
  if (cloudConfigured && userId && !workspacesLoaded) {
    return <div className="loading-screen"><LoaderCircle className="spin" size={24} /> Loading your studios…</div>
  }
  if (cloudConfigured && userId && workspaceError) {
    return <div className="loading-screen workspace-load-error"><p>We couldn’t load your studio workspaces.</p><small>{workspaceError}</small><button className="button button-dark" onClick={() => { setWorkspaceError(''); setWorkspacesLoaded(false); setWorkspaceRetry((current) => current + 1) }}>Try again</button></div>
  }

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <a className="brand" href="/" aria-label="Luma home">
          <span className="brand-mark"><Sparkles size={18} /></span>
          <span>luma<span className="brand-light">screen</span></span>
        </a>
        <div className="workspace-switcher">
          <span className="workspace-icon">{activeWorkspace?.name.slice(0, 1).toUpperCase() ?? 'S'}</span>
          <span className="workspace-copy">
            <select className="workspace-select" aria-label="Switch workspace" value={activeWorkspaceId ?? ''} disabled={workspaces.length < 2} onChange={(event) => selectWorkspace(event.target.value)}>
              {cloudConfigured && workspaces.length === 0 && <option value="">No workspaces</option>}
              {!cloudConfigured && <option value="">Studio workspace</option>}
              {workspaces.map((workspace) => <option key={workspace.id} value={workspace.id}>{workspace.name}</option>)}
            </select>
            <small>{cloudConfigured ? activeWorkspace?.role ?? 'Cloud workspace' : 'Local demo workspace'}</small>
          </span>
          {cloudConfigured
            ? <button className="icon-button workspace-manage" aria-label="Manage workspace" title="Manage workspace" onClick={() => setModal('workspace')}><Users size={15} /></button>
            : <ChevronDown size={15} />}
        </div>
        <p className="nav-caption">WORKSPACE</p>
        <nav className="primary-nav">
          {sections.map(({ id, label, icon: Icon }) => (
            <button key={id} className={`nav-item ${view === id ? 'selected' : ''}`} onClick={() => setView(id)}>
              <Icon size={18} strokeWidth={1.8} /><span>{label}</span>
              {id === 'screens' && data.devices.length > 0 && <span className="nav-count">{data.devices.length}</span>}
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="plan-card">
            <div className="plan-icon"><Cloud size={17} /></div>
            <strong>{cloudConfigured ? 'Cloud connected' : 'Demo mode'}</strong>
            <p>{cloudConfigured ? 'Your content is synced across devices.' : 'Changes stay in this browser.'}</p>
            {!cloudConfigured && <a href="#setup" onClick={(event) => { event.preventDefault(); setNotice({ tone: 'info', text: 'Follow the README to connect your Supabase project.' }) }}>Connect cloud <ArrowRight size={13} /></a>}
          </div>
          <button className="nav-item support-link" onClick={() => setNotice({ tone: 'info', text: 'Setup help is available in the project README.' })}><CircleHelp size={18} /> Help & setup</button>
          <div className="profile-row">
            <div className="avatar">{(userEmail?.[0] ?? 'S').toUpperCase()}</div>
            <span className="profile-name"><strong>{userEmail?.split('@')[0] ?? 'Studio admin'}</strong><small>{activeWorkspace?.role ?? 'Workspace owner'}</small></span>
            {cloudConfigured && <button className="icon-button" aria-label="Sign out" onClick={signOut}><LogOut size={16} /></button>}
          </div>
        </div>
      </aside>

      <main className="main-panel">
        <header className="topbar">
          <div className="breadcrumbs"><span>{activeWorkspace?.name ?? 'Workspace'}</span><span className="crumb-slash">/</span><strong>{sections.find((section) => section.id === view)?.label}</strong></div>
          <div className="topbar-actions">
            {cloudConfigured && <button className="icon-button mobile-workspace-manage" aria-label="Manage workspace" title="Manage workspace" onClick={() => setModal('workspace')}><Users size={17} /></button>}
            {!cloudConfigured && <span className="demo-pill"><span /> Demo mode</span>}
            <button className="icon-button notification-button" aria-label="Notifications" onClick={() => notify('info', 'You’re all caught up.')}><Bell size={18} /><i /></button>
            <button className="avatar small-avatar" aria-label="Account">{(userEmail?.[0] ?? 'S').toUpperCase()}</button>
          </div>
        </header>
        <div className="page-content">
          {view === 'overview' && <Overview data={data} busy={busy} onChangeView={setView} onNewContent={() => setModal('content')} onNewPlaylist={() => openPlaylist()} onPair={() => setModal('pair')} onPublish={publish} onDelete={deleteDevice} onMove={openMove} />}
          {view === 'library' && <Library assets={visibleAssets} search={search} onSearch={setSearch} onAdd={() => setModal('content')} onDelete={deleteAsset} />}
          {view === 'playlists' && <Playlists data={data} onCreate={() => openPlaylist()} onEdit={(playlist) => openPlaylist('', playlist)} onDelete={deletePlaylist} />}
          {view === 'screens' && <Screens data={data} busy={busy} onPair={() => setModal('pair')} onPublish={publish} onControl={controlDevice} onDelete={deleteDevice} onMove={openMove} />}
          {view === 'templates' && <Templates data={data} onCreate={() => openTemplate()} onEdit={openTemplate} onDelete={deleteTemplate} onUseTemplate={openPlaylist} />}
        </div>
      </main>
      {modal === 'content' && <ContentModal busy={busy} onClose={() => setModal(null)} onSubmit={addContent} />}
      {modal === 'playlist' && <PlaylistModal assets={data.assets} busy={busy} initialName={playlistPreset} playlist={editingPlaylist} onClose={() => setModal(null)} onSubmit={createPlaylist} />}
      {modal === 'pair' && <PairModal busy={busy} locations={data.devices.map((device) => device.location)} onClose={() => setModal(null)} onSubmit={pairDevice} />}
      {modal === 'move' && movingDevice && <MoveScreenModal device={movingDevice} locations={data.devices.map((device) => device.location)} busy={busy} onClose={() => { setModal(null); setMovingDevice(null) }} onSubmit={(location) => moveDevice(movingDevice, location)} />}
      {modal === 'template' && <TemplateModal busy={busy} template={editingTemplate} onClose={() => setModal(null)} onSubmit={createTemplate} />}
      {modal === 'workspace' && activeWorkspace && <WorkspaceModal workspace={activeWorkspace} workspaces={workspaces} members={workspaceMembers} invites={workspaceInvites} inviteUrl={inviteUrl} busy={busy} onClose={() => setModal(null)} onSelectWorkspace={selectWorkspace} onCreateWorkspace={createWorkspace} onInvite={inviteWorkspaceMember} onRevoke={revokeWorkspaceInvite} />}
      {notice && <Toast notice={notice} onClose={() => setNotice(null)} />}
    </div>
  )
}

function Overview({ data, busy, onChangeView, onNewContent, onNewPlaylist, onPair, onPublish, onDelete, onMove }: {
  data: DashboardData
  busy: boolean
  onChangeView: (view: ViewName) => void
  onNewContent: () => void
  onNewPlaylist: () => void
  onPair: () => void
  onPublish: (device: ScreenDevice, playlistId: string) => void
  onDelete: (device: ScreenDevice) => void
  onMove: (device: ScreenDevice) => void
}) {
  const onlineCount = data.devices.filter((device) => device.status === 'online').length
  const latest = data.assets.slice(0, 3)
  return (
    <>
      <div className="welcome-row">
        <div><p className="eyebrow">{TODAY_LABEL} <span className="eyebrow-dot">·</span> YOUR WORKSPACE</p><h1>Your screens, <em>in sync.</em></h1><p className="welcome-subtitle">A little more life on every screen. Here’s what’s happening today.</p></div>
        <button className="button button-dark" onClick={onNewContent}><Plus size={16} /> Add content</button>
      </div>
      <section className="hero-panel">
        <div className="hero-copy">
          <span className="hero-label"><span className="hero-label-dot" /> YOUR SIGNAGE, IN ONE PLACE</span>
          <h2>Make every<br />screen <span>count.</span></h2>
          <p>Bring your spaces to life with the stories, updates, and moments that matter.</p>
          <div className="hero-actions"><button className="button button-light" onClick={onPair}><Plus size={15} /> Pair a screen</button><button className="text-button hero-text-button" onClick={() => onChangeView('playlists')}>Explore playlists <ArrowRight size={14} /></button></div>
        </div>
        <div className="hero-art" aria-hidden="true">
          <div className="art-glow" /><div className="art-star star-one">✳</div><div className="art-star star-two">✳</div>
          <div className="art-screen"><div className="art-screen-top"><span /><span /><span /></div><div className="art-screen-body"><div className="art-image" /><div className="art-copy"><span>GOOD THINGS</span><strong>are happening<br />here.</strong><i /></div><div className="art-orb" /></div></div>
          <div className="art-caption"><span className="caption-pulse" /> LIVE PREVIEW <span className="caption-line" /> 16:9</div>
        </div>
        <div className="hero-grain" />
      </section>
      <section className="metric-grid">
        <Metric label="Connected screens" value={String(data.devices.length).padStart(2, '0')} detail={data.devices.length ? `${onlineCount} online right now` : 'Ready when you are'} icon={<Tv2 size={17} />} trend={data.devices.length ? 'Live' : 'Start here'} />
        <Metric label="In your library" value={String(data.assets.length).padStart(2, '0')} detail="Pieces of content" icon={<Clapperboard size={17} />} trend="Manage" />
        <Metric label="Active playlists" value={String(data.playlists.length).padStart(2, '0')} detail="Keeping your screens fresh" icon={<Radio size={17} />} trend="View all" />
        <Metric label="Playback insights" value="—" detail="Analytics are coming soon" icon={<Users size={17} />} trend="Coming soon" />
      </section>
      <div className="section-grid">
        <section className="surface-card screens-card">
          <div className="card-heading"><div><p className="eyebrow">YOUR NETWORK</p><h3>Screen directory <span className="count-badge">{data.devices.length}</span></h3></div><button className="button button-outline button-small" onClick={onPair}><Plus size={14} /> Pair screen</button></div>
          {data.devices.length === 0 ? <EmptyInline icon={<Monitor size={20} />} title="No screens just yet" text="Open the player in another tab, then enter its pairing code here." action="Pair your first screen" onClick={onPair} /> :
            <div className="screen-list">{data.devices.slice(0, 4).map((device) => <ScreenRow key={device.id} device={device} playlists={data.playlists} busy={busy} onPublish={onPublish} onDelete={onDelete} onMove={onMove} />)}</div>}
          {data.devices.length > 4 && <button className="card-footer-link" onClick={() => onChangeView('screens')}>View all {data.devices.length} screens <ArrowRight size={14} /></button>}
        </section>
        <section className="surface-card activity-card">
          <div className="card-heading"><div><p className="eyebrow">YOUR CONTENT</p><h3>Recently added</h3></div><button className="icon-button" aria-label="View all content" onClick={() => onChangeView('library')}><ArrowUpRight size={17} /></button></div>
          {latest.length === 0 ? <EmptyInline icon={<FileImage size={20} />} title="Your library is waiting" text="Add a link, image, video, audio, or Slides deck." action="Add content" onClick={onNewContent} /> :
            <div className="asset-list">{latest.map((asset) => <AssetRow key={asset.id} asset={asset} />)}</div>}
          <button className="card-footer-link" onClick={onNewContent}><Plus size={14} /> Add something new</button>
        </section>
      </div>
      <section className="quick-start surface-card">
        <div className="quick-start-heading"><div className="quick-start-icon"><Sparkles size={17} /></div><div><h3>A good place to start</h3><p>Three little steps to bring your first screen to life.</p></div></div>
        <div className="steps-row">
          <Step number="01" title="Add your content" text="Upload or paste a link." done={data.assets.length > 0} onClick={onNewContent} />
          <Step number="02" title="Make a playlist" text="Arrange your content in a loop." done={data.playlists.length > 0} onClick={onNewPlaylist} />
          <Step number="03" title="Pair a screen" text="Open the player on your TV." done={data.devices.length > 0} onClick={onPair} />
        </div>
      </section>
    </>
  )
}

function Metric({ label, value, detail, icon, trend }: { label: string; value: string; detail: string; icon: React.ReactNode; trend: string }) {
  return <div className="metric-card"><div className="metric-top"><span className="metric-icon">{icon}</span><span className="metric-trend">{trend}</span></div><div className="metric-value">{value}</div><div className="metric-label">{label}</div><div className="metric-detail">{detail}</div></div>
}

function ScreenRow({ device, playlists, assets = [], busy, onPublish, onControl, onDelete, onMove, showControls = false }: { device: ScreenDevice; playlists: Playlist[]; assets?: MediaAsset[]; busy: boolean; onPublish: (device: ScreenDevice, playlistId: string) => void; onControl?: (device: ScreenDevice, action: PlaybackCommand) => void; onDelete: (device: ScreenDevice) => void; onMove: (device: ScreenDevice) => void; showControls?: boolean }) {
  const [menuOpen, setMenuOpen] = useState(false)
  const menuRef = useRef<HTMLDivElement>(null)
  const playlist = playlists.find((item) => item.id === device.playlistId)
  const playlistAssets = playlist?.assetIds.map((id) => assets.find((asset) => asset.id === id)).filter((asset): asset is MediaAsset => Boolean(asset)) ?? []
  const previewAsset = playlistAssets.find((asset) => asset.id === device.currentMediaId) ?? playlistAssets[0]
  const imageUrl = previewAsset?.type === 'image' ? previewAsset.url : previewAsset?.type === 'youtube' ? youtubeThumbnail(previewAsset.url) : ''
  const online = device.status === 'online'
  const isBlack = device.playbackState === 'black'
  const previewStatus = device.status === 'pending' ? 'PAIRING' : !online ? 'OFFLINE' : isBlack ? 'BLACK' : !playlist ? 'READY' : device.playbackState === 'paused' ? 'PAUSED' : 'LIVE'
  const controlsDisabled = busy || !onControl || device.status === 'pending'
  useEffect(() => {
    if (!menuOpen) return
    const closeOnOutsideClick = (event: PointerEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) setMenuOpen(false)
    }
    document.addEventListener('pointerdown', closeOnOutsideClick)
    return () => document.removeEventListener('pointerdown', closeOnOutsideClick)
  }, [menuOpen])
  return (
    <div className="screen-row">
      <div className="screen-device-icon"><Monitor size={18} /></div>
      <div className="screen-device-copy"><strong>{device.name}</strong><span className="device-location"><MapPin size={11} /> {device.location}</span><span>{online ? 'Online now' : device.status === 'pending' ? 'Waiting for approval' : device.lastSeenAt ? `Last seen ${timeAgo(device.lastSeenAt)}` : 'Never connected'}</span></div>
      <span className={`status-pill ${online ? 'is-online' : device.status === 'pending' ? 'is-pending' : 'is-offline'}`}><i />{online ? 'Online' : device.status === 'pending' ? 'Pairing' : 'Offline'}</span>
      <select aria-label={`Publish playlist to ${device.name}`} className="publish-select" disabled={busy || playlists.length === 0} value={playlist?.id ?? ''} onChange={(event) => onPublish(device, event.target.value)}>
        <option value="">{playlists.length ? 'Publish playlist…' : 'Create a playlist first'}</option>
        {playlists.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select>
      {showControls && <div className="screen-preview-card" title={previewAsset?.name ?? 'No content published'}>
        <div className={`screen-preview-stage ${isBlack ? 'screen-preview-black' : ''}`}>
          <span className={`screen-preview-state ${previewStatus === 'OFFLINE' || previewStatus === 'PAUSED' ? 'preview-paused' : ''} ${isBlack ? 'preview-black' : ''}`}>{previewStatus}</span>
          {!isBlack && imageUrl && <img className="screen-preview-image" src={imageUrl} alt="" loading="lazy" onError={(event) => { event.currentTarget.hidden = true }} />}
          {!isBlack && !imageUrl && <span className="screen-preview-placeholder">{previewAsset ? assetIcon(previewAsset.type) : playlist ? <LayoutTemplate size={22} /> : <Monitor size={22} />}</span>}
          {!isBlack && previewAsset && <span className="screen-preview-name"><strong>{previewAsset.name}</strong><small>{capitalize(previewAsset.type)} · {previewAsset.duration}s</small></span>}
          {isBlack && <span className="screen-preview-blackout-label">Screen is black</span>}
        </div>
        <div className="screen-preview-controls">
          <button aria-label={`Previous item on ${device.name}`} title="Previous item" disabled={controlsDisabled || !playlist} onClick={() => onControl?.(device, 'previous')}><SkipBack size={15} /></button>
          <button aria-label={`${device.playbackState === 'playing' ? 'Pause' : 'Play'} ${device.name}`} title={device.playbackState === 'playing' ? 'Pause' : 'Play'} disabled={controlsDisabled || (!playlist && !isBlack)} onClick={() => onControl?.(device, device.playbackState === 'playing' ? 'pause' : 'play')}>{device.playbackState === 'playing' ? <Pause size={16} fill="currentColor" /> : <Play size={16} fill="currentColor" />}</button>
          <button aria-label={`Next item on ${device.name}`} title="Next item" disabled={controlsDisabled || !playlist} onClick={() => onControl?.(device, 'next')}><SkipForward size={15} /></button>
          <button className="screen-blackout-button" aria-label={isBlack ? `Turn screen back on for ${device.name}` : `Turn screen black on ${device.name}`} aria-pressed={isBlack} title={isBlack ? 'Turn screen on' : 'Turn screen black'} disabled={controlsDisabled} onClick={() => onControl?.(device, isBlack ? 'play' : 'black')}>{isBlack ? <Sun size={16} /> : <Moon size={16} />}</button>
        </div>
      </div>}
      <div className="screen-row-actions"><div className="screen-menu-wrap" ref={menuRef}><button className="icon-button row-more" aria-label={`More options for ${device.name}`} aria-haspopup="menu" aria-expanded={menuOpen} title="Screen options" onClick={() => setMenuOpen((open) => !open)}><MoreHorizontal size={18} /></button>{menuOpen && <div className="screen-menu" role="menu">
        <button role="menuitem" onClick={() => { setMenuOpen(false); window.open(getPlayerUrl(), '_blank', 'noopener,noreferrer') }}><Play size={14} /> Open player</button>
        <button role="menuitem" onClick={() => { setMenuOpen(false); onMove(device) }}><MapPin size={14} /> Move to room</button>
        <button role="menuitem" className="menu-danger" disabled={busy} onClick={() => { setMenuOpen(false); onDelete(device) }}><Unlink size={14} /> Unpair screen</button>
      </div>}</div><button className="icon-button row-delete" aria-label={`Unpair ${device.name}`} title="Unpair screen" disabled={busy} onClick={() => onDelete(device)}><Trash2 size={15} /></button></div>
    </div>
  )
}

function youtubeThumbnail(url: string) {
  try {
    const parsed = new URL(url)
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '')
    if (!['youtu.be', 'youtube.com', 'm.youtube.com', 'youtube-nocookie.com'].includes(host)) return ''
    const pathId = parsed.pathname.match(/^\/(?:embed|shorts|live)\/([\w-]{11})/)?.[1]
    const id = host === 'youtu.be' ? parsed.pathname.slice(1, 12) : parsed.searchParams.get('v') ?? pathId
    return id && /^[\w-]{11}$/.test(id) ? `https://i.ytimg.com/vi/${id}/hqdefault.jpg` : ''
  } catch {
    return ''
  }
}

function AssetRow({ asset }: { asset: MediaAsset }) {
  return <div className="asset-row"><div className={`asset-icon asset-${asset.type}`}>{assetIcon(asset.type)}</div><div className="asset-copy"><strong>{asset.name}</strong><span>{capitalize(asset.type)} <i /> {timeAgo(asset.createdAt)}</span></div><button className="icon-button" aria-label={`Preview ${asset.name}`} onClick={() => window.open(asset.url, '_blank', 'noopener,noreferrer')}><ArrowUpRight size={16} /></button></div>
}

function Step({ number, title, text, done, onClick }: { number: string; title: string; text: string; done: boolean; onClick: () => void }) {
  return <button className={`step-card ${done ? 'step-done' : ''}`} onClick={onClick}><span className="step-number">{done ? <Check size={14} /> : number}</span><span className="step-copy"><strong>{title}</strong><small>{text}</small></span><ArrowRight size={15} className="step-arrow" /></button>
}

function Library({ assets, search, onSearch, onAdd, onDelete }: { assets: MediaAsset[]; search: string; onSearch: (value: string) => void; onAdd: () => void; onDelete: (asset: MediaAsset) => void }) {
  const [filter, setFilter] = useState('All content')
  const filters = ['All content', 'Images', 'Video', 'YouTube', 'Google Slides', 'Audio']
  const filtered = assets.filter((asset) => filter === 'All content' || asset.type === ({
    Images: 'image', Video: 'video', YouTube: 'youtube', 'Google Slides': 'slides', Audio: 'audio',
  } as Record<string, string>)[filter])
  return <div className="view-page">
    <PageTitle eyebrow="CONTENT STUDIO" title="Content library" description="Everything you want to share, all in one place." action={<button className="button button-dark" onClick={onAdd}><Plus size={16} /> Add content</button>} />
    <div className="library-toolbar"><div className="filter-tabs">{filters.map((item) => <button key={item} className={filter === item ? 'filter-active' : ''} onClick={() => setFilter(item)}>{item}</button>)}</div><label className="search-field"><Search size={16} /><input placeholder="Search content" value={search} onChange={(event) => onSearch(event.target.value)} /><kbd>⌘ K</kbd></label></div>
    {filtered.length === 0 ? <div className="empty-page"><div className="empty-illustration"><Clapperboard size={26} /></div><h3>No content here yet</h3><p>Add an image, video, audio track, YouTube link, or Google Slides presentation.</p><button className="button button-dark" onClick={onAdd}><Plus size={16} /> Add your first item</button></div> :
      <div className="asset-grid">{filtered.map((asset) => <AssetCard key={asset.id} asset={asset} onDelete={onDelete} />)}</div>}
  </div>
}

function AssetCard({ asset, onDelete }: { asset: MediaAsset; onDelete: (asset: MediaAsset) => void }) {
  return <article className="asset-card"><div className={`asset-preview preview-${asset.type}`} style={{ backgroundImage: asset.type === 'image' ? `url("${asset.url}")` : undefined }}>
    {asset.type !== 'image' && <div className="preview-type-icon">{assetIcon(asset.type)}</div>}
    {asset.type === 'youtube' && <span className="video-play"><Play size={16} fill="currentColor" /></span>}
    <span className="preview-duration">{asset.duration}s</span>
  </div><div className="asset-card-body"><div className="asset-card-copy"><span className="asset-type-label">{capitalize(asset.type)}</span><h3 title={asset.name}>{asset.name}</h3><p>Added {timeAgo(asset.createdAt)}</p></div><div className="asset-card-actions"><button className="icon-button" aria-label={`Open ${asset.name}`} title="Preview content" onClick={() => window.open(asset.url, '_blank', 'noopener,noreferrer')}><ArrowUpRight size={16} /></button><button className="icon-button row-delete" aria-label={`Delete ${asset.name}`} title="Delete content" onClick={() => onDelete(asset)}><Trash2 size={15} /></button></div></div></article>
}

function Playlists({ data, onCreate, onEdit, onDelete }: { data: DashboardData; onCreate: () => void; onEdit: (playlist: Playlist) => void; onDelete: (playlist: Playlist) => void }) {
  return <div className="view-page"><PageTitle eyebrow="PROGRAMMING" title="Playlists" description="Build a seamless loop for every moment and every screen." action={<button className="button button-dark" onClick={onCreate}><Plus size={16} /> New playlist</button>} />
    {data.playlists.length === 0 ? <div className="empty-page"><div className="empty-illustration"><LayoutTemplate size={26} /></div><h3>Your next great loop starts here</h3><p>Choose content, set the order, then publish to one screen or your whole network.</p><button className="button button-dark" onClick={onCreate}><Plus size={16} /> Create a playlist</button></div> :
      <div className="playlist-grid">{data.playlists.map((playlist) => {
        const items = playlist.assetIds.map((id) => data.assets.find((asset) => asset.id === id)).filter((asset): asset is MediaAsset => Boolean(asset))
        return <article className="playlist-card" key={playlist.id}><div className="playlist-cover">{items.slice(0, 3).map((asset, index) => <div key={asset.id} className={`cover-tile tile-${index}`} style={{ backgroundImage: asset.type === 'image' ? `url("${asset.url}")` : undefined }}>{asset.type !== 'image' && assetIcon(asset.type)}</div>)}{items.length === 0 && <LayoutTemplate size={26} />}</div><div className="playlist-info"><div><span className="eyebrow">CONTENT LOOP</span><h3>{playlist.name}</h3><p>{items.length} {items.length === 1 ? 'item' : 'items'} <i /> {items.reduce((sum, item) => sum + item.duration, 0)} sec loop</p></div><div className="playlist-actions"><button className="button button-outline button-small" onClick={() => onEdit(playlist)}>Edit</button><button className="icon-button row-delete" aria-label={`Delete ${playlist.name}`} title="Delete playlist" onClick={() => onDelete(playlist)}><Trash2 size={15} /></button></div></div><div className="playlist-item-list">{items.slice(0, 3).map((asset, index) => <div key={asset.id}><span className="playlist-order">{String(index + 1).padStart(2, '0')}</span><span className="playlist-item-icon">{assetIcon(asset.type)}</span><span className="playlist-item-name">{asset.name}</span><span className="playlist-item-time">{asset.duration}s</span></div>)}</div></article>
      })}</div>}
  </div>
}

function Screens({ data, busy, onPair, onPublish, onControl, onDelete, onMove }: { data: DashboardData; busy: boolean; onPair: () => void; onPublish: (device: ScreenDevice, playlistId: string) => void; onControl: (device: ScreenDevice, action: PlaybackCommand) => void; onDelete: (device: ScreenDevice) => void; onMove: (device: ScreenDevice) => void }) {
  const online = data.devices.filter((item) => item.status === 'online').length
  const groups = [...new Set(data.devices.map((device) => device.location || 'Unassigned'))].sort((a, b) => a.localeCompare(b))
  return <div className="view-page"><PageTitle eyebrow="DEVICE NETWORK" title="Your screens" description="Pair TVs and browser-based players, then send them the right content." action={<button className="button button-dark" onClick={onPair}><Plus size={16} /> Pair a screen</button>} />
    <div className="screen-summary"><div><span className="summary-icon"><Tv2 size={17} /></span><strong>{data.devices.length}</strong><span>Total screens</span></div><div><span className="summary-icon summary-online"><Radio size={17} /></span><strong>{online}</strong><span>Online</span></div><div><span className="summary-icon summary-pending"><Link2 size={17} /></span><strong>{data.devices.filter((item) => item.status === 'pending').length}</strong><span>Awaiting approval</span></div></div>
    <section className="surface-card directory-table"><div className="directory-header"><div><h3>Device directory</h3><p>Screens are grouped by room. Last activity updates while a player is open.</p></div><button className="button button-outline button-small" onClick={() => window.open(getPlayerUrl(), '_blank', 'noopener,noreferrer')}><Play size={14} /> Open player</button></div>
      {data.devices.length === 0 ? <EmptyInline icon={<Tv2 size={20} />} title="Your screens will show up here" text="Open the player on your TV or in a second browser tab, then approve its pairing code." action="Pair a screen" onClick={onPair} /> :
        <div className="screen-groups">{groups.map((room) => {
          const devices = data.devices.filter((device) => (device.location || 'Unassigned') === room)
          return <section className="location-group" key={room}><h4><MapPin size={14} /> {room}<span>{devices.length}</span></h4><div className="screen-list full-screen-list">{devices.map((device) => <ScreenRow key={device.id} device={device} playlists={data.playlists} assets={data.assets} busy={busy} onPublish={onPublish} onControl={onControl} onDelete={onDelete} onMove={onMove} showControls />)}</div></section>
        })}</div>}
    </section>
    {!cloudConfigured && <div className="info-banner"><ShieldCheck size={18} /><span><strong>Local demo pairing</strong> works between tabs in this browser. To pair a TV or device over your network, connect Supabase cloud credentials.</span></div>}
  </div>
}

function WorkspaceModal({ workspace, workspaces, members, invites, inviteUrl, busy, onClose, onSelectWorkspace, onCreateWorkspace, onInvite, onRevoke }: {
  workspace: Workspace
  workspaces: Workspace[]
  members: WorkspaceMember[]
  invites: WorkspaceInvite[]
  inviteUrl: string
  busy: boolean
  onClose: () => void
  onSelectWorkspace: (workspaceId: string) => void
  onCreateWorkspace: (name: string) => Promise<void>
  onInvite: (email: string) => Promise<void>
  onRevoke: (invite: WorkspaceInvite) => Promise<void>
}) {
  const [workspaceName, setWorkspaceName] = useState('')
  const [email, setEmail] = useState('')
  const [error, setError] = useState('')
  const [copied, setCopied] = useState(false)
  const canInvite = workspace.role === 'owner' || workspace.role === 'admin'

  async function createWorkspace(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    try {
      await onCreateWorkspace(workspaceName.trim())
      setWorkspaceName('')
    } catch (issue) {
      setError((issue as Error).message)
    }
  }

  async function inviteMember(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    try {
      await onInvite(email)
      setEmail('')
    } catch (issue) {
      setError((issue as Error).message)
    }
  }

  async function copyInviteLink() {
    try {
      await navigator.clipboard.writeText(inviteUrl)
      setCopied(true)
      setError('')
    } catch {
      setError('Copy was blocked. Select the invite link and copy it manually.')
    }
  }

  return <Modal className="workspace-modal-card" title={workspace.name} description="Manage this studio and share it with your team." onClose={onClose}>
    <div className="workspace-modal-content">
      {workspaces.length > 1 && <label className="field-label">Switch workspace<select value={workspace.id} onChange={(event) => onSelectWorkspace(event.target.value)}>{workspaces.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>}
      <section className="workspace-modal-section">
        <div className="workspace-section-heading"><div><h3>People in this workspace</h3><p>{members.length} {members.length === 1 ? 'person' : 'people'} can access its screens and content.</p></div><Users size={17} /></div>
        <div className="workspace-member-list">{members.map((member) => (
          <div className="workspace-member-row" key={member.userId}>
            <span className="avatar">{(member.email[0] ?? member.userId[0] ?? '?').toUpperCase()}</span>
            <span><strong>{member.email || 'Account email unavailable'}</strong><small>{member.role}</small></span>
          </div>
        ))}</div>
      </section>

      <section className="workspace-modal-section">
        <div className="workspace-section-heading"><div><h3>Invite a teammate</h3><p>Share a secure link. They sign in with the invited email to join.</p></div><Link2 size={17} /></div>
        {canInvite ? <>
          <form className="workspace-inline-form" onSubmit={inviteMember}>
            <label className="field-label">Account email<input type="email" required maxLength={254} placeholder="teammate@example.com" value={email} onChange={(event) => setEmail(event.target.value)} /></label>
            <button className="button button-dark" disabled={busy}>{busy ? <LoaderCircle className="spin" size={14} /> : <Plus size={14} />} Create invite</button>
          </form>
          {inviteUrl && <div className="workspace-invite-link"><label className="field-label">Invite link<input readOnly value={inviteUrl} onFocus={(event) => event.currentTarget.select()} /></label><button className="button button-outline button-small" onClick={copyInviteLink}>{copied ? <Check size={13} /> : <Link2 size={13} />}{copied ? 'Copied' : 'Copy link'}</button></div>}
          {invites.length > 0 && <div className="workspace-pending-list"><strong>Pending invitations</strong>{invites.map((invite) => <div className="workspace-invite-row" key={invite.id}><span><b>{invite.email}</b><small>Expires {new Date(invite.expiresAt).toLocaleDateString()}</small></span><button className="icon-button row-delete" aria-label={`Revoke invitation for ${invite.email}`} disabled={busy} onClick={() => { void onRevoke(invite) }}><X size={15} /></button></div>)}</div>}
        </> : <div className="workspace-permission-note">Only workspace owners and admins can invite teammates.</div>}
      </section>

      <section className="workspace-modal-section">
        <div className="workspace-section-heading"><div><h3>Create another workspace</h3><p>Keep another location, venue, or team separate.</p></div><Plus size={17} /></div>
        <form className="workspace-inline-form" onSubmit={createWorkspace}>
          <label className="field-label">Workspace name<input required minLength={1} maxLength={80} placeholder="e.g. Downtown Studio" value={workspaceName} onChange={(event) => setWorkspaceName(event.target.value)} /></label>
          <button className="button button-outline" disabled={busy}>{busy ? <LoaderCircle className="spin" size={14} /> : <Plus size={14} />} Create workspace</button>
        </form>
      </section>
      {error && <p className="form-error">{error}</p>}
      <div className="modal-actions"><button className="button button-quiet" onClick={onClose}>Done</button></div>
    </div>
  </Modal>
}

const templateCards = [
  { title: 'The welcome', category: 'HOSPITALITY', color: 'template-peach', icon: <Sparkles size={22} />, copy: 'A warm first impression for every guest.', message: 'You’re in good hands.' },
  { title: 'Good morning', category: 'TEAM & CULTURE', color: 'template-blue', icon: <AudioLines size={22} />, copy: 'Bring the team together, one update at a time.', message: 'A good day starts here.' },
  { title: 'Today’s specials', category: 'FOOD & RETAIL', color: 'template-green', icon: <Clapperboard size={22} />, copy: 'Make the daily menu impossible to miss.', message: 'Fresh & made today.' },
  { title: 'Make it yours', category: 'FROM SCRATCH', color: 'template-lilac', icon: <Plus size={22} />, copy: 'A blank canvas for whatever comes next.', message: 'Your story, on display.' },
]
function Templates({ data, onCreate, onEdit, onDelete, onUseTemplate }: { data: DashboardData; onCreate: () => void; onEdit: (template: SignageTemplate) => void; onDelete: (template: SignageTemplate) => void; onUseTemplate: (name: string) => void }) {
  const cards = [
    ...templateCards.map((template) => ({ ...template, id: template.title, savedTemplate: null })),
    ...data.templates.map((template) => ({
      ...template,
      id: template.id,
      color: template.theme,
      icon: <Sparkles size={22} />,
      copy: template.message,
      savedTemplate: template,
    })),
  ]
  return <div className="view-page">
    <PageTitle eyebrow="A LITTLE INSPIRATION" title="Templates" description="Create reusable signage designs, then use them as a starting point for a playlist." action={<button className="button button-dark" onClick={onCreate}><Plus size={16} /> Create template</button>} />
    <div className="template-grid">{cards.map((template, index) => <article className="template-card" key={template.id}><div className={`template-art ${template.color}`}><span className="template-shape shape-a" /><span className="template-shape shape-b" /><div className="template-mock"><div className="mock-top">{template.icon}<span>{String(index + 1).padStart(2, '0')}</span></div><strong>{template.message}</strong><i /></div></div><div className="template-details"><span>{template.category}</span><h3>{template.title}</h3><p>{template.copy}</p><div className="template-card-actions"><button className="template-link" onClick={() => onUseTemplate(template.title)}>Use as playlist starting point <ArrowRight size={14} /></button>{template.savedTemplate && <span className="template-manage-actions"><button className="button button-outline button-small" onClick={() => onEdit(template.savedTemplate)}>Edit</button><button className="icon-button row-delete" aria-label={`Delete ${template.title}`} title="Delete template" onClick={() => onDelete(template.savedTemplate)}><Trash2 size={15} /></button></span>}</div></div></article>)}</div>
    <div className="templates-note"><Sparkles size={17} /><span>Saved templates are available in your workspace; use one to begin a playlist with that name.</span></div>
  </div>
}

function PageTitle({ eyebrow, title, description, action }: { eyebrow: string; title: string; description: string; action?: React.ReactNode }) {
  return <div className="page-title-row"><div><p className="eyebrow">{eyebrow}</p><h1>{title}</h1><p>{description}</p></div>{action}</div>
}

function ContentModal({ busy, onClose, onSubmit }: { busy: boolean; onClose: () => void; onSubmit: (input: { name: string; url?: string; file?: File; duration: number }) => Promise<void> }) {
  const [mode, setMode] = useState<'link' | 'upload'>('link')
  const [url, setUrl] = useState('')
  const [name, setName] = useState('')
  const [duration, setDuration] = useState(12)
  const [file, setFile] = useState<File | undefined>()
  const [imageSrc, setImageSrc] = useState('')
  const [crop, setCrop] = useState({ x: 0, y: 0 })
  const [zoom, setZoom] = useState(1)
  const [aspect, setAspect] = useState(16 / 9)
  const [cropArea, setCropArea] = useState<Area | null>(null)
  const [error, setError] = useState('')
  useEffect(() => () => {
    if (imageSrc) URL.revokeObjectURL(imageSrc)
  }, [imageSrc])

  async function submit(event: FormEvent) {
    event.preventDefault()
    setError('')
    if (mode === 'link') {
      try {
        const parsed = new URL(url)
        if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error()
      } catch {
        setError('Enter a valid http or https link.')
        return
      }
      await onSubmit({ name, url, duration })
    } else {
      if (!file) { setError('Choose a file to upload.'); return }
      if (file.type.startsWith('image/') && !cropArea) { setError('Wait for the crop preview to load, then add your image.'); return }
      try {
        const uploadFile = cropArea ? await cropImage(file, cropArea) : file
        await onSubmit({ name, file: uploadFile, duration })
      } catch (issue) {
        setError(`Could not crop this image: ${(issue as Error).message}`)
      }
    }
  }
  function chooseFile(event: React.ChangeEvent<HTMLInputElement>) {
    const selected = event.target.files?.[0]
    if (!selected) return
    setFile(selected)
    setCrop({ x: 0, y: 0 })
    setZoom(1)
    setCropArea(null)
    setImageSrc(selected.type.startsWith('image/') ? URL.createObjectURL(selected) : '')
  }

  return <Modal title="Add to your library" description="Bring the things you want to share onto your screens." onClose={onClose}>
    <form className="modal-form" onSubmit={submit}>
      <div className="modal-tabs"><button type="button" className={mode === 'link' ? 'modal-tab-active' : ''} onClick={() => setMode('link')}><Link2 size={15} /> Add a link</button><button type="button" className={mode === 'upload' ? 'modal-tab-active' : ''} onClick={() => setMode('upload')}><Upload size={15} /> Upload a file</button></div>
      {mode === 'link' ? <label className="field-label">Content URL<input autoFocus type="url" required placeholder="Paste a YouTube, Slides, or media link" value={url} onChange={(event) => setUrl(event.target.value)} /><small>Supports YouTube, Google Slides, images, video, and audio URLs.</small></label> :
        <>
          <label className="upload-zone"><input type="file" accept="image/*,video/*,audio/*" onChange={chooseFile} /><span className="upload-icon"><Upload size={19} /></span><strong>{file?.name ?? 'Choose a file to upload'}</strong><small>{file ? `${(file.size / (1024 * 1024)).toFixed(1)} MB · ${file.type || 'media'}` : cloudConfigured ? 'Images, video, or audio · stored in your cloud' : 'Images, video, or audio · demo limit 3 MB'}</small></label>
          {imageSrc && <div className="crop-editor">
            <div className="cropper-frame"><Cropper image={imageSrc} crop={crop} zoom={zoom} aspect={aspect} onCropChange={setCrop} onZoomChange={setZoom} onCropComplete={(_area, pixels) => setCropArea(pixels)} /></div>
            <div className="crop-controls"><span className="crop-label">CROP SHAPE</span><div className="crop-ratios">{[{ label: '16:9', value: 16 / 9 }, { label: '4:3', value: 4 / 3 }, { label: '1:1', value: 1 }, { label: '9:16', value: 9 / 16 }].map((ratio) => <button key={ratio.label} type="button" className={aspect === ratio.value ? 'crop-ratio-active' : ''} onClick={() => { setAspect(ratio.value); setCropArea(null) }}>{ratio.label}</button>)}</div></div>
            <label className="zoom-control">Zoom <input type="range" min="1" max="3" step="0.05" value={zoom} onChange={(event) => { setZoom(Number(event.target.value)); setCropArea(null) }} /><span>{zoom.toFixed(1)}×</span></label>
          </div>}
        </>}
      <label className="field-label">Display name <span className="optional-label">OPTIONAL</span><input placeholder="Give this a name" value={name} onChange={(event) => setName(event.target.value)} /></label>
      <label className="field-label">Display time <span className="optional-label">SECONDS</span><input type="number" min="5" max="3600" value={duration} onChange={(event) => setDuration(Math.max(5, Number(event.target.value)))} /></label>
      {error && <p className="form-error">{error}</p>}
      <div className="modal-actions"><button type="button" className="button button-quiet" onClick={onClose}>Cancel</button><button type="submit" className="button button-dark" disabled={busy}>{busy ? <LoaderCircle className="spin" size={15} /> : <Plus size={15} />} Add content</button></div>
    </form>
  </Modal>
}

function PlaylistModal({ assets, busy, initialName, playlist, onClose, onSubmit }: { assets: MediaAsset[]; busy: boolean; initialName: string; playlist: Playlist | null; onClose: () => void; onSubmit: (name: string, assetIds: string[], playlistId?: string) => void }) {
  const [name, setName] = useState(playlist?.name ?? initialName)
  const [selected, setSelected] = useState<string[]>(playlist?.assetIds ?? [])
  return <Modal title={playlist ? 'Edit playlist' : 'Create a playlist'} description="Pick the content you want to share, then publish it to a screen." onClose={onClose}>
    <form className="modal-form" onSubmit={(event) => { event.preventDefault(); onSubmit(name.trim() || 'Untitled playlist', selected, playlist?.id) }}>
      <label className="field-label">Playlist name<input autoFocus required placeholder="e.g. Front desk welcome" value={name} onChange={(event) => setName(event.target.value)} /></label>
      <div className="selection-heading"><span>YOUR CONTENT</span><span>{selected.length} selected</span></div>
      <div className="selectable-assets">{assets.length ? assets.map((asset) => <label key={asset.id} className={`selectable-asset ${selected.includes(asset.id) ? 'asset-selected' : ''}`}><input type="checkbox" checked={selected.includes(asset.id)} onChange={(event) => setSelected((current) => event.target.checked ? [...current, asset.id] : current.filter((id) => id !== asset.id))} /><span className={`asset-icon asset-${asset.type}`}>{assetIcon(asset.type)}</span><span><strong>{asset.name}</strong><small>{capitalize(asset.type)} · {asset.duration}s</small></span><span className="checkmark"><Check size={13} /></span></label>) : <div className="no-assets-note">Add a piece of content first, then come back to build your playlist.</div>}</div>
      <div className="modal-actions"><button type="button" className="button button-quiet" onClick={onClose}>Cancel</button><button type="submit" className="button button-dark" disabled={busy}>{busy ? <LoaderCircle className="spin" size={15} /> : <Plus size={15} />} {playlist ? 'Save changes' : 'Create playlist'}</button></div>
    </form>
  </Modal>
}

function PairModal({ busy, locations, onClose, onSubmit }: { busy: boolean; locations: string[]; onClose: () => void; onSubmit: (code: string, name: string, location: string) => Promise<void> }) {
  const [code, setCode] = useState('')
  const [name, setName] = useState('')
  const [location, setLocation] = useState(locations[0] ?? 'Unassigned')
  const [customLocation, setCustomLocation] = useState('')
  const [error, setError] = useState('')
  const chosenLocation = location === '__new__' ? customLocation.trim() : location
  const availableLocations = [...new Set(locations)].filter((item) => item !== 'Unassigned')
  return <Modal title="Pair a screen" description="Open the player on your TV or another browser tab, then enter its code." onClose={onClose}>
    <form className="modal-form" onSubmit={async (event) => { event.preventDefault(); setError(''); try { await onSubmit(code, name.trim() || 'New screen', chosenLocation || 'Unassigned') } catch (issue) { setError((issue as Error).message) } }}>
      <div className="pair-steps"><div className="pair-step"><span>1</span><p>On your TV, open <a href="/player" target="_blank" rel="noreferrer">this player link <ArrowUpRight size={12} /></a>.</p></div><div className="pair-step"><span>2</span><p>Enter the eight-character pairing code displayed on the TV below.</p></div></div>
      <label className="field-label">Pairing code<input autoFocus required minLength={8} maxLength={8} placeholder="e.g. A3F8Q2KD" value={code} onChange={(event) => setCode(event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))} /></label>
      <label className="field-label">Give this screen a name<input required placeholder="e.g. Front lobby TV" value={name} onChange={(event) => setName(event.target.value)} /></label>
      <label className="field-label">Room<select value={location} onChange={(event) => setLocation(event.target.value)}><option value="Unassigned">Unassigned</option>{availableLocations.map((item) => <option key={item} value={item}>{item}</option>)}<option value="__new__">+ Create a room…</option></select></label>
      {location === '__new__' && <label className="field-label">New room<input autoFocus required maxLength={80} placeholder="e.g. Conference room one" value={customLocation} onChange={(event) => setCustomLocation(event.target.value)} /></label>}
      {error && <p className="form-error">{error}</p>}
      {!cloudConfigured && <p className="demo-warning"><Cloud size={15} /> Demo pairing works in this browser only. For a TV on another device, follow the Supabase cloud setup in README.</p>}
      <div className="modal-actions"><button type="button" className="button button-quiet" onClick={onClose}>Cancel</button><button type="submit" className="button button-dark" disabled={busy}>{busy ? <LoaderCircle className="spin" size={15} /> : <Link2 size={15} />} Pair screen</button></div>
    </form>
  </Modal>
}

function MoveScreenModal({ device, locations, busy, onClose, onSubmit }: { device: ScreenDevice; locations: string[]; busy: boolean; onClose: () => void; onSubmit: (location: string) => void }) {
  const [location, setLocation] = useState(device.location)
  const [customLocation, setCustomLocation] = useState('')
  const chosenLocation = location === '__new__' ? customLocation.trim() : location
  const availableLocations = [...new Set(locations.includes('Unassigned') ? locations : ['Unassigned', ...locations])]
  return <Modal title={`Move ${device.name}`} description="Choose an existing room or create a new one." onClose={onClose}>
    <form className="modal-form" onSubmit={(event) => { event.preventDefault(); if (chosenLocation) onSubmit(chosenLocation) }}>
      <label className="field-label">Room<select value={location} onChange={(event) => setLocation(event.target.value)}>{availableLocations.map((item) => <option key={item} value={item}>{item}</option>)}<option value="__new__">+ Create a room…</option></select></label>
      {location === '__new__' && <label className="field-label">New room<input autoFocus required maxLength={80} placeholder="e.g. Conference room one" value={customLocation} onChange={(event) => setCustomLocation(event.target.value)} /></label>}
      <div className="modal-actions"><button type="button" className="button button-quiet" onClick={onClose}>Cancel</button><button type="submit" className="button button-dark" disabled={busy || !chosenLocation}>{busy ? <LoaderCircle className="spin" size={15} /> : <MapPin size={15} />} Move screen</button></div>
    </form>
  </Modal>
}

function TemplateModal({ busy, template, onClose, onSubmit }: { busy: boolean; template: SignageTemplate | null; onClose: () => void; onSubmit: (template: Omit<SignageTemplate, 'id' | 'createdAt'>, templateId?: string) => Promise<void> }) {
  const [title, setTitle] = useState(template?.title ?? '')
  const [category, setCategory] = useState(template?.category ?? '')
  const [message, setMessage] = useState(template?.message ?? '')
  const [theme, setTheme] = useState<SignageTemplate['theme']>(template?.theme ?? 'template-green')
  return <Modal title={template ? 'Edit template' : 'Create a template'} description="Save a reusable look and headline for your signage." onClose={onClose}>
    <form className="modal-form" onSubmit={(event) => { event.preventDefault(); void onSubmit({ title: title.trim(), category: category.trim() || 'MY TEMPLATES', message: message.trim(), theme }, template?.id) }}>
      <label className="field-label">Template name<input autoFocus required maxLength={100} placeholder="e.g. Weekly team update" value={title} onChange={(event) => setTitle(event.target.value)} /></label>
      <label className="field-label">Category<input maxLength={80} placeholder="e.g. TEAM & CULTURE" value={category} onChange={(event) => setCategory(event.target.value)} /></label>
      <label className="field-label">Headline or message<textarea required maxLength={160} rows={3} placeholder="Write the message shown in your design preview" value={message} onChange={(event) => setMessage(event.target.value)} /></label>
      <label className="field-label">Color theme<select value={theme} onChange={(event) => setTheme(event.target.value as SignageTemplate['theme'])}><option value="template-green">Sage</option><option value="template-peach">Peach</option><option value="template-blue">Blue</option><option value="template-lilac">Lilac</option></select></label>
      <div className="modal-actions"><button type="button" className="button button-quiet" onClick={onClose}>Cancel</button><button type="submit" className="button button-dark" disabled={busy}>{busy ? <LoaderCircle className="spin" size={15} /> : <Plus size={15} />} {template ? 'Save changes' : 'Save template'}</button></div>
    </form>
  </Modal>
}

function AuthScreen({ client }: { client: SupabaseClient }) {
  const [mode, setMode] = useState<'sign-in' | 'sign-up'>('sign-in')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [feedback, setFeedback] = useState<{ tone: 'error' | 'success'; message: string } | null>(null)
  const inviteToken = new URLSearchParams(window.location.search).get('invite')

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setBusy(true)
    setFeedback(null)
    try {
      if (mode === 'sign-up') {
        const { data, error } = await client.auth.signUp({
          email: email.trim(),
          password,
          options: { emailRedirectTo: inviteToken ? `${window.location.origin}/?invite=${encodeURIComponent(inviteToken)}` : window.location.origin },
        })
        if (error) throw error
        if (!data.session) {
          setFeedback({ tone: 'success', message: 'Check your email and follow the confirmation link to finish creating your account.' })
        }
      } else {
        const { error } = await client.auth.signInWithPassword({ email: email.trim(), password })
        if (error) throw error
      }
    } catch (error) {
      setFeedback({ tone: 'error', message: error instanceof Error ? error.message : 'Authentication failed. Please try again.' })
    } finally {
      setBusy(false)
    }
  }

  return <div className="auth-page">
    <div className="auth-side">
      <a className="brand auth-brand" href="/"><span className="brand-mark"><Sparkles size={18} /></span><span>luma<span className="brand-light">screen</span></span></a>
      <div className="auth-art"><span className="auth-sun" /><div className="auth-tv"><div><small>GOOD THINGS</small><strong>are happening<br />here.</strong></div></div><div className="auth-orbit orbit-one" /><div className="auth-orbit orbit-two" /><span className="auth-twinkle">✳</span></div>
      <div className="auth-quote"><p>“A little more life<br />on every screen.”</p><span>YOUR SPACES, MADE BRIGHTER</span></div>
    </div>
    <div className="auth-main">
      <form className="auth-form" onSubmit={(event) => void submit(event)}>
        <span className="eyebrow">WELCOME TO LUMASCREEN</span>
        <h1>{inviteToken ? mode === 'sign-in' ? 'Join your workspace.' : 'Create an account to join.' : mode === 'sign-in' ? 'Good to see you.' : 'Create your account.'}</h1>
        <p>{inviteToken ? 'Use the email address this invite was sent to.' : mode === 'sign-in' ? 'Sign in to manage your screens and content.' : 'Create an account to start managing your screens.'}</p>
        <label className="field-label">Email address<input type="email" autoComplete="email" required value={email} onChange={(event) => setEmail(event.target.value)} /></label>
        <label className="field-label">Password<input type="password" autoComplete={mode === 'sign-in' ? 'current-password' : 'new-password'} minLength={mode === 'sign-up' ? 6 : undefined} required value={password} onChange={(event) => setPassword(event.target.value)} /></label>
        {feedback && <p className={`auth-feedback auth-feedback-${feedback.tone}`} role={feedback.tone === 'error' ? 'alert' : 'status'}>{feedback.message}</p>}
        <button type="submit" className="button button-dark auth-submit" disabled={busy}>
          {busy ? <LoaderCircle className="spin" size={16} /> : <>{mode === 'sign-in' ? 'Sign in' : 'Create account'} <ArrowRight size={16} /></>}
        </button>
        <p className="auth-switch">
          {mode === 'sign-in' ? 'New to LumaScreen?' : 'Already have an account?'}{' '}
          <button type="button" onClick={() => { setMode(mode === 'sign-in' ? 'sign-up' : 'sign-in'); setFeedback(null) }}>
            {mode === 'sign-in' ? 'Create an account' : 'Sign in'}
          </button>
        </p>
        <div className="auth-secure"><ShieldCheck size={15} /> Your content stays in your workspace.</div>
      </form>
    </div>
  </div>
}

function PlayerApp() {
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

function Modal({ title, description, onClose, children, className = '' }: { title: string; description: string; onClose: () => void; children: React.ReactNode; className?: string }) {
  useEffect(() => {
    function onKey(event: KeyboardEvent) { if (event.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  return <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}><section className={`modal-card ${className}`} role="dialog" aria-modal="true" aria-labelledby="modal-heading"><div className="modal-heading"><div><span className="eyebrow">LUMASCREEN STUDIO</span><h2 id="modal-heading">{title}</h2><p>{description}</p></div><button className="icon-button modal-close" aria-label="Close" onClick={onClose}><X size={19} /></button></div>{children}</section></div>
}

function EmptyInline({ icon, title, text, action, onClick }: { icon: React.ReactNode; title: string; text: string; action: string; onClick: () => void }) {
  return <div className="empty-inline"><span className="empty-inline-icon">{icon}</span><strong>{title}</strong><p>{text}</p><button onClick={onClick}>{action} <ArrowRight size={13} /></button></div>
}

function Toast({ notice, onClose }: { notice: Notice; onClose: () => void }) {
  return <div className={`toast toast-${notice.tone}`} role="status"><span>{notice.tone === 'success' ? <Check size={17} /> : notice.tone === 'error' ? <X size={17} /> : <CircleHelp size={17} />}</span>{notice.text}<button className="icon-button" aria-label="Dismiss notification" onClick={onClose}><X size={15} /></button></div>
}

function fileType(file: File): MediaType {
  if (file.type.startsWith('video/')) return 'video'
  if (file.type.startsWith('audio/')) return 'audio'
  return 'image'
}

function fileAsDataUrl(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('Could not read this file.'))
    reader.onerror = () => reject(new Error('Could not read this file.'))
    reader.readAsDataURL(file)
  })
}

function cropImage(file: File, area: Area) {
  return new Promise<File>((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file)
    const image = new Image()
    image.onload = () => {
      URL.revokeObjectURL(objectUrl)
      const canvas = document.createElement('canvas')
      canvas.width = Math.round(area.width)
      canvas.height = Math.round(area.height)
      const context = canvas.getContext('2d')
      if (!context) {
        reject(new Error('Your browser could not prepare the image crop.'))
        return
      }
      context.drawImage(image, area.x, area.y, area.width, area.height, 0, 0, canvas.width, canvas.height)
      canvas.toBlob((blob) => {
        if (!blob) {
          reject(new Error('Your browser could not export the cropped image.'))
          return
        }
        const type = blob.type || 'image/png'
        const extension = type === 'image/jpeg' ? 'jpg' : type.split('/')[1] || 'png'
        const baseName = file.name.replace(/\.[^.]+$/, '')
        resolve(new File([blob], `${baseName}-cropped.${extension}`, { type }))
      }, file.type === 'image/jpeg' || file.type === 'image/webp' ? file.type : 'image/png', 0.92)
    }
    image.onerror = () => {
      URL.revokeObjectURL(objectUrl)
      reject(new Error('The selected image could not be opened.'))
    }
    image.src = objectUrl
  })
}

function assetIcon(type: MediaType) {
  if (type === 'image') return <FileImage size={16} />
  if (type === 'audio') return <Music2 size={16} />
  if (type === 'slides') return <LayoutTemplate size={16} />
  if (type === 'youtube') return <Play size={16} />
  return <Film size={16} />
}

function capitalize(value: string) { return value.charAt(0).toUpperCase() + value.slice(1) }
function timeAgo(value: string) {
  const minutes = Math.max(1, Math.floor((Date.now() - new Date(value).getTime()) / 60_000))
  if (minutes < 60) return `${minutes}m ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h ago`
  return `${Math.floor(hours / 24)}d ago`
}

export default App
