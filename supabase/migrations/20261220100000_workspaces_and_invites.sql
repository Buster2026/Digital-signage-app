create table public.workspaces (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 80),
  created_by text not null,
  created_at timestamptz not null default now()
);

create table public.workspace_members (
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  user_id text not null,
  email text not null default '',
  role text not null check (role in ('owner', 'admin', 'member')),
  created_at timestamptz not null default now(),
  primary key (workspace_id, user_id)
);

with account_sources as (
  select id::text as user_id, email from auth.users
  union all
  select owner_id, null::text from public.media_assets where owner_id is not null
  union all
  select owner_id, null::text from public.playlists where owner_id is not null
  union all
  select owner_id, null::text from public.devices where owner_id is not null
  union all
  select owner_id, null::text from public.signage_templates where owner_id is not null
), accounts as (
  select user_id, max(email) as email
  from account_sources
  where user_id is not null
  group by user_id
)
insert into public.workspaces (name, created_by)
select coalesce(nullif(left(split_part(coalesce(email, ''), '@', 1), 68), ''), 'My') || ' Studio', user_id
from accounts;

insert into public.workspace_members (workspace_id, user_id, email, role)
select workspace.id, workspace.created_by, coalesce(account.email, ''), 'owner'
from public.workspaces as workspace
left join auth.users as account on account.id::text = workspace.created_by;

alter table public.media_assets
  add column workspace_id uuid references public.workspaces (id) on delete cascade;
alter table public.playlists
  add column workspace_id uuid references public.workspaces (id) on delete cascade;
alter table public.devices
  add column workspace_id uuid references public.workspaces (id) on delete cascade;
alter table public.signage_templates
  add column workspace_id uuid references public.workspaces (id) on delete cascade;

update public.media_assets as asset
set workspace_id = workspace.id
from public.workspaces as workspace
where workspace.created_by = asset.owner_id;

update public.playlists as playlist
set workspace_id = workspace.id
from public.workspaces as workspace
where workspace.created_by = playlist.owner_id;

update public.devices as device
set workspace_id = workspace.id
from public.workspaces as workspace
where workspace.created_by = device.owner_id;

update public.signage_templates as template
set workspace_id = workspace.id
from public.workspaces as workspace
where workspace.created_by = template.owner_id;

alter table public.media_assets alter column workspace_id set not null;
alter table public.playlists alter column workspace_id set not null;
alter table public.signage_templates alter column workspace_id set not null;
alter table public.devices
  add constraint devices_paired_workspace_required
  check (status = 'pending' or workspace_id is not null);

create index workspace_members_user_created_idx on public.workspace_members (user_id, created_at);
create index media_assets_workspace_created_idx on public.media_assets (workspace_id, created_at desc);
create index playlists_workspace_created_idx on public.playlists (workspace_id, created_at desc);
create index devices_workspace_created_idx on public.devices (workspace_id, created_at desc);
create index signage_templates_workspace_created_idx on public.signage_templates (workspace_id, created_at desc);

create table public.workspace_invites (
  id uuid primary key default gen_random_uuid(),
  token uuid not null unique default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  email text not null check (email = lower(trim(email)) and email ~ '^[^@]+@[^@]+$'),
  role text not null default 'member' check (role = 'member'),
  invited_by text not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '7 days'),
  accepted_at timestamptz,
  accepted_by text
);

create index workspace_invites_workspace_created_idx
  on public.workspace_invites (workspace_id, created_at desc);

create or replace function public.is_workspace_member(p_workspace_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1
    from public.workspace_members as membership
    where membership.workspace_id = p_workspace_id
      and membership.user_id = auth.uid()::text
  );
$$;

create or replace function public.can_manage_workspace(p_workspace_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1
    from public.workspace_members as membership
    where membership.workspace_id = p_workspace_id
      and membership.user_id = auth.uid()::text
      and membership.role in ('owner', 'admin')
  );
$$;

revoke all on function public.is_workspace_member(uuid) from public, anon;
revoke all on function public.can_manage_workspace(uuid) from public, anon;
grant execute on function public.is_workspace_member(uuid) to authenticated;
grant execute on function public.can_manage_workspace(uuid) to authenticated;

create or replace function public.create_workspace(p_name text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  new_workspace_id uuid;
  clean_name text := trim(coalesce(p_name, ''));
  current_user_id text := auth.uid()::text;
begin
  if current_user_id is null then
    raise exception 'Sign in to create a workspace.' using errcode = '42501';
  end if;
  if char_length(clean_name) not between 1 and 80 then
    raise exception 'Workspace names must be between 1 and 80 characters.' using errcode = '22023';
  end if;

  insert into public.workspaces (name, created_by)
  values (clean_name, current_user_id)
  returning id into new_workspace_id;

  insert into public.workspace_members (workspace_id, user_id, email, role)
  values (
    new_workspace_id,
    current_user_id,
    coalesce(auth.jwt()->>'email', ''),
    'owner'
  );

  return jsonb_build_object('id', new_workspace_id, 'name', clean_name, 'role', 'owner');
end;
$$;

create or replace function public.accept_workspace_invite(p_token uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  invite public.workspace_invites%rowtype;
  current_user_id text := auth.uid()::text;
  current_email text := lower(trim(coalesce(auth.jwt()->>'email', '')));
  workspace_name text;
begin
  if current_user_id is null or current_email = '' then
    raise exception 'Sign in with the invited email address to join this workspace.' using errcode = '42501';
  end if;

  select * into invite
  from public.workspace_invites
  where token = p_token
    and accepted_at is null
    and expires_at > now()
  for update;

  if not found then
    raise exception 'This workspace invitation has expired or was already used.' using errcode = '22023';
  end if;
  if invite.email <> current_email then
    raise exception 'Sign in with the email address this invitation was sent to.' using errcode = '42501';
  end if;

  select name into workspace_name
  from public.workspaces
  where id = invite.workspace_id;
  if not found then
    raise exception 'The invited workspace no longer exists.' using errcode = '22023';
  end if;

  insert into public.workspace_members (workspace_id, user_id, email, role)
  values (invite.workspace_id, current_user_id, current_email, invite.role)
  on conflict (workspace_id, user_id) do nothing;

  update public.workspace_invites
  set accepted_at = now(),
      accepted_by = current_user_id
  where id = invite.id;

  return jsonb_build_object('workspace_id', invite.workspace_id, 'workspace_name', workspace_name);
end;
$$;

revoke all on function public.create_workspace(text) from public, anon;
revoke all on function public.accept_workspace_invite(uuid) from public, anon;
grant execute on function public.create_workspace(text) to authenticated;
grant execute on function public.accept_workspace_invite(uuid) to authenticated;

create or replace function public.create_default_workspace_for_user()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  new_workspace_id uuid;
  workspace_name text := coalesce(
    nullif(left(split_part(coalesce(new.email, ''), '@', 1), 68), ''),
    'My'
  ) || ' Studio';
begin
  insert into public.workspaces (name, created_by)
  values (workspace_name, new.id::text)
  returning id into new_workspace_id;

  insert into public.workspace_members (workspace_id, user_id, email, role)
  values (new_workspace_id, new.id::text, coalesce(new.email, ''), 'owner');
  return new;
end;
$$;

revoke all on function public.create_default_workspace_for_user() from public, anon;
create trigger on_auth_user_created_create_workspace
  after insert on auth.users
  for each row execute function public.create_default_workspace_for_user();

grant select, insert, update, delete on public.workspaces, public.workspace_members, public.workspace_invites to authenticated;
grant all on public.workspaces, public.workspace_members, public.workspace_invites to service_role;

alter table public.workspaces enable row level security;
alter table public.workspace_members enable row level security;
alter table public.workspace_invites enable row level security;

create policy "Workspace members can view their workspaces"
  on public.workspaces for select to authenticated
  using (public.is_workspace_member(id));

create policy "Workspace managers can update workspace details"
  on public.workspaces for update to authenticated
  using (public.can_manage_workspace(id))
  with check (public.can_manage_workspace(id));

create policy "Workspace members can view the member list"
  on public.workspace_members for select to authenticated
  using (public.is_workspace_member(workspace_id) or user_id = (select auth.uid()::text));

create policy "Workspace managers can view invitations"
  on public.workspace_invites for select to authenticated
  using (public.can_manage_workspace(workspace_id));

create policy "Workspace managers can create invitations"
  on public.workspace_invites for insert to authenticated
  with check (
    public.can_manage_workspace(workspace_id)
    and invited_by = (select auth.uid()::text)
    and expires_at > now()
    and accepted_at is null
  );

create policy "Workspace managers can revoke invitations"
  on public.workspace_invites for delete to authenticated
  using (public.can_manage_workspace(workspace_id));

drop policy if exists "Owners manage their media" on public.media_assets;
drop policy if exists "Owners manage their playlists" on public.playlists;
drop policy if exists "Owners manage playlist items" on public.playlist_items;
drop policy if exists "Owners view and update paired devices" on public.devices;
drop policy if exists "Owners update paired devices" on public.devices;
drop policy if exists "Owners delete paired devices" on public.devices;
drop policy if exists "Owners manage their signage templates" on public.signage_templates;

create policy "Workspace members manage media"
  on public.media_assets for all to authenticated
  using (public.is_workspace_member(workspace_id))
  with check (public.is_workspace_member(workspace_id));

create policy "Workspace members manage playlists"
  on public.playlists for all to authenticated
  using (public.is_workspace_member(workspace_id))
  with check (public.is_workspace_member(workspace_id));

create policy "Workspace members manage playlist items"
  on public.playlist_items for all to authenticated
  using (exists (
    select 1 from public.playlists as playlist
    where playlist.id = playlist_items.playlist_id
      and public.is_workspace_member(playlist.workspace_id)
  ))
  with check (exists (
    select 1
    from public.playlists as playlist
    join public.media_assets as asset
      on asset.id = playlist_items.media_id
      and asset.workspace_id = playlist.workspace_id
    where playlist.id = playlist_items.playlist_id
      and public.is_workspace_member(playlist.workspace_id)
  ));

create policy "Workspace members view paired devices"
  on public.devices for select to authenticated
  using (public.is_workspace_member(workspace_id));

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
  );

create policy "Workspace members delete paired devices"
  on public.devices for delete to authenticated
  using (public.is_workspace_member(workspace_id));

create policy "Workspace members manage signage templates"
  on public.signage_templates for all to authenticated
  using (public.is_workspace_member(workspace_id))
  with check (public.is_workspace_member(workspace_id));

drop policy if exists "Owners upload signage media" on storage.objects;
drop policy if exists "Owners replace signage media" on storage.objects;
drop policy if exists "Owners delete signage media" on storage.objects;

create policy "Workspace members upload signage media"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'signage-media'
    and case
      when (storage.foldername(name))[1] = (select auth.uid()::text) then true
      when (storage.foldername(name))[2] = (select auth.uid()::text)
        and (storage.foldername(name))[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        then public.is_workspace_member(((storage.foldername(name))[1])::uuid)
      else false
    end
  );

create policy "Workspace members replace signage media"
  on storage.objects for update to authenticated
  using (
    bucket_id = 'signage-media'
    and case
      when (storage.foldername(name))[1] = (select auth.uid()::text) then true
      when (storage.foldername(name))[2] = (select auth.uid()::text)
        and (storage.foldername(name))[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        then public.is_workspace_member(((storage.foldername(name))[1])::uuid)
      else false
    end
  )
  with check (
    bucket_id = 'signage-media'
    and case
      when (storage.foldername(name))[1] = (select auth.uid()::text) then true
      when (storage.foldername(name))[2] = (select auth.uid()::text)
        and (storage.foldername(name))[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        then public.is_workspace_member(((storage.foldername(name))[1])::uuid)
      else false
    end
  );

create policy "Workspace members delete signage media"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'signage-media'
    and case
      when (storage.foldername(name))[1] = (select auth.uid()::text) then true
      when (storage.foldername(name))[2] = (select auth.uid()::text)
        and (storage.foldername(name))[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        then public.is_workspace_member(((storage.foldername(name))[1])::uuid)
      else false
    end
  );

drop function if exists public.approve_device(text, text, text);

create function public.approve_device(
  p_code text,
  p_name text,
  p_workspace_id uuid,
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
  if not public.is_workspace_member(p_workspace_id) then
    raise exception 'You are not a member of this workspace.' using errcode = '42501';
  end if;
  if p_code !~ '^[A-HJ-NP-Z2-9]{8}$' then
    raise exception 'Enter the eight-character code shown on the player.' using errcode = '22023';
  end if;
  if p_name is null or char_length(trim(p_name)) not between 1 and 120 then
    raise exception 'Give this screen a valid name.' using errcode = '22023';
  end if;

  update public.devices as device
  set owner_id = user_id,
      workspace_id = p_workspace_id,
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

revoke all on function public.approve_device(text, text, uuid, text) from public, anon;
grant execute on function public.approve_device(text, text, uuid, text) to authenticated;
