-- Video render queue. The CRM adds a job when the social agent plans a video; a separate worker (motion/worker.ts) claims it,
-- renders the MP4, uploads it to Storage, and flips the waiting approval to 'pending' with the video attached.
-- The worker uses the service role. People may read jobs for their business. Nothing else writes them.

alter table public.crm_agent_actions drop constraint if exists crm_agent_actions_status_check;
alter table public.crm_agent_actions add constraint crm_agent_actions_status_check
  check (status in ('rendering','pending','executing','done','failed','dismissed'));

create table if not exists public.crm_render_jobs (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null references public.agencies(id) on delete cascade,
  location_id uuid not null references public.locations(id) on delete cascade,
  action_id uuid references public.crm_agent_actions(id) on delete cascade,
  spec jsonb not null,
  status text not null default 'queued' check (status in ('queued','rendering','done','failed')),
  progress int not null default 0 check (progress between 0 and 100),
  -- Counted when a worker claims the job. A job whose worker died is picked up again, up to 3 times.
  attempts int not null default 0,
  error text,
  video_url text,
  poster_url text,
  claimed_at timestamptz,
  heartbeat_at timestamptz,
  created_at timestamptz not null default now(),
  finished_at timestamptz
);
create index if not exists crm_render_jobs_queue_idx on public.crm_render_jobs (status, created_at) where status in ('queued','rendering');
create index if not exists crm_render_jobs_action_idx on public.crm_render_jobs (action_id);
alter table public.crm_render_jobs enable row level security;
create policy crm_render_jobs_read on public.crm_render_jobs for select to authenticated using (public.crm_can_read(agency_id, location_id));
revoke all on public.crm_render_jobs from anon;
revoke insert, update, delete on public.crm_render_jobs from authenticated;

-- Finished videos. Public so GHL can fetch the file when it posts; paths are <location id>/<job id>, both random UUIDs, and listing is not allowed.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('motion', 'motion', true, 104857600, array['video/mp4', 'image/jpeg', 'image/png'])
on conflict (id) do update set public = true, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
