-- Background campaign sender: when a send was claimed, and why a campaign is paused. Additive only.
alter table public.crm_campaign_sends add column if not exists claimed_at timestamptz;
alter table public.crm_campaigns add column if not exists note text;
