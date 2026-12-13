-- Video Studio: script-first video projects. Additive only.
create table if not exists public.crm_videos (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null references public.agencies(id) on delete cascade,
  location_id uuid not null references public.locations(id) on delete cascade,
  title text not null,
  brief text,
  scenes jsonb not null default '[]'::jsonb,
  original_scenes jsonb not null default '[]'::jsonb,
  captions boolean not null default true,
  voice text not null default 'warm' check (voice in ('warm','clear','energetic')),
  brand_style boolean not null default true,
  status text not null default 'draft' check (status in ('draft','ready')),
  author_id uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists crm_videos_loc_idx on public.crm_videos (location_id, updated_at desc);
alter table public.crm_videos enable row level security;
create policy crm_videos_read on public.crm_videos for select to authenticated using (public.crm_can_read(agency_id, location_id));
create policy crm_videos_write on public.crm_videos for all to authenticated using (public.crm_can_write(agency_id, location_id)) with check (public.crm_can_write(agency_id, location_id));
revoke all on public.crm_videos from anon;
