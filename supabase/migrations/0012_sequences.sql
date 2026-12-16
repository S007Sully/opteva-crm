-- Multi-step sequences: a named series of texts and emails, sent on a schedule after a contact is enrolled.
-- Additive only. Team members only. Sending goes through the same GHL path as campaigns and the Inbox.
create table if not exists public.crm_sequences (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null references public.agencies(id) on delete cascade,
  location_id uuid not null references public.locations(id) on delete cascade,
  name text not null,
  -- [{ "day": 0, "channel": "email", "subject": "...", "body": "..." }, ...]  day = days after enrolment
  steps jsonb not null default '[]'::jsonb,
  enabled boolean not null default true,
  author_id uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (location_id, name)
);
create table if not exists public.crm_sequence_enrollments (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null references public.agencies(id) on delete cascade,
  location_id uuid not null references public.locations(id) on delete cascade,
  sequence_id uuid not null references public.crm_sequences(id) on delete cascade,
  contact_id uuid not null references public.crm_contacts(id) on delete cascade,
  step int not null default 0,
  status text not null default 'active' check (status in ('active','done','replied','stopped')),
  enrolled_at timestamptz not null default now(),
  next_at timestamptz not null default now(),
  claimed_at timestamptz,
  last_error text,
  unique (sequence_id, contact_id)
);
create index if not exists crm_seq_enr_due_idx on public.crm_sequence_enrollments (status, next_at);
create index if not exists crm_seq_enr_loc_idx on public.crm_sequence_enrollments (location_id);
create index if not exists crm_seq_enr_contact_idx on public.crm_sequence_enrollments (contact_id);
create index if not exists crm_sequences_loc_idx on public.crm_sequences (location_id);

do $$
declare t text;
begin
  foreach t in array array['crm_sequences','crm_sequence_enrollments'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy %I on public.%I for all to authenticated using (public.crm_can_write(agency_id, location_id)) with check (public.crm_can_write(agency_id, location_id))', t||'_team', t);
    execute format('revoke all on public.%I from anon', t);
  end loop;
end $$;

-- Live deletes: realtime needs the old row's location_id to filter DELETE events.
alter table public.crm_activities replica identity full;
alter table public.crm_contacts replica identity full;
alter table public.crm_deals replica identity full;
alter table public.crm_tasks replica identity full;
alter publication supabase_realtime add table public.crm_sequence_enrollments;
