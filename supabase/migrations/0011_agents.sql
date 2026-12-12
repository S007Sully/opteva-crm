-- opteva CRM agents: additive only.
-- An agent is a narrow worker: one job, a fixed set of tools, a trigger, and an autonomy level.
--   crm_agents         one row per (business, agent kind): on/off, 'approve' or 'auto', and its settings.
--   crm_agent_runs     one row per time an agent looked at a contact. Doubles as the audit log and the dedupe lock.
--   crm_agent_actions  everything an agent wants to DO. In 'approve' mode these wait for a person; in 'auto' mode they run at once and stay here as the record.
-- Agents run server-side with the service role. People may read all three tables, and may change an agent's settings. Runs and actions are only ever written by the server.

create table if not exists public.crm_agents (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null references public.agencies(id) on delete cascade,
  location_id uuid not null references public.locations(id) on delete cascade,
  kind text not null,
  enabled boolean not null default false,
  mode text not null default 'approve' check (mode in ('approve','auto')),
  config jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (location_id, kind)
);

create table if not exists public.crm_agent_runs (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null references public.agencies(id) on delete cascade,
  location_id uuid not null references public.locations(id) on delete cascade,
  agent_id uuid not null references public.crm_agents(id) on delete cascade,
  contact_id uuid references public.crm_contacts(id) on delete set null,
  trigger text not null,
  -- One run per (agent, key). A webhook that fires twice, or two webhooks for one lead, cannot start two runs.
  dedupe_key text not null,
  status text not null default 'queued' check (status in ('queued','running','done','skipped','failed')),
  summary text,
  error text,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz,
  unique (agent_id, dedupe_key)
);
create index if not exists crm_agent_runs_loc_idx on public.crm_agent_runs (location_id, created_at desc);
create index if not exists crm_agent_runs_queue_idx on public.crm_agent_runs (status, created_at) where status in ('queued','running');

create table if not exists public.crm_agent_actions (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null references public.agencies(id) on delete cascade,
  location_id uuid not null references public.locations(id) on delete cascade,
  run_id uuid not null references public.crm_agent_runs(id) on delete cascade,
  agent_id uuid not null references public.crm_agents(id) on delete cascade,
  contact_id uuid references public.crm_contacts(id) on delete cascade,
  tool text not null,
  input jsonb not null,
  title text not null,
  detail text,
  -- pending: waiting for a person. executing: claimed, in flight. done / failed: finished. dismissed: a person said no.
  status text not null default 'pending' check (status in ('pending','executing','done','failed','dismissed')),
  -- Why this one is waiting even though the agent is in auto mode, or what happened when it ran.
  note text,
  result text,
  auto boolean not null default false,
  decided_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  decided_at timestamptz
);
create index if not exists crm_agent_actions_loc_idx on public.crm_agent_actions (location_id, status, created_at desc);

alter table public.crm_agents enable row level security;
alter table public.crm_agent_runs enable row level security;
alter table public.crm_agent_actions enable row level security;

create policy crm_agents_read on public.crm_agents for select to authenticated using (public.crm_can_read(agency_id, location_id));
create policy crm_agents_write on public.crm_agents for all to authenticated using (public.crm_can_write(agency_id, location_id)) with check (public.crm_can_write(agency_id, location_id));
create policy crm_agent_runs_read on public.crm_agent_runs for select to authenticated using (public.crm_can_read(agency_id, location_id));
create policy crm_agent_actions_read on public.crm_agent_actions for select to authenticated using (public.crm_can_read(agency_id, location_id));

revoke all on public.crm_agents, public.crm_agent_runs, public.crm_agent_actions from anon;
revoke insert, update, delete on public.crm_agent_runs, public.crm_agent_actions from authenticated;
