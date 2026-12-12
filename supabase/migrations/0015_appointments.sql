-- Appointments, mirrored from GHL calendars. GHL is the source of truth: the CRM books through GHL and keeps a copy here so the
-- calendar, Today and the agents can read it without calling GHL. Webhooks and the "Sync from GHL" button keep the copy current.
-- Only the server writes. People may read appointments for businesses they can open.

create table if not exists public.crm_appointments (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null references public.agencies(id) on delete cascade,
  location_id uuid not null references public.locations(id) on delete cascade,
  contact_id uuid references public.crm_contacts(id) on delete set null,
  ghl_appointment_id text,
  ghl_calendar_id text,
  calendar_name text,
  title text not null default 'Appointment',
  start_at timestamptz not null,
  end_at timestamptz not null,
  status text not null default 'booked' check (status in ('booked','confirmed','cancelled','showed','noshow')),
  notes text,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (end_at > start_at),
  unique (location_id, ghl_appointment_id)
);
create index if not exists crm_appointments_loc_idx on public.crm_appointments (location_id, start_at);
create index if not exists crm_appointments_contact_idx on public.crm_appointments (contact_id, start_at);

alter table public.crm_appointments enable row level security;
create policy crm_appointments_read on public.crm_appointments for select to authenticated using (public.crm_can_read(agency_id, location_id));
revoke all on public.crm_appointments from anon;
revoke insert, update, delete on public.crm_appointments from authenticated;
