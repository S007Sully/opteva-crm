# Go-live checklist (about 30 minutes)

Nothing here has been run against live Supabase, Anthropic or GHL. Do this once, in order, on a test business, with every agent on "Ask me first".

## 1. Set up (10 min)
- [ ] Supabase SQL editor: apply migrations `0011` to `0016` in order (`supabase/migrations/`). Each is safe to read first; they only add tables.
- [ ] Vercel env: `ANTHROPIC_API_KEY`, `CRON_SECRET`, `SUPABASE_SERVICE_ROLE_KEY`, `NEXT_PUBLIC_SUPABASE_URL`. Redeploy. Plan must allow `maxDuration` 300.
- [ ] Vercel Cron hits `/api/agents/run` every minute with `Authorization: Bearer <CRON_SECRET>`.
- [ ] GHL token scopes: contacts, conversations, calendars (read), calendar events (write), Social Planner.
- [ ] GHL sends these events to `/api/ghl/webhook?secret=...`: ContactCreate/Update, InboundMessage, OutboundMessage, Appointment Create/Update/Delete, inbound call status.
- [ ] Vercel env `OPENAI_API_KEY` for "Set up by voice" (Whisper). The browser asks for microphone permission; it needs https.
- [ ] Vercel env `LEADS_IMPORT_SECRET` (any long random string) if Clay or Apollo will post prospects to `/api/leads/import`.
- [ ] GHL: set up email sending from a **separate domain** (a lookalike such as `getacme.com`, with SPF, DKIM and DMARC) and warm it up for 2 weeks before real volume. Cold email from your main domain risks your normal email.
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
| Voice | Agents, Start from a template, tap Set up by voice, talk for 20 seconds about your business, tap Stop | The form fills in (business type, what you sell, any links you spelled out). Nothing is switched on until you press Set up |
| Outbound | Agents, Outbound prospects: import a CSV of 3 rows (use your own emails), fill the mailing address in the Outbound card, switch on, Test | A short email draft ending with your name, address and an unsubscribe line. Reply "unsubscribe" from one test address: it should never be emailed again |
| Social | Agents, create 2 posts | Drafts in Today; approve one to a connected account |
| Videos | Studio, Videos, make one | Preview after the worker renders it |

## 3. Then
- Approve a few drafts, edit one, dismiss one. Read the wording against your brand.
- Leave agents on "Ask me first" for a week. Move one to auto only after its drafts have been right ten times in a row.
- Any GHL field that is wrong is a one-line fix in `lib/calendar.ts`, `lib/social.ts` or the webhook. All GHL payloads were written from the public API shape and are unverified.
