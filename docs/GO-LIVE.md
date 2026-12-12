# Go-live checklist (about 30 minutes)

Nothing here has been run against live Supabase, Anthropic or GHL. Do this once, in order, on a test business, with every agent on "Ask me first".

## 1. Set up (10 min)
- [ ] Supabase SQL editor: apply migrations `0011` to `0016` in order (`supabase/migrations/`). Each is safe to read first; they only add tables.
- [ ] Vercel env: `ANTHROPIC_API_KEY`, `CRON_SECRET`, `SUPABASE_SERVICE_ROLE_KEY`, `NEXT_PUBLIC_SUPABASE_URL`. Redeploy. Plan must allow `maxDuration` 300.
- [ ] Vercel Cron hits `/api/agents/run` every minute with `Authorization: Bearer <CRON_SECRET>`.
- [ ] GHL token scopes: contacts, conversations, calendars (read), calendar events (write), Social Planner.
- [ ] GHL sends these events to `/api/ghl/webhook?secret=...`: ContactCreate/Update, InboundMessage, OutboundMessage, Appointment Create/Update/Delete, inbound call status.
- [ ] Render worker running (`npm run worker`, or `Dockerfile.worker`) with the Supabase URL and service key. Only needed for videos.

## 2. Check each piece (20 min)
| Check | How | You should see |
|---|---|---|
| Webhook | Text the business number from a test phone | Message in Inbox within seconds, with a label chip a few seconds later (triage) |
| Speed to lead | Add a new lead with your own phone | A draft in Today, "Waiting for you" |
| Missed call | Call the number, do not answer | Vercel log `[ghl-webhook] call` with a status. If `missed:false`, the status field name differs: fix `isMissedCall` input in the webhook |
| Calendar | Calendar page, Sync from GHL, then book one | Appointment shows; GHL shows it too. Log `[ghl-webhook] appointment` |
| Appointment agent | Agents, test on the contact with the booking | A reminder draft with the right time |
| Reviews | Mark a past visit "Showed up" (Today, "Did these happen?"), add your review link | Draft ~3h later, or use Test |
| Reactivation | Agents, test on an old customer | A personal draft; no offer unless you wrote one |
| Follow-up | Test on a contact you texted days ago | A nudge that refers to the earlier message |
| Social | Agents, create 2 posts | Drafts in Today; approve one to a connected account |
| Videos | Studio, Videos, make one | Preview after the worker renders it |

## 3. Then
- Approve a few drafts, edit one, dismiss one. Read the wording against your brand.
- Leave agents on "Ask me first" for a week. Move one to auto only after its drafts have been right ten times in a row.
- Any GHL field that is wrong is a one-line fix in `lib/calendar.ts`, `lib/social.ts` or the webhook. All GHL payloads were written from the public API shape and are unverified.
