# Chariot web app

A member portal and admin dashboard on top of the same Google Sheet and the same `Service` the
Discord bot uses. It is an addition to the MVP: PRD §29.4 lists the web app as out of scope, and its
look and flows follow PRD §5 loosely. Nothing here replaces the bot or the Sheet.

## Try it without touching anything real

```bash
npm ci
npm run web:build
npm run web:demo
```

Open http://localhost:8787. Demo mode runs on made-up data held in memory: two churches, about
thirty people, eight past weeks. It never reads the Sheet or talks to Discord. The sign-in page lists
four demo accounts, and the **Demo inbox** button shows the messages that would have gone out as
Discord DMs, including sign-in codes.

## Redesign explorations

`web/designs` holds eight redesigns to choose from: Window, Pegs, Overhead, Marine layer and Key rack,
plus three that combine them (Rose, Carpool lane and Suncatcher). Each has its own layout,
interaction and rendering.

```bash
npm ci
npm run web:designs
```

Open http://localhost:5180 for the gallery. It runs on its own in-memory demo data, so nothing is
saved and nothing reaches the Sheet or Discord.

- Each design covers three screens: sign-in, my ride and the Sunday board. People, settings, history,
  profile, sign-up and reset codes are **not** redesigned; they exist only in the current app.
- The current app in `web/src` is unchanged, and none of this is in `npm run web:build` or `npm start`.
- Everything drawn in a scene can also be read, tabbed to and moved from a plain list or a **Move**
  menu. Motion stops when the system asks for reduced motion.
- Shared data, session and controls are in `web/designs/src/core`; each design is a folder in
  `web/designs/src/designs` that supplies the three screens.

## Run it for real

1. Run `npm run setup:sheets` once with the bot stopped. It adds the `Accounts` and `ZoneDistances`
   tabs if missing and the new columns (`RideRequests.source`, `Zones.latitude`, `Zones.longitude`).
2. Set the variables below in `.env`, then `npm run web:build`.
3. Start it one of two ways:
   - **With the bot (recommended):** set `WEB_PORT` and run `npm start`. The web app shares the bot's
     single-writer queue, can post to Discord and can send DMs.
   - **On its own:** `npm run web`. Everything works except posting to Discord and DMs. Do not run it
     this way while a separate bot process is writing to the same Sheet: two processes do not share
     the write queue.

| Variable | Meaning |
|---|---|
| `WEB_PORT` | Port to listen on. Setting it is what turns the web app on under `npm start`. `npm run web` defaults to 8787. |
| `WEB_ADMIN_PHONE`, `WEB_ADMIN_PASSWORD` | The first super-admin. Created at startup if no account has that phone; an existing account is promoted and keeps its own password. Password of 8+ characters. |
| `WEB_SESSION_MINUTES` | Minutes of inactivity before a sign-in ends. Default 30 (PRD WEB-010 says 5). |
| `WEB_SECURE_COOKIES` | `true` when served over HTTPS, so the session cookie is HTTPS-only. |
| `WEB_TRUST_PROXY` | `true` only behind a proxy you control; reads the caller's address from `X-Forwarded-For` for rate limits. |

`npm run web:dev` serves the pages with hot reload on port 5173 and forwards `/api` to 8787.

## Signing in

People sign in with **phone number + password** (PRD WEB-003).

- **Create an account** (`/join`): name, phone, password, church, pickup location, rider or driver.
- **Already registered in Discord:** if the phone matches a finished Discord registration, the
  account is not created outright. A 6-digit code goes to that person's Discord DMs; entering it
  ties the web sign-in to the existing profile, so their rides stay on one record.
- **Forgot password** (`/code`): a 6-digit code, valid 10 minutes, by text message when Telnyx is set
  up (see [services.md](services.md)) and otherwise by Discord DM. Someone who can be reached by
  neither asks an admin, who issues an 8-character code (valid 72 hours) from
  People → **Invite** / **Reset code**. The same button activates a member an admin added by hand.
- Sessions end after inactivity, with a warning and a "stay signed in" button first. A restart of
  the process signs everyone out (sessions are kept in memory).
- **Delete my account** anonymizes the person's Members and Drivers rows, cancels open requests and
  disables the sign-in. Rows are kept so past counts stay correct.

Roles: `MEMBER` (own rides only), `ADMIN` (the churches listed for them), `SUPER_ADMIN` (everything,
and the only role that can grant roles).

### How accounts are stored

The `Accounts` tab holds one row per sign-in: `accountId`, `phone` (digits only), `name`,
`passwordHash`, `role`, `adminChurches`, `discordId`, `status`, timestamps and the reset-code fields.
`passwordHash` is a salted scrypt hash and `resetCodeHash` a SHA-256 hash: the password and the code
themselves are never stored. The web app never returns this tab, even to a super-admin.

Someone who joined on the web has no Discord ID. Their Members and Drivers rows carry
`web:<accountId>` in `discordId` instead, so every rule in `src/service.ts` applies to them unchanged.

## What members can do (`/portal`)

- Ask for a ride this Sunday, cancel it, and ask again. A web request is written with
  `source = WEB`, and `/rides sync` leaves those alone (it has no reaction to check them against).
- See their result once the admin **publishes** the week: driver, pickup order and a route map. Before
  that the portal says "requested".
- Offer to drive: set seats and where they drive from, and switch "driving this Sunday" on or off.
  This is recorded like a hand edit in the Sheet, so `/rides sync` does not undo it. A broadcast
  `ask` that replaces the post still resets every driver, as documented in `discord-bot.md`.
- Add another church (the one profile is reused), edit their profile, change password, see past rides.

- Choose text message or Discord DM for notifications, opt out of texts, and (drivers) connect
  Google Calendar, when those services are switched on.

Not built: +1 guests (deferred, MVP-003), standing requests, special requests.

## What admins can do (`/admin`)

| Page | What it does | Sheet equivalent |
|---|---|---|
| This week | Riders, cars and a street map of each car's route (hover a car to zoom to it). **Run matching** seats new riders and keeps existing seats; drag a rider between cars (mouse, touch, or Space and the arrow keys) or use the Move menu; **Start over** clears the week's cars; **Publish** closes new requests and shows results to members; **Send results on Discord** DMs drivers and riders once. Export CSV and Print. | Apps Script Run / Reset buttons, Weekly Groups and Ride Manifest reports, `assignmentCompletedWeek` |
| People | Members and drivers: edit, add by hand, add a ride request for someone, issue a sign-in code, make a driver, switch availability or a driver off. | Members, Drivers, RideRequests tabs |
| History | Requests, seated and not-seated counts per Sunday. | — |
| Settings | Name, timezone, the three message templates. Discord IDs are super-admin only. | Churches tab |
| Schedules | Create, edit, enable and disable scheduled jobs, with last run and errors. Super-admins also edit and run broadcasts. | Schedules, Broadcasts tabs |
| Pickup locations | Shared location list with priority and map coordinates. | Zones tab |
| Access | Roles per account; add a church. | — |
| Services | Which outside services are connected, what each needs, and message delivery for the last 7 days. | — |
| Sheet data | Every tab as a grid: filter, sort, click a cell to edit, add a row, export CSV. | The Sheet itself |

Things to know:

- **Matching** is `src/web/assign.ts`, the same rules as `assignChurch_` in `apps-script/Code.gs`
  (it calls `assignByZone` from `src/assignment.ts`). Two differences: it never deletes rows, so
  **Start over** marks the week's rows `CANCELLED` and the next run reuses them; and a driver's
  availability counts only for the week it was given. Use either the Apps Script trigger or the
  dashboard for a given week, not both at once.
- **Publish** sets `assignmentCompletedWeek`, which is what already closes new requests in the bot.
- **Send results** reaches each person by text or Discord DM, whichever they chose, with the other
  as fallback. A failed delivery leaves that row un-notified so the next send retries it. Someone
  who cannot be reached either way is marked notified, since the portal shows them the result.
- **Message drivers** asks every driver who has not answered this week.
- Nothing in the web app deletes or reorders Sheet rows.
- **The route map** is Leaflet (`web/src/map.tsx`) drawing the Zones tab's latitude and longitude over
  OpenStreetMap tiles. Locations without coordinates are left off the map. The server's
  Content-Security-Policy allows images from `https://tile.openstreetmap.org` and nowhere else
  outside the site, so changing the tile URL in `map.tsx` means changing `MAP_TILES` in
  `src/web/server.ts` to match. OpenStreetMap's own tile servers are meant for light use only; a busy
  deployment should move to a provider such as MapTiler or Stadia.
- **Animation** uses the `motion` library (`web/src/fx.tsx`): riders travel to their new car, numbers
  count up, pages and sign-up steps slide. It is switched off for anyone whose device asks for
  reduced motion. Drag and drop is `@dnd-kit/core`.
- The Sheet data grid refuses a save if the row changed since it was loaded.
- Page loads share a 4-second read cache to stay inside the Sheets quota, so a change made in
  Discord or in the Sheet can take a few seconds to appear.

## Checks

`npm run typecheck` covers the server and the frontend; `npm test` includes `tests/web.test.ts`
(sign-in, CSRF, session expiry, reset codes, role scoping, matching, moves, notifications). The tests
use the in-memory doubles. Not verified by tests: the pages themselves beyond a manual pass in demo
mode, and anything against the live Sheet or Discord.
