-- Inbox triage: what each inbound message is about and how soon someone should answer it.
-- Written by the server only (the webhook and the cron sweep). People may read it for businesses they can open.
-- One row per inbound message. Deleting a message or a contact removes its triage.

create table if not exists public.crm_triage (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null references public.agencies(id) on delete cascade,
  location_id uuid not null references public.locations(id) on delete cascade,
  contact_id uuid not null references public.crm_contacts(id) on delete cascade,
  activity_id uuid not null unique references public.crm_activities(id) on delete cascade,
  label text not null check (label in ('wants_to_book','question','pricing','needs_help','not_interested','no_reply_needed','spam','other')),
  urgency text not null check (urgency in ('urgent','normal','low')),
  summary text not null default '',
  suggestion text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists crm_triage_loc_idx on public.crm_triage (location_id, created_at desc);
create index if not exists crm_triage_contact_idx on public.crm_triage (contact_id, created_at desc);

alter table public.crm_triage enable row level security;
create policy crm_triage_read on public.crm_triage for select to authenticated using (public.crm_can_read(agency_id, location_id));
revoke all on public.crm_triage from anon;
revoke insert, update, delete on public.crm_triage from authenticated;
