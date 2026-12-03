-- opteva CRM: additive only. No existing table, policy or function is altered.
-- Access model:
--   team   = an existing public.memberships row (owner / staff / opteva_admin). Full read + write in the locations they can see.
--   client = a row in public.crm_client_access. Read-only on their one location, plus adding notes.
-- Clients deliberately get NO memberships row, so they gain no access to the content product's tables.

create table public.crm_client_access (
  user_id uuid not null references auth.users(id) on delete cascade,
  agency_id uuid not null references public.agencies(id) on delete cascade,
  location_id uuid not null references public.locations(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, location_id)
);
alter table public.crm_client_access enable row level security;
create policy crm_client_access_read on public.crm_client_access for select to authenticated using (user_id = auth.uid());
revoke all on public.crm_client_access from anon;
revoke insert, update, delete on public.crm_client_access from authenticated;

create or replace function public.crm_can_write(target_agency uuid, target_location uuid)
returns boolean language sql stable security definer set search_path to 'public' as $$
  select public.can_see_location(target_agency, target_location);
$$;

create or replace function public.crm_can_read(target_agency uuid, target_location uuid)
returns boolean language sql stable security definer set search_path to 'public' as $$
  select public.can_see_location(target_agency, target_location)
    or exists (select 1 from public.crm_client_access a
               where a.user_id = auth.uid() and a.agency_id = target_agency and a.location_id = target_location);
$$;

-- Locations the signed-in user can open in the CRM, and in which capacity.
create or replace function public.crm_my_locations()
returns table (id uuid, agency_id uuid, name text, is_client boolean)
language sql stable security definer set search_path to 'public' as $$
  select l.id, l.agency_id, l.clinic_name, false
  from public.locations l
  where l.active and public.can_see_location(l.agency_id, l.id)
  union all
  select l.id, l.agency_id, l.clinic_name, true
  from public.locations l
  join public.crm_client_access a on a.location_id = l.id and a.user_id = auth.uid()
  where l.active and not public.can_see_location(l.agency_id, l.id)
  order by 3;
$$;
revoke all on function public.crm_can_write(uuid, uuid), public.crm_can_read(uuid, uuid), public.crm_my_locations() from public, anon;
grant execute on function public.crm_can_write(uuid, uuid), public.crm_can_read(uuid, uuid), public.crm_my_locations() to authenticated;

create table public.crm_stages (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null references public.agencies(id) on delete cascade,
  location_id uuid not null references public.locations(id) on delete cascade,
  name text not null,
  position int not null default 0,
  color text,
  ghl_pipeline_id text,
  ghl_stage_id text,
  created_at timestamptz not null default now(),
  unique (location_id, ghl_stage_id)
);

create table public.crm_contacts (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null references public.agencies(id) on delete cascade,
  location_id uuid not null references public.locations(id) on delete cascade,
  ghl_contact_id text,
  first_name text,
  last_name text,
  email text,
  phone text,
  company text,
  source text,
  tags text[] not null default '{}',
  status text not null default 'lead' check (status in ('lead','active','customer','lost')),
  owner_id uuid references auth.users(id) on delete set null,
  last_activity_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (location_id, ghl_contact_id)
);
create index crm_contacts_loc_idx on public.crm_contacts (location_id, last_activity_at desc nulls last);

create table public.crm_deals (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null references public.agencies(id) on delete cascade,
  location_id uuid not null references public.locations(id) on delete cascade,
  contact_id uuid references public.crm_contacts(id) on delete set null,
  stage_id uuid references public.crm_stages(id) on delete set null,
  title text not null,
  value numeric(12,2) not null default 0,
  status text not null default 'open' check (status in ('open','won','lost')),
  expected_close date,
  ghl_opportunity_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (location_id, ghl_opportunity_id)
);
create index crm_deals_loc_idx on public.crm_deals (location_id, stage_id);

create table public.crm_tasks (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null references public.agencies(id) on delete cascade,
  location_id uuid not null references public.locations(id) on delete cascade,
  contact_id uuid references public.crm_contacts(id) on delete cascade,
  deal_id uuid references public.crm_deals(id) on delete set null,
  title text not null,
  due_at timestamptz,
  done boolean not null default false,
  assignee_id uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index crm_tasks_loc_idx on public.crm_tasks (location_id, done, due_at);

create table public.crm_activities (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null references public.agencies(id) on delete cascade,
  location_id uuid not null references public.locations(id) on delete cascade,
  contact_id uuid references public.crm_contacts(id) on delete cascade,
  kind text not null check (kind in ('note','sms','email','call','stage_change','system')),
  direction text check (direction in ('inbound','outbound')),
  body text,
  author_id uuid references auth.users(id) on delete set null,
  ghl_message_id text,
  created_at timestamptz not null default now(),
  unique (location_id, ghl_message_id)
);
create index crm_activities_contact_idx on public.crm_activities (contact_id, created_at desc);
create index crm_activities_loc_idx on public.crm_activities (location_id, kind, created_at desc);

create trigger crm_contacts_updated before update on public.crm_contacts for each row execute function public.set_updated_at();
create trigger crm_deals_updated before update on public.crm_deals for each row execute function public.set_updated_at();
create trigger crm_tasks_updated before update on public.crm_tasks for each row execute function public.set_updated_at();

-- Keep contact.last_activity_at fresh
create or replace function public.crm_touch_contact() returns trigger language plpgsql
security definer set search_path to 'public' as $$
begin
  if new.contact_id is not null then
    update public.crm_contacts set last_activity_at = new.created_at
    where id = new.contact_id and (last_activity_at is null or last_activity_at < new.created_at);
  end if;
  return new;
end; $$;
revoke all on function public.crm_touch_contact() from public, anon, authenticated;
create trigger crm_activities_touch after insert on public.crm_activities for each row execute function public.crm_touch_contact();

-- RLS: read = crm_can_read, write = crm_can_write. Clients may add notes.
do $$
declare t text;
begin
  foreach t in array array['crm_stages','crm_contacts','crm_deals','crm_tasks','crm_activities'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy %I on public.%I for select to authenticated using (public.crm_can_read(agency_id, location_id))', t||'_read', t);
    execute format('create policy %I on public.%I for update to authenticated using (public.crm_can_write(agency_id, location_id)) with check (public.crm_can_write(agency_id, location_id))', t||'_update', t);
    execute format('create policy %I on public.%I for delete to authenticated using (public.crm_can_write(agency_id, location_id))', t||'_delete', t);
    if t = 'crm_activities' then
      execute format('create policy %I on public.%I for insert to authenticated with check (public.crm_can_write(agency_id, location_id) or (kind = ''note'' and author_id = auth.uid() and public.crm_can_read(agency_id, location_id)))', t||'_insert', t);
    else
      execute format('create policy %I on public.%I for insert to authenticated with check (public.crm_can_write(agency_id, location_id))', t||'_insert', t);
    end if;
    execute format('revoke all on public.%I from anon', t);
  end loop;
end $$;

-- Default pipeline for every existing location that has none
insert into public.crm_stages (agency_id, location_id, name, position, color)
select l.agency_id, l.id, s.name, s.pos, s.color
from public.locations l
cross join (values ('New lead',0,'#99A1A6'),('Contacted',1,'#197195'),('Booked',2,'#185C8D'),('Proposal',3,'#182B63'),('Won',4,'#30C6CC')) as s(name,pos,color)
where not exists (select 1 from public.crm_stages cs where cs.location_id = l.id);
