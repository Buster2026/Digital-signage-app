create extension if not exists pgcrypto;

create table public.media_assets (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  title text not null check (char_length(title) between 1 and 200),
  type text not null check (type in ('image', 'video', 'audio', 'youtube', 'slides')),
  source_url text not null,
  duration_seconds integer not null default 12 check (duration_seconds between 5 and 3600),
  created_at timestamptz not null default now()
);

create table public.playlists (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 120),
  created_at timestamptz not null default now()
);

create table public.playlist_items (
  id uuid primary key default gen_random_uuid(),
  playlist_id uuid not null references public.playlists (id) on delete cascade,
  media_id uuid not null references public.media_assets (id) on delete cascade,
  position integer not null default 0 check (position >= 0),
  created_at timestamptz not null default now(),
  unique (playlist_id, position)
);

create table public.devices (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid references auth.users (id) on delete cascade,
  name text not null default 'New screen' check (char_length(name) between 1 and 120),
  status text not null default 'pending' check (status in ('pending', 'paired')),
  pairing_code text unique check (pairing_code is null or pairing_code ~ '^[A-HJ-NP-Z2-9]{8}$'),
  pairing_expires_at timestamptz,
  player_token uuid unique,
  playlist_id uuid references public.playlists (id) on delete set null,
  last_seen_at timestamptz,
  created_at timestamptz not null default now(),
  constraint paired_devices_have_owner_and_token check (
    status = 'pending' or (owner_id is not null and player_token is not null)
  )
);

grant usage on schema public to authenticated, service_role;
grant select, insert, update, delete on public.media_assets, public.playlists, public.playlist_items, public.devices to authenticated;
grant all on public.media_assets, public.playlists, public.playlist_items, public.devices to service_role;

create index media_assets_owner_created_idx on public.media_assets (owner_id, created_at desc);
create index playlists_owner_created_idx on public.playlists (owner_id, created_at desc);
create index playlist_items_playlist_position_idx on public.playlist_items (playlist_id, position);
create index devices_owner_created_idx on public.devices (owner_id, created_at desc);
create index devices_pairing_expiry_idx on public.devices (pairing_expires_at) where status = 'pending';

alter table public.media_assets enable row level security;
alter table public.playlists enable row level security;
alter table public.playlist_items enable row level security;
alter table public.devices enable row level security;

create policy "Owners manage their media"
  on public.media_assets for all to authenticated
  using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));

create policy "Owners manage their playlists"
  on public.playlists for all to authenticated
  using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));

create policy "Owners manage playlist items"
  on public.playlist_items for all to authenticated
  using (exists (
    select 1 from public.playlists
    where playlists.id = playlist_items.playlist_id
      and playlists.owner_id = (select auth.uid())
  ))
  with check (exists (
    select 1 from public.playlists
    join public.media_assets on media_assets.id = playlist_items.media_id
    where playlists.id = playlist_items.playlist_id
      and playlists.owner_id = (select auth.uid())
      and media_assets.owner_id = (select auth.uid())
  ));

create policy "Owners view and update paired devices"
  on public.devices for select to authenticated
  using (owner_id = (select auth.uid()));

create policy "Owners update paired devices"
  on public.devices for update to authenticated
  using (owner_id = (select auth.uid()))
  with check (
    owner_id = (select auth.uid())
    and (
      playlist_id is null
      or exists (
        select 1 from public.playlists
        where playlists.id = devices.playlist_id
          and playlists.owner_id = (select auth.uid())
      )
    )
  );

create policy "Owners delete paired devices"
  on public.devices for delete to authenticated
  using (owner_id = (select auth.uid()));

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'signage-media',
  'signage-media',
  true,
  524288000,
  array['image/*', 'video/*', 'audio/*']
)
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

create policy "Owners upload signage media"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'signage-media'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

create policy "Owners replace signage media"
  on storage.objects for update to authenticated
  using (
    bucket_id = 'signage-media'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  )
  with check (
    bucket_id = 'signage-media'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

create policy "Owners delete signage media"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'signage-media'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );
