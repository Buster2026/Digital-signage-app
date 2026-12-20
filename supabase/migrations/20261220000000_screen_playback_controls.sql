alter table public.devices
  add column playback_state text not null default 'playing'
    check (playback_state in ('playing', 'paused')),
  add column playback_command text
    check (playback_command is null or playback_command in ('play', 'pause', 'next', 'previous')),
  add column playback_command_id uuid;
