-- Multi-pipeline: each stage remembers which GHL pipeline it belongs to and where that pipeline sorts.
-- Additive only. Existing stages keep working; the next "Sync stages from GHL" fills these in.
alter table public.crm_stages add column if not exists pipeline_name text;
alter table public.crm_stages add column if not exists pipeline_position int not null default 0;
create index if not exists crm_stages_pipeline_idx on public.crm_stages (location_id, ghl_pipeline_id);
