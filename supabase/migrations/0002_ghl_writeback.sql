-- GHL write-back: remember the GHL task a CRM task was pushed to, so completing it can be mirrored.
alter table public.crm_tasks add column if not exists ghl_task_id text;
