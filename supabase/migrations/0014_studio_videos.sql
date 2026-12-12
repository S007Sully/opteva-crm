-- Videos made from the Studio (not from an agent's post). A render job with no action is a standalone video in the library.
alter table public.crm_render_jobs add column if not exists brief text;
alter table public.crm_render_jobs add column if not exists title text;
alter table public.crm_render_jobs add column if not exists created_by uuid references auth.users(id) on delete set null;
create index if not exists crm_render_jobs_loc_idx on public.crm_render_jobs (location_id, created_at desc);
