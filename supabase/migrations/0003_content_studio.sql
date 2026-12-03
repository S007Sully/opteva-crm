-- Content studio drafts. Additive only. Team members only: clients never see drafts.
create table if not exists public.crm_content (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null references public.agencies(id) on delete cascade,
  location_id uuid not null references public.locations(id) on delete cascade,
  kind text not null check (kind in ('social','email','sms','ad','blog')),
  title text not null,
  brief text,
  pieces jsonb not null default '[]'::jsonb,
  author_id uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists crm_content_loc_idx on public.crm_content (location_id, updated_at desc);
create index if not exists crm_content_agency_idx on public.crm_content (agency_id);
create index if not exists crm_content_author_idx on public.crm_content (author_id);
alter table public.crm_content enable row level security;
create policy crm_content_read on public.crm_content for select to authenticated using (public.crm_can_write(agency_id, location_id));
create policy crm_content_insert on public.crm_content for insert to authenticated with check (public.crm_can_write(agency_id, location_id));
create policy crm_content_update on public.crm_content for update to authenticated using (public.crm_can_write(agency_id, location_id)) with check (public.crm_can_write(agency_id, location_id));
create policy crm_content_delete on public.crm_content for delete to authenticated using (public.crm_can_write(agency_id, location_id));
revoke all on public.crm_content from anon;
create trigger crm_content_updated before update on public.crm_content for each row execute function public.set_updated_at();
