-- Opt-outs and scheduled campaigns. Additive only (one check constraint is widened).
alter table public.crm_contacts add column if not exists sms_opt_out boolean not null default false;
alter table public.crm_contacts add column if not exists email_opt_out boolean not null default false;
alter table public.crm_campaigns add column if not exists scheduled_at timestamptz;
alter table public.crm_campaigns drop constraint if exists crm_campaigns_status_check;
alter table public.crm_campaigns add constraint crm_campaigns_status_check check (status in ('scheduled','sending','done','stopped'));

-- Carry over opt-outs already on record: the latest STOP / START style reply from each contact decides.
update public.crm_contacts c set sms_opt_out = true
from (
  select distinct on (contact_id) contact_id, upper(trim(body)) as w
  from public.crm_activities
  where kind = 'sms' and direction = 'inbound' and contact_id is not null
    and upper(trim(body)) in ('STOP','STOPALL','UNSUBSCRIBE','CANCEL','END','QUIT','START','UNSTOP')
  order by contact_id, created_at desc
) l
where l.contact_id = c.id and l.w in ('STOP','STOPALL','UNSUBSCRIBE','CANCEL','END','QUIT');
