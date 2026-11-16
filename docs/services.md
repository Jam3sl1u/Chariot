# Long-term services

The MVP ran on Discord and one Google Sheet. This branch adds the connectors for the services the
full build uses (PRD §2.2 and §2.9). **Every one is off until its settings are added, and none of
them moves data on its own.** The Services page in the web app (super-admin) shows what is connected.

| Service | What it does here | Switch on with | Code |
|---|---|---|---|
| Postgres (Neon) | Data store, in place of the Sheet | `DATA_STORE=postgres`, `DATABASE_URL` | `src/postgres.ts`, `src/store.ts` |
| Telnyx | Text messages out; YES / NO / STOP replies in | `TELNYX_API_KEY`, `TELNYX_FROM_NUMBER` (+ `TELNYX_PUBLIC_KEY` for replies) | `src/services/sms.ts`, `notify.ts`, `sms-flows.ts` |
| Google Calendar | A driver's Sunday pickups on their own calendar | `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`, `GOOGLE_OAUTH_REDIRECT_URI`, `CALENDAR_TOKEN_ENC_KEY` | `src/services/calendar.ts` |
| Google Distance Matrix | Driving distance between pickup locations | `GOOGLE_MAPS_API_KEY` | `src/services/geo.ts` |
| Nominatim (OpenStreetMap) | Address → coordinates for a pickup location | `NOMINATIM_USER_AGENT` | `src/services/geo.ts` |
| Railway | Hosting for the bot + web app | `Dockerfile`, `railway.json` | — |

All of these are listed, empty, in `.env.example`. None has been run against the real provider: the
tests use stand-ins for every outside call.

## Postgres

The store sits behind the same `Storage` interface as the Sheet, so the bot, the web app and the
assignment run behave the same on either. Each Sheet tab is one table and each Sheet column one
text column, in the same order, which is what lets a Sheet be copied across unchanged.

1. Create a Neon project and copy its pooled connection string to `DATABASE_URL` and the direct one
   to `DIRECT_URL`.
2. `npm run db:migrate` creates the tables. It is safe to run again and never drops anything; run
   it after every upgrade, the way `setup:sheets` is run for the Sheet.
3. Leave `DATA_STORE=sheets` until you are ready. Nothing reads Postgres before then.

**Moving the data later** (not done on this branch):

1. Stop the bot and web app, so nothing writes to the Sheet mid-copy.
2. `npm run db:import-sheet -- --dry-run` reports the row count per tab without writing.
3. `npm run db:import-sheet` copies every tab. It refuses to run if any Postgres table already has
   rows, so it cannot merge or duplicate.
4. Set `DATA_STORE=postgres` and start again. To go back, set it to `sheets`: the Sheet is untouched,
   but anything written to Postgres in between is not copied back.

Once on Postgres, the Apps Script trigger and Sheet buttons no longer see current data: use the
scheduled `/rides assign` and `/rides notify` jobs or the dashboard instead.

This is the first step of the PRD's data layer, not the last. The PRD's Prisma schema (§23.3)
is a richer model (`PickupPoint`, `MemberChurch`, `WeeklyStatus` and so on); moving to it means
rewriting `src/service.ts` against that model and is not part of this branch.

## Telnyx SMS

- Buy a number and create a messaging profile in Telnyx. Toll-free verification takes 4–8 weeks
  (PRD §2.2) and must be approved before texting real members.
- Set `TELNYX_API_KEY` and `TELNYX_FROM_NUMBER` (E.164). Outbound texts work from then on.
- For replies, set `TELNYX_PUBLIC_KEY` and point the profile's inbound webhook at
  `https://<your-host>/api/webhooks/telnyx`. Unsigned or stale requests get a 401.

What uses it:

- **Channel choice (PRD §8):** each person's preferred channel first, the other as fallback, never a
  text to someone who opted out. Members choose in Profile. Existing members default to Discord DM.
- **Sign-in codes** go to the account's phone by text, so people without Discord can reset a password.
- **Results** ("Send results" and the scheduled `/rides notify`) and the **driver ask**
  ("Message drivers" and `/rides message-drivers`).
- **Replies:** `YES` / `NO` set that driver's availability in every church they drive for; `STOP`
  sets `Members.smsOptedOut`, `START` clears it. A retried webhook is applied once.
- Every attempt is a row in `NotificationLog` (type, channel, status, a short failure reason). It
  never holds the message or the phone number.

## Scheduled matching and results

Three more commands for the `Schedules` tab (they are not Discord slash commands):

| Command | Does |
|---|---|
| `/rides message-drivers church:ID` | Asks drivers who have not answered this week, by text or DM. |
| `/rides assign church:ID` | Runs the assignment pass. |
| `/rides notify church:ID` | Publishes the week and sends results. If anyone is unseated, or unmatched, it sends nothing to anyone and the job shows `FAILED` with the reason. |

A typical week: `message-drivers` Thursday 12:00, `assign` Saturday 11:45, `notify` Saturday 12:00.

## Google Calendar

- In Google Cloud, enable the Calendar API and create an OAuth web client whose redirect URI is
  exactly `https://<your-host>/api/portal/calendar/callback`.
- Set the three `GOOGLE_OAUTH_*` values and `CALENDAR_TOKEN_ENC_KEY` (`openssl rand -base64 32`).
  Changing that key later disconnects every driver.
- Drivers then see **Connect Google Calendar** in Profile. Only the `calendar.events` scope is asked for.
- Publishing a week, moving a rider afterwards, or the scheduled notify creates, updates or removes
  one all-day event on the Sunday. It is all-day because churches have no pickup time on record yet.
- A calendar failure never blocks publishing or messages. A driver who withdraws access in Google is
  disconnected quietly.
- Refresh tokens are stored encrypted in `Drivers.calendarRefreshToken` and are never sent to a browser.

## Pickup-location geography

- **Address lookup:** set `NOMINATIM_USER_AGENT` to a string that names the app and a contact, as
  OpenStreetMap's policy requires. The "Add a location" form then has a Look up button. Lookups run
  one at a time, one second apart.
- **Driving distances:** set `GOOGLE_MAPS_API_KEY` (restrict it to the Distance Matrix API). The
  pickup locations page gets **Recompute distances**, which asks Google for every pair and updates
  `ZoneDistances`. If Google fails, nothing is changed. On the Google Sheet the first run writes one
  row per pair and can take several minutes because of the Sheets quota.

## Hosting

`Dockerfile` builds the frontend and runs the bot; `railway.json` deploys it as one replica with a
health check on `/health`. Set `WEB_PORT` to the port Railway assigns, `TZ=UTC`,
`WEB_SECURE_COOKIES=true` and `WEB_TRUST_PROXY=true`, plus the bot's own variables. With
`DATA_STORE=sheets` the service-account key file must also be available in the container. One
replica only: the bot's write queue lives in the process.

## Not built

The parts of PRD §1–28 that are features rather than connectors are still open: the PRD's
detour-cost assignment algorithm, +1 guests, standing ride requests, special requests, the weekly
status model and waitlist auto-fill, church slugs and deactivation, the full Prisma schema, a
monorepo with Next.js on Vercel, Sentry, and the Playwright/Artillery suites.
