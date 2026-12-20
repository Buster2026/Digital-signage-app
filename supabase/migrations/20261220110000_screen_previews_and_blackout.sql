alter table public.devices
  add column current_media_id uuid references public.media_assets (id) on delete set null;

create index devices_current_media_id_idx on public.devices (current_media_id);

alter table public.devices
  drop constraint devices_playback_state_check,
  add constraint devices_playback_state_check
    check (playback_state in ('playing', 'paused', 'black')),
  drop constraint devices_playback_command_check,
  add constraint devices_playback_command_check
    check (playback_command is null or playback_command in ('play', 'pause', 'next', 'previous', 'black'));

drop policy if exists "Workspace members update paired devices" on public.devices;
create policy "Workspace members update paired devices"
  on public.devices for update to authenticated
  using (public.is_workspace_member(workspace_id))
  with check (
    public.is_workspace_member(workspace_id)
    and (
      playlist_id is null
      or exists (
        select 1 from public.playlists as playlist
        where playlist.id = devices.playlist_id
          and playlist.workspace_id = devices.workspace_id
      )
    )
    and (
      current_media_id is null
      or exists (
        select 1
        from public.playlist_items as item
        join public.playlists as playlist on playlist.id = item.playlist_id
        where item.media_id = devices.current_media_id
          and item.playlist_id = devices.playlist_id
          and playlist.workspace_id = devices.workspace_id
      )
    )
  );
