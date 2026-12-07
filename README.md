# Appointment Autopilot

A done-for-you front desk for appointment businesses (barbers, tattoo shops, clinics, law offices, property managers), sold monthly. Three agents share one memory of each client:

**Scheduling agent**

- **Confirm**: a text 24 hours before ("Reply YES to confirm, R to reschedule, C to cancel") and a reminder 2 hours before.
- **Refill ghosted slots**: no reply by the deadline → one last-chance text → the slot is released and offered to the waitlist, one person at a time; the first YES takes it.
- **Deposits**: Stripe Checkout on the shop's own Stripe account (Connect). Early cancel → refunded; late cancel or no-show → kept; completed → applied to the bill.
- **Reviews**: a thank-you with the Google review link after every completed visit. Every customer is asked (Google prohibits review gating).
- **Rebook nudges**: "ready for your next cut?" at each client's own usual interval (median gap between visits; shop default until there are two).

**Operations agent**
- **Morning briefing** to the owner: today's bookings, who hasn't confirmed, client notes, yesterday's no-shows, waitlist size.
- **No-show follow-up** the next day, offering to rebook.
- **Client list** with visits, no-shows and notes in the dashboard.

**Marketing agent**
- **Weekly post drafts** (Mondays) from the shop's services, open slots and notes; the owner edits and approves; nothing is posted automatically.
- **Review requests** (above).

**Shared memory**: lasting preferences customers mention in replies ("prefer Sam") and owner notes are stored per client and used by the briefing, rebook texts and post drafts.

**Sales funnel**: an outcome-led landing page, a 5-minute questionnaire at `/start`, and an instant personalized plan at `/plan/<token>` (AI-written; falls back to a template plan if the AI is unavailable). Installers see requests at `/dashboard/leads`.

**Outcome dashboard**: no-shows this month against the shop's old average, slots refilled, deposits kept, and an estimate of money recovered.

The owner doesn't touch any of it. The barber gets one text per appointment with a one-tap "they didn't show" link.

## How it works

```
Booking page ──► bookings (Postgres) ──► jobs table ◄── Vercel Cron (every minute) ──► Twilio SMS
                       ▲                                                                   │
   Stripe webhook ─────┘ (deposit paid)            Twilio webhook (replies) ──► AI reads reply ──► rules decide action
```

- **Timed steps** live in a `jobs` table, claimed atomically by the cron runner, so overlapping runs never double-send; failed sends retry 3 times. Texts move out of quiet hours (21:00–08:00 by default).
- **Replies**: STOP / START / HELP (and French ARRÊT / AIDE) are handled by fixed rules first. Every other reply is read by an AI model, which only *suggests* an intent; `decideAction` checks it against the customer's real situation, and anything that doesn't fit goes to the owner. The model never moves money or bookings by itself.
- **Safety**: Twilio and Stripe webhooks are signature-checked and processed once; bookings are serialized per barber so two people can't take one slot; deposit bookings are never auto-released; routes fail closed when a key is missing.
- **Canada first**: CASL-style consent at booking, opt-out line in automated texts, North American phone numbers.

## Stack

Next.js 16 (App Router, Cache Components) on Vercel · Postgres (Supabase) with Drizzle · Twilio · Stripe Connect · Vercel AI Gateway (`AI_INTENT_MODEL`, default `anthropic/claude-haiku-5.5`) · Clerk for owner sign-in.

## Run locally

```sh
npm install
cp .env.example .env.local          # fill in what you have; missing keys disable those features
npm run db:migrate                  # needs DATABASE_URL
npm run shop:create -- examples/shop.example.json
npm run dev                         # http://localhost:3000/book/demo-barbers
npm test                            # 25 tests, in-memory Postgres (PGlite), no keys needed
```

## Installing for a new client (about 30 minutes)

1. Copy `examples/shop.example.json`, fill in the shop (slug, hours, deposit, Google review link, the owner's and barbers' mobiles, their usual no-shows per month as the baseline) and run `npm run shop:create -- their-shop.json`.
2. Buy a Twilio number for the shop, set its incoming-message webhook to `https://YOUR-APP/api/webhooks/twilio`, and put the number in `smsNumber`.
3. Have the owner sign in at `/dashboard` (set `ownerUserId` to their Clerk user id) and click **Connect Stripe for deposits**.
4. Put the booking link `/book/<slug>` on their Instagram, Google profile and website.

## Deploy

1. Create a Supabase project and run `npm run db:migrate` against its pooled connection string.
2. Import the repo in Vercel and set the variables in `.env.example`. `vercel.json` schedules `/api/cron/jobs` every minute; set `CRON_SECRET`.
3. In Stripe, add a **Connect** webhook to `/api/webhooks/stripe` for `checkout.session.completed` and `checkout.session.async_payment_succeeded`.
4. In Twilio, point each shop number's messaging webhook at `/api/webhooks/twilio`.

## Not built yet

Prices in `src/lib/pricing.ts` (shown as "Price on your plan" until set) · Square / Booksy / Calendly sync · direct Instagram posting (needs Meta app review) · rescheduling in one step (today: cancel + rebook link) · owner settings page (settings are set by the installer script) · billing for the monthly fee · US texting registration (10DLC).
