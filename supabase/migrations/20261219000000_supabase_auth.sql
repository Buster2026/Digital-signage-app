alter table public.media_assets
  alter column owner_id set default (auth.uid()::text);

alter table public.playlists
  alter column owner_id set default (auth.uid()::text);

alter table public.signage_templates
  alter column owner_id set default (auth.uid()::text);

drop policy if exists "Owners manage their media" on public.media_assets;
drop policy if exists "Owners manage their playlists" on public.playlists;
drop policy if exists "Owners manage playlist items" on public.playlist_items;
drop policy if exists "Owners view and update paired devices" on public.devices;
drop policy if exists "Owners update paired devices" on public.devices;
drop policy if exists "Owners delete paired devices" on public.devices;
drop policy if exists "Owners manage their signage templates" on public.signage_templates;
drop policy if exists "Owners upload signage media" on storage.objects;
drop policy if exists "Owners replace signage media" on storage.objects;
drop policy if exists "Owners delete signage media" on storage.objects;

create policy "Owners manage their media"
  on public.media_assets for all to authenticated
  using (owner_id = (select auth.uid()::text))
  with check (owner_id = (select auth.uid()::text));

create policy "Owners manage their playlists"
  on public.playlists for all to authenticated
  using (owner_id = (select auth.uid()::text))
  with check (owner_id = (select auth.uid()::text));

create policy "Owners manage playlist items"
  on public.playlist_items for all to authenticated
  using (exists (
    select 1 from public.playlists
    where playlists.id = playlist_items.playlist_id
      and playlists.owner_id = (select auth.uid()::text)
  ))
  with check (exists (
    select 1 from public.playlists
    join public.media_assets on media_assets.id = playlist_items.media_id
    where playlists.id = playlist_items.playlist_id
      and playlists.owner_id = (select auth.uid()::text)
      and media_assets.owner_id = (select auth.uid()::text)
  ));

create policy "Owners view and update paired devices"
  on public.devices for select to authenticated
  using (owner_id = (select auth.uid()::text));

create policy "Owners update paired devices"
  on public.devices for update to authenticated
  using (owner_id = (select auth.uid()::text))
  with check (
    owner_id = (select auth.uid()::text)
    and (
      playlist_id is null
      or exists (
        select 1 from public.playlists
        where playlists.id = devices.playlist_id
          and playlists.owner_id = (select auth.uid()::text)
      )
    )
  );

create policy "Owners delete paired devices"
  on public.devices for delete to authenticated
  using (owner_id = (select auth.uid()::text));

create policy "Owners manage their signage templates"
  on public.signage_templates for all to authenticated
  using (owner_id = (select auth.uid()::text))
  with check (owner_id = (select auth.uid()::text));

create policy "Owners upload signage media"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'signage-media'
    and (storage.foldername(name))[1] = (select auth.uid()::text)
  );

create policy "Owners replace signage media"
  on storage.objects for update to authenticated
  using (
    bucket_id = 'signage-media'
    and (storage.foldername(name))[1] = (select auth.uid()::text)
  )
  with check (
    bucket_id = 'signage-media'
    and (storage.foldername(name))[1] = (select auth.uid()::text)
  );

create policy "Owners delete signage media"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'signage-media'
    and (storage.foldername(name))[1] = (select auth.uid()::text)
  );

create or replace function public.approve_device(
  p_code text,
  p_name text,
  p_location text default 'Unassigned'
)
returns table (id uuid, name text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  user_id text := auth.uid()::text;
begin
  if auth.role() <> 'authenticated' or user_id is null then
    raise exception 'Sign in to pair a screen.' using errcode = '42501';
  end if;
  if p_code !~ '^[A-HJ-NP-Z2-9]{8}$' then
    raise exception 'Enter the eight-character code shown on the player.' using errcode = '22023';
  end if;
  if p_name is null or char_length(trim(p_name)) not between 1 and 120 then
    raise exception 'Give this screen a valid name.' using errcode = '22023';
  end if;

  update public.devices as device
  set owner_id = user_id,
      name = trim(p_name),
      location = coalesce(nullif(trim(p_location), ''), 'Unassigned'),
      status = 'paired',
      player_token = gen_random_uuid(),
      pairing_expires_at = now() + interval '10 minutes'
  where device.pairing_code = upper(trim(p_code))
    and device.status = 'pending'
    and device.pairing_expires_at > now()
  returning device.id, device.name into id, name;

  if not found then
    raise exception 'That code has expired or has already been used. Refresh the player to get a new code.' using errcode = '22023';
  end if;
  return next;
end;
$$;

revoke all on function public.approve_device(text, text, text) from public, anon;
grant execute on function public.approve_device(text, text, text) to authenticated;
