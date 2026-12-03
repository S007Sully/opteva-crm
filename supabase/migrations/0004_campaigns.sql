-- Campaigns sent from Quick copy through GHL. Additive only. Team members only.
create table if not exists public.crm_campaigns (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null references public.agencies(id) on delete cascade,
  location_id uuid not null references public.locations(id) on delete cascade,
  name text not null,
  channel text not null check (channel in ('sms','email')),
  subject text,
  body text not null,
  audience jsonb not null default '{}'::jsonb,
  status text not null default 'sending' check (status in ('sending','done','stopped')),
  total int not null default 0,
  sent int not null default 0,
  failed int not null default 0,
  author_id uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists crm_campaigns_loc_idx on public.crm_campaigns (location_id, created_at desc);
create index if not exists crm_campaigns_agency_idx on public.crm_campaigns (agency_id);
create index if not exists crm_campaigns_author_idx on public.crm_campaigns (author_id);
create trigger crm_campaigns_updated before update on public.crm_campaigns for each row execute function public.set_updated_at();

-- One row per recipient. The primary key is what makes a contact unable to receive a campaign twice.
create table if not exists public.crm_campaign_sends (
  campaign_id uuid not null references public.crm_campaigns(id) on delete cascade,
  contact_id uuid not null references public.crm_contacts(id) on delete cascade,
  agency_id uuid not null references public.agencies(id) on delete cascade,
  location_id uuid not null references public.locations(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending','sending','sent','failed','skipped')),
  error text,
  sent_at timestamptz,
  primary key (campaign_id, contact_id)
);
create index if not exists crm_campaign_sends_status_idx on public.crm_campaign_sends (campaign_id, status);
create index if not exists crm_campaign_sends_contact_idx on public.crm_campaign_sends (contact_id);
create index if not exists crm_campaign_sends_agency_idx on public.crm_campaign_sends (agency_id);
create index if not exists crm_campaign_sends_loc_idx on public.crm_campaign_sends (location_id);

do $$
declare t text;
begin
  foreach t in array array['crm_campaigns','crm_campaign_sends'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy %I on public.%I for select to authenticated using (public.crm_can_write(agency_id, location_id))', t||'_read', t);
    execute format('create policy %I on public.%I for insert to authenticated with check (public.crm_can_write(agency_id, location_id))', t||'_insert', t);
    execute format('create policy %I on public.%I for update to authenticated using (public.crm_can_write(agency_id, location_id)) with check (public.crm_can_write(agency_id, location_id))', t||'_update', t);
    execute format('revoke all on public.%I from anon', t);
  end loop;
end $$;
