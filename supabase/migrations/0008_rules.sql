-- Workflow rules: when something happens, create a follow-up task. Never sends messages.
create table if not exists public.crm_rules (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null references public.agencies(id) on delete cascade,
  location_id uuid not null references public.locations(id) on delete cascade,
  trigger text not null check (trigger in ('contact_created','deal_stage')),
  stage_id uuid references public.crm_stages(id) on delete cascade,
  task_title text not null,
  due_days int not null default 1 check (due_days between 0 and 365),
  enabled boolean not null default true,
  created_at timestamptz not null default now()
);
create index if not exists crm_rules_loc_idx on public.crm_rules (location_id);
alter table public.crm_rules enable row level security;
create policy crm_rules_read on public.crm_rules for select to authenticated using (public.crm_can_read(agency_id, location_id));
create policy crm_rules_write on public.crm_rules for all to authenticated using (public.crm_can_write(agency_id, location_id)) with check (public.crm_can_write(agency_id, location_id));
revoke all on public.crm_rules from anon;
