-- Task board: projects, a three-step status, and when a task was finished. Additive only.
create table if not exists public.crm_projects (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null references public.agencies(id) on delete cascade,
  location_id uuid not null references public.locations(id) on delete cascade,
  name text not null,
  color text not null default '#197195',
  created_at timestamptz not null default now(),
  unique (location_id, name)
);
alter table public.crm_projects enable row level security;
create policy crm_projects_read on public.crm_projects for select to authenticated using (public.crm_can_read(agency_id, location_id));
create policy crm_projects_write on public.crm_projects for all to authenticated using (public.crm_can_write(agency_id, location_id)) with check (public.crm_can_write(agency_id, location_id));
revoke all on public.crm_projects from anon;

alter table public.crm_tasks add column if not exists status text not null default 'todo' check (status in ('todo','doing','done'));
alter table public.crm_tasks add column if not exists project_id uuid references public.crm_projects(id) on delete set null;
alter table public.crm_tasks add column if not exists completed_at timestamptz;
create index if not exists crm_tasks_project_idx on public.crm_tasks (project_id);
update public.crm_tasks set status = 'done', completed_at = coalesce(completed_at, updated_at) where done and status <> 'done';
