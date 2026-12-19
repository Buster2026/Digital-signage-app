alter table public.devices
  add column location text not null default 'Unassigned'
  check (char_length(location) between 1 and 80);

create table public.signage_templates (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  title text not null check (char_length(title) between 1 and 100),
  category text not null default 'MY TEMPLATES' check (char_length(category) between 1 and 80),
  message text not null check (char_length(message) between 1 and 160),
  theme text not null default 'template-green'
    check (theme in ('template-peach', 'template-blue', 'template-green', 'template-lilac')),
  created_at timestamptz not null default now()
);

grant select, insert, update, delete on public.signage_templates to authenticated;
grant all on public.signage_templates to service_role;

create index signage_templates_owner_created_idx
  on public.signage_templates (owner_id, created_at desc);

alter table public.signage_templates enable row level security;

create policy "Owners manage their signage templates"
  on public.signage_templates for all to authenticated
  using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));

create or replace function public.update_playlist(
  p_playlist_id uuid,
  p_name text,
  p_media_ids uuid[]
)
returns void
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
begin
  update public.playlists
  set name = p_name
  where id = p_playlist_id;

  if not found then
    raise exception 'Playlist not found or not editable.';
  end if;

  delete from public.playlist_items
  where playlist_id = p_playlist_id;

  insert into public.playlist_items (playlist_id, media_id, position)
  select p_playlist_id, media_id, (ordinality - 1)::integer
  from unnest(coalesce(p_media_ids, array[]::uuid[])) with ordinality as items(media_id, ordinality);
end;
$$;

revoke all on function public.update_playlist(uuid, text, uuid[]) from public;
grant execute on function public.update_playlist(uuid, text, uuid[]) to authenticated;
