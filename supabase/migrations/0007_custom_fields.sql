-- Custom fields: definitions per business, values stored on the contact. Additive only.
create table if not exists public.crm_field_defs (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null references public.agencies(id) on delete cascade,
  location_id uuid not null references public.locations(id) on delete cascade,
  key text not null,
  label text not null,
  type text not null check (type in ('text','number','date','select')),
  options text[] not null default '{}',
  position int not null default 0,
  created_at timestamptz not null default now(),
  unique (location_id, key)
);
create index if not exists crm_field_defs_agency_idx on public.crm_field_defs (agency_id);
alter table public.crm_field_defs enable row level security;
create policy crm_field_defs_read on public.crm_field_defs for select to authenticated using (public.crm_can_read(agency_id, location_id));
create policy crm_field_defs_insert on public.crm_field_defs for insert to authenticated with check (public.crm_can_write(agency_id, location_id));
create policy crm_field_defs_update on public.crm_field_defs for update to authenticated using (public.crm_can_write(agency_id, location_id)) with check (public.crm_can_write(agency_id, location_id));
create policy crm_field_defs_delete on public.crm_field_defs for delete to authenticated using (public.crm_can_write(agency_id, location_id));
revoke all on public.crm_field_defs from anon;
alter table public.crm_contacts add column if not exists custom jsonb not null default '{}'::jsonb;
