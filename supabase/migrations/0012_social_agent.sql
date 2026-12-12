-- Business-level agents (the social agent) are not about one contact, so a run needs somewhere to keep what it was asked for
-- (a brief and how many posts). contact_id on crm_agent_runs and crm_agent_actions is already nullable.
alter table public.crm_agent_runs add column if not exists input jsonb;
