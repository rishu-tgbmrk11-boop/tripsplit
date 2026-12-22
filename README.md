<div align="center">

# 🧳 TripSplit

**Plan the route together, split the costs fairly, settle up in the fewest payments**

<a href="https://github.com/rishu-tgbmrk11-boop/tripsplit/actions/workflows/ci.yml"><img src="https://github.com/rishu-tgbmrk11-boop/tripsplit/actions/workflows/ci.yml/badge.svg" alt="CI status"/></a>
<a href="https://tripsplit-gilt.vercel.app"><img src="https://img.shields.io/badge/live%20app-open-000000?style=flat-square&logo=vercel&logoColor=white" alt="live app: open"/></a>
<img src="https://img.shields.io/badge/Next.js-16-000000?style=flat-square&logo=nextdotjs&logoColor=white" alt="Next.js: 16"/>
<img src="https://img.shields.io/badge/TypeScript-strict-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript: strict"/>
<img src="https://img.shields.io/badge/PostgreSQL-Neon-4169E1?style=flat-square&logo=postgresql&logoColor=white" alt="PostgreSQL: Neon"/>
<img src="https://img.shields.io/badge/axe--core-0%20violations-22C55E?style=flat-square" alt="axe-core: 0 violations"/>

</div>

TripSplit is a mobile-first web app for group trips. Everyone in the group opens the same trip from an invite link, plans a multi-stop route with a travel mode for every journey, adds expenses as they happen, and always sees who owes whom. People can join late or leave early and are only charged for what happened while they were on the trip. At the end, the app shows a full cost analysis with charts and a settlement plan with the minimum number of payments, each one payable by UPI in two taps.

- **Live app:** https://tripsplit-gilt.vercel.app
- **Code:** https://github.com/rishu-tgbmrk11-boop/tripsplit
- **Pre-filled demo:** open the live app and tap **Open the Rajasthan demo trip**. It builds a private copy of the PS Section 9 scenario in a second or two, and the header lets you switch between Aman, Riya, Karan and Neha to see the trip from each person's phone.
- **Demo video (2:23, narrated and subtitled):** [docs/demo/tripsplit-demo-v2.mp4](docs/demo/tripsplit-demo-v2.mp4), one phone on the live site: the multi-stop route and AI guide, adding an expense by voice, splitting a bill by item, the late joiner Neha and "Why this balance?", closing the trip, paying by UPI and the recap card. The narration is an AI voice (Gemini text-to-speech).
- Built solo for GDG IIT Patna x Hack2Skill (7 to 8 Dec 2026).

| Home | Route | Late joiner preview | Expenses |
|---|---|---|---|
| ![Home](docs/screenshots/1-home.jpg) | ![Route](docs/screenshots/2-route.jpg) | ![Expense sheet](docs/screenshots/3-expense-late-joiner.jpg) | ![Expenses](docs/screenshots/4-expenses.jpg) |

| Settle up | Analysis | People and invite | Stop guide |
|---|---|---|---|
| ![Settle](docs/screenshots/5-settle.jpg) | ![Analysis](docs/screenshots/6-analysis.jpg) | ![People](docs/screenshots/7-people.jpg) | ![Guide](docs/screenshots/8-guide.jpg) |

---

## Features

### Trip and group (PS 4.1)
- Create a trip with a name, origin, destination, start and end dates and a base currency (INR, USD, EUR and more). The creator becomes the **Trip Admin**.
- Invite with a **link, a 6-character join code or a QR code**, with one-tap Copy, WhatsApp and native Share. Admins can reset the code, which kills old links.
- Anyone can **join an ongoing trip at any time**; the server records the exact join time. Admins can also add someone by name (from the start, or joining at a given time) and that person later claims the name from the invite link.
- People can be **marked as left** from a given time (by themselves or an admin) and are not charged for anything after it. They can be put back on the trip later.
- Two roles: **Admin** (members, roles, join times, trip settings, close/reopen, include people in earlier expenses) and **Member**. The last admin cannot demote themselves.
- **Real-time sync.** Every open phone keeps a live connection (server-sent events). When anyone saves a change, Postgres announces it as the transaction commits (`NOTIFY`), the server pushes the trip's new revision down every open connection, and each phone fetches the update straight away, typically in well under a second. The header shows a green **Live** dot while connected. If the connection drops, the phone reconnects by itself and falls back to checking every 3 seconds meanwhile, so nothing is missed.

### Route with multiple stops (PS 4.2)
- Origin, destination and **any number of stops in between**. Add a stop anywhere (the **+ Stop** button sits on every journey), edit it, move it earlier or later, or remove it (with Undo).
- **A travel mode for every journey between two consecutive stops**: car/cab, bus, train, flight, bike/two-wheeler, walking. Each journey can use a different mode.
- Each stop has planned arrival and departure date/time, length of stay (shown automatically) and notes. Place names autocomplete from OpenStreetMap (Photon), and free text still works if the lookup is down.
- Inserting a stop splits the journey in two and both new journeys inherit the old mode; removing it brings the original journey back.
- The route is shared: every change is versioned, logged in the activity feed and visible to everyone.

### Expenses (PS 4.3)
- Title, amount, category (stay, food, transport, activities, shopping, other), date and time, who paid (one person), which stop, and who it is split among. The category is guessed from the title ("dinner" means food) until you pick one.
- **Scan a bill:** take or pick a photo of the receipt and the form fills itself in: title, grand total, category, date and time, and the stop you were at then. You check it and pick who shares it before saving.
- **Works with no network:** expenses and payments added offline are kept on the phone, shown as "saved on this phone", and synced automatically when the connection is back.
- Split types: **Equal** (everyone on the trip at that time, or hand-picked people), **Exact amounts** per person (with a live "left to assign" counter and "put the rest on the payer"), and **By shares** (for example 2:1:1).
- **Late joiner rule:** by default an expense only includes people who were on the trip at the expense's date and time. A live **Who pays what** preview shows every share and names anyone left out and why ("hadn't joined yet", "had left"). Only an **Admin** can tap **Include** to charge them anyway, and the server enforces that. The same applies to people who left early.
- **Fixed costs** known in advance (hotel, cab, rental, tickets) are entered up front with the exact list of people who must pay, and are tagged so they can be filtered.
- **Rounding always adds up exactly** (see below).

### Live balances (PS 4.4)
- Every screen shows your running net balance, and the Balances tab shows everyone's (green gets money back, red owes; always sums to zero).
- Tap any person for **Why this balance?**: a line-by-line ledger of what they paid, their share of each expense and payments made, so nobody has to trust a black box.

### End-of-trip analysis and settlement (PS 4.5)
- The admin closes the trip (and can reopen it). Closed trips are read-only.
- Total trip cost, cost per day and per person, and each person's paid vs consumed (bar chart plus table).
- Category breakdown (donut chart) and day-by-day spending (stacked bars by category), plus the biggest expense.
- **Settlement plan with the minimum number of payments**, for example "3 payments settle everything, instead of 7 if everyone paid back each payer".
- Only the two people in a payment can act on it. The payer gets **Pay**: a UPI deep link (`upi://pay`, pre-filled with payee, amount and note) and a QR code, then "Paid by UPI" or "Paid in cash". The receiver gets **Received?**: their UPI QR to show, a WhatsApp reminder, and "Received by UPI" or "Received in cash". Everyone else, admins included, just sees the plan; the server refuses anyone else's attempt to record or undo it (403). Recording a payment updates every open phone's balances straight away.

---

## How the late-joiner logic works

All money logic is plain deterministic TypeScript in `src/lib/engine` (no LLM anywhere near it), shared by the server and the live previews in the UI.

1. Every member has `joinedAt` (null means "on the trip from the start") and `leftAt` (null means still on the trip). A member is on the trip at instant `t` when `joinedAt <= t < leftAt`.
2. For each expense the engine takes its **eligibility time**: the expense's date and time, or the trip start if it was booked before the trip began (so an advance hotel booking counts as a start-of-trip cost and not as something nobody was around for).
3. **Equal split, "everyone":** the candidates are all members; anyone not on the trip at the eligibility time is dropped and reported with a reason. **Equal split, picked people** and **shares:** the same filter applies, so even hand-picking a late joiner doesn't charge them.
4. **Explicit inclusion:** an expense carries an `includeOverride` list. People on it are charged even if they weren't on the trip. The server only lets an admin add someone to that list (members get a 403), and typing an exact amount for someone counts as explicit inclusion, so that is admin-only too.
5. Leaving early is the mirror image: `leftAt` is exclusive, so expenses at or after the exit time skip that person. The server refuses an exit time that would leave an existing expense with nobody to pay for it.

In the demo, Neha joins on Day 4 at 10:30. She is not charged for the Jaipur hotel or the Day 2 dinner, pays a quarter of the Day 4 scooters (₹300), and the expense list says "Neha not charged (joined later)" on the dinner.

## How rounding and settlement work

**Rounding.** Amounts are stored as integer paise (no floats anywhere). An equal split gives everyone `floor(amount / n)` and hands out the leftover paise one each, to the payer first and then in join order, so the payer absorbs the odd paisa and nobody owes the payer an extra paisa because of rounding. Shares use the largest-remainder method. Exact splits must add up to the total exactly or they are rejected. ₹100 split three ways is 33.34 + 33.33 + 33.33 with the payer taking 33.34.

**Balances.** For each person: `net = paid - consumed + payments sent - payments received`. The sum of all nets is always zero (checked by property-based tests).

**Settlement.** The engine works on net balances, not on individual debts, so circular debts (A owes B, B owes C, C owes A) cancel out to zero payments automatically. To minimise the number of payments:

- With `n` people who owe or are owed, any plan needs at least `n - g` payments, where `g` is the largest number of groups the people can be split into so that each group's balances add up to zero. Each group settles internally with `size - 1` payments.
- For up to 18 such people the engine finds `g` exactly with a bitmask dynamic programme over subsets (2^n states, a few milliseconds), then settles each group greedily (biggest debtor pays biggest creditor). That plan is provably the minimum.
- Above 18 people it falls back to greedy, which needs at most `n - 1` payments.
- Ties are broken by join order, so every phone shows the same plan.

## Edge cases (PS Section 5) and how they were verified

Every case is covered three times: engine unit tests, database integration tests against real Postgres, and a black-box script that runs against the live URL over HTTP (`npm run verify:live -- https://tripsplit-gilt.vercel.app`). The same script also checks every Section 4 requirement that can be tested over HTTP (trip fields and currency, invites and roles, sync between people, stop editing and every travel mode, exact splits and fixed costs, closing and settling, and that only the payer or receiver can record or undo a payment while the other phones see it), and times the real-time push: another person's open connection hears each change 150 to 350 ms after it is sent. The last live run passed 18/18.

A second script drives the real UI in Chrome as four phones at once (Aman, Riya, Karan and Neha, each with their own session) and plays the Rajasthan trip through every Section 4 requirement and Section 5 case by tapping, typing and reading the screen, plus the bonus features (currency conversion, the installed app opening with no network). It measures how long each change takes to show up on the other phones (usually 200 to 500 ms) and saves screenshots. Run it with `npx tsx scripts/e2e-ui.ts https://tripsplit-gilt.vercel.app`. The last live run passed 23/23, after the stress-test fixes were deployed.

| Scenario | What TripSplit does | Verified by |
|---|---|---|
| Person joins mid-trip | Join time recorded by the server. Earlier expenses skip them; only an admin can include them explicitly (member attempt gets 403). | Engine tests, DB tests, live script |
| Person leaves early | `leftAt` is exclusive; later expenses skip them. Exits that would orphan an expense are refused. | Engine tests, DB tests, live script |
| Expense split among only some people | Only the picked people get a share; everyone else's balance is untouched. | Engine tests, DB tests, live script |
| Same person pays and is in the split | Their share is netted against what they paid, so they never owe themselves (₹100 among 3 paid by A: A is +66.66, not +100). | Engine tests, DB tests, live script |
| Amounts that don't divide evenly | Integer paise, payer-first remainder: ₹100/3 = 33.34 + 33.33 + 33.33; ₹0.01/3 = 0.01 + 0 + 0. Shares always sum to the total. | Property tests (random amounts), DB tests, live script |
| Circular debts (A→B→C→A) | Net balances cancel; the plan has 0 payments. Uneven cycles shrink to the minimum. | Engine tests, DB tests, live script |
| Two people editing at the same time | Every write locks the trip row in a transaction and checks the record's `version`. The second stale edit gets a 409 and the app reloads the latest data and says so; nothing is half-written. Adds use client-generated ids, so a double-tap or retry is saved once. | DB tests (parallel updates: one 200, one 409; 20 parallel adds all saved), live script |
| Two people at the same moment (joining, leaving "now") | "Now" is stamped by the server's clock to the second, so an expense added right after someone joins includes them and one added right before someone leaves still charges them. | DB tests, UI test on four phones |
| New stop added between two stops | Stops are ordered by fractional-index keys under the trip lock; the old journey splits in two and keeps its mode. Every phone gets the same order. | DB tests (concurrent inserts), live script |
| Travel mode changed between two stops | Mode is stored per journey (from-stop, to-stop), versioned; only that journey changes, and a stale change gets a 409. | DB tests, live script |

The live script also checks the Section 9 demo numbers: total ₹12,600; Aman paid ₹9,000 and consumed ₹4,100; Neha consumed ₹300; plan Karan → Aman ₹2,900, Riya → Aman ₹1,700, Neha → Aman ₹300.

### Stress tests: every feature at its worst case

[docs/FEATURES_AND_STRESS_TESTS.md](docs/FEATURES_AND_STRESS_TESTS.md) lists every feature, down to the small ones, with the worst case it was pushed to and the result. Three more scripts do the pushing, against a local production build:

- `scripts/stress.ts` (**25/25**): 30 people and 40 stops (the limits), 600 expenses and 200 payments in one trip (balances still sum to zero to the paisa, ₹8,511 crore in total), 30 phones editing one expense at the same moment (exactly one wins), the same expense sent 10 times at once (saved once), 12 people joining at once and racing to the 30-person cap, closing the trip mid-flood, every kind of broken request (always a clear 4xx, never a crash), other trips' and removed people's tokens, 30 phones listening live (all heard the change within 39 ms).
- `scripts/stress-screens.ts` (**10/10**): a 320 px phone with the longest names, crore amounts, 30 people and 40 stops (nothing spills off any tab or any of 15 sheets), HTML and script in titles (shown as text, never run), a double tap on Save, a reply lost after the server saved it, a save that hangs, a reload while offline, slow 3G: every expense saved exactly once.
- `scripts/stress-ui.ts`: every screen timed on a phone with the CPU slowed 4×, with 40 and with 600 expenses.

They found 12 bugs, all fixed and re-tested: among them, the Balances tab blocking a slow phone for 640 ms (now about 115 ms), long lists blocking for 577 ms (now about 140 ms), saves waiting on the network (now instant), crore amounts spilling off small screens, and "leaves at…" still showing after someone had left.

### Testing at a glance

| Suite | What it covers | Command | Result |
|---|---|---|---|
| Unit and property tests | Money engine (splits, rounding, late joiners, settlement, by-item split, currency), voice parser, CSV export; fast-check property tests (splits always sum to the total, balances to zero) | `npm test` | 80/80 |
| Database integration tests | Every server operation against a real Postgres: permissions, races, idempotent retries, closing the trip | `npm run test:db` | included above |
| Four-phone browser test | PS Section 9 trip and every Section 5 edge case tapped through on four phones | `npx tsx scripts/e2e-ui.ts <url>` | 23/23 (live) |
| Live smoke test | API, security headers, demo numbers, real-time push on the deployed site | `npm run verify:live -- <url>` | 18/18 (live) |
| Stress tests | The three scripts above | see above | 25/25, 10/10 |
| Accessibility | axe-core (WCAG 2.1 A and AA) on every tab and sheet on a phone | `npm run test:a11y -- <url>` | 0 violations |

GitHub Actions ([.github/workflows/ci.yml](.github/workflows/ci.yml)) runs the type check, lint, unit and database tests (on a throwaway Postgres) and the production build on every push.

### Accessibility

Every screen passes axe-core's WCAG 2.1 A and AA rules: text colours meet 4.5:1 contrast, every input and icon button has a label, sheets are dialogs with a focusable close button and close on Escape, the tab bar, chips and switches expose their state to screen readers (`aria-current`, `aria-pressed`, `role="switch"`), keyboard focus shows a clear ring, animations calm down when the phone asks for reduced motion, and charts are labelled images with the exact numbers also shown as text.

## Extra features

All of these work on the live site.

- **Real-time sync (the PS Section 4.1 bonus).** Changes appear on every other open phone the moment they are saved, pushed over server-sent events from a Postgres `NOTIFY`, with a green **Live** dot in the header. The live checks measure it on the deployed site: 200 to 500 ms from one phone's save to the other phones' screens.
- **Live change alerts.** When someone else adds an expense, changes the route or records a payment, the other phones get a toast ("Riya added Dinner at Chokhi Dhani · ₹2,400") and the bell shows how many changes you haven't seen yet.
- **Installable app that works with no network.** Add TripSplit to the home screen (Android install button, iPhone "Add to Home Screen" hint). A trip opened once on that phone opens again with no signal at all, from its saved copy, and expenses and payments added offline sync by themselves when the phone is back online.
- **Expenses paid in another currency.** Pick the currency next to the amount (say $45 for museum tickets in a trip kept in rupees). Today's European Central Bank rate is suggested (UAE dirham and Nepalese rupee by their official pegs), you change it to the rate you actually got, and the app shows "= ₹4,172.85" before saving. The conversion is exact integer arithmetic, checked again on the server; everyone splits the rupee amount, and the expense keeps "Paid $45.00 at 92.73" for everyone to see.
- **Real road distance and time.** Road journeys (car, bus, scooter, auto, walking) use the real road distance and driving time from OpenStreetMap routing (OSRM), and the map draws the actual road. Trains, flights and ferries, or any journey when routing is unreachable, fall back to the straight-line estimate, labelled as such.
- **Spreadsheet export.** Download the whole trip as a CSV that opens in Excel or Google Sheets: every expense with each person's share, totals, balances, payments and the settlement plan, from the same engine as the screens.

The next six are aimed at what actually goes wrong on Indian group trips: one person didn't drink, bills pile up as paper, nobody wants to type on a moving bus, the network drops on trains and highways, chasing friends for money is awkward, and the trip deserves a memory.

- **Split a bill by item.** "Riya didn't have the beer." Pick **By item** (or scan a bill: its line items are listed for you), then tap who had each item. Each item is split among the people who had it, and the tax, GST or service charge (bill total minus the items) is shared in proportion to what each person ordered. Integer paise with a largest-remainder rule, so it always adds up to the bill exactly; it is saved as exact amounts, so the server checks it like any other exact split, and the item list goes into the notes. Tested on the sample bill: 5 items, ₹1,760 of food and ₹88 GST read from the photo.
- **Add an expense by voice.** Tap **Say it** and speak: "paid 600 for chai, split with Riya and Karan", or in Hinglish, "Karan ne petrol ke 2 hazar diye sab ke liye". The form fills itself (amount, title, who paid, who shares) and you check it before saving. The sentence is read by deterministic rules in the app, not by AI, so it works offline; with no microphone you can type the same sentence.
- **Trip recap card.** On the Balances tab, **Share the trip recap** makes a story-sized image (1080 × 1920) on the phone: the route, the total, who spent what, the top category, the biggest expense and how few payments settle it. Share it to WhatsApp or Instagram from the share sheet, or save it.

- **Scan a bill.** Photo of a restaurant bill, hotel invoice or ticket → title, grand total, category, date, time and stop filled in. Gemini only *reads* the printed total as text; turning it into paise is done by the same deterministic parser as manual entry, nothing is saved until you confirm, and if AI is down you simply type it. Tested on a sample bill: "Dinner at Pink Peacock Dhaba", ₹1,848, 3 Dec 8:41 pm, food, filed under Jaipur.
- **Offline-first expense entry.** No signal on the Shatabdi? Add the expense anyway. It is stored on the phone, counted in your balances straight away and marked "saved on this phone"; it syncs by itself when you're back online, in order, and the phone-made id means it can never be saved twice. Payments marked as paid work the same way.
- **WhatsApp reminders.** Every settle-up payment has "Remind Karan on WhatsApp" with the amount, the payee's UPI ID and a link back to the trip, so nobody has to type the awkward message.

- **Pre-filled demo with an "act as" switcher:** a private copy of the Section 9 Rajasthan trip per visitor, switchable between all four people.
- **Sign in on another device** with a QR or link (token kept in the URL fragment, never sent to the server in the address); admins can rescue someone who lost their phone.
- **Route map:** OpenStreetMap with numbered stops and a line per journey (the real road for road journeys), styled by travel mode.
- **Travel estimates:** distance, travel time and CO₂ for every journey, and route totals.
- **AI stop guide:** "Places & local food" on every stop, from Google Gemini (several models asked in parallel, results cached per place). If Gemini is slow, rate-limited or down, a built-in guide for popular Indian destinations or general tips is shown instead, so the feature never breaks the app. Suggestions only: AI never touches money.
- **UPI settle-up:** `upi://pay` deep link and QR per payment, then mark as paid by UPI or cash.
- **Copy the settlement for WhatsApp** in one tap.
- **Invite QR code**, WhatsApp and native share.
- **Why this balance?** ledger for every person.
- **Group budget** with a progress bar.
- **Activity feed** of who changed what.
- **Undo** for deleted stops, expenses and payments.
- **Split by shares** (2:1:1) on top of equal and exact.
- **Expense filters and search:** all, involving me, fixed costs, or search by title, payer or note; expenses grouped by trip day with a "Day X of Y" header; long trips show 60 at a time with "Show more".
- **Saves never wait on the network:** a new expense or payment appears at once ("Saving…") and is sent in the background; if the network is gone it simply waits on the phone.
- **Category guessed from the title.**
- **Safe retries** (idempotent adds, automatic reload on 409 conflicts).
- **Close and reopen** the trip, with a "Close & settle up" nudge for the admin once the last day has passed.
- **Guards against gaming the split.** A member can say they're leaving now or later, but only an admin can backdate an exit (otherwise someone could "leave" before the hotel bill and push their share onto the others). Nobody new can join a closed trip. An expense date must fall between a year before the trip and a month after it, so a typo like 2062 is caught; an expense added after the trip ends defaults to its last day.
- **Honest connection status:** the header shows **Live** only while changes are really arriving, and **Offline** otherwise; after a dropped connection the phone polls every 3 s and reconnects within 10 s.
- **No framing by other sites** (`frame-ancestors 'self'`, `X-Frame-Options`), so a page can't wrap TripSplit and trick someone into tapping "Mark paid".

## Tech stack

- **Next.js 16 (App Router) + React 19 + TypeScript**, Tailwind CSS v4, lucide-react icons, sonner toasts, hand-drawn SVG charts (no chart library), react-leaflet with OpenStreetMap tiles, qrcode.
- **PostgreSQL** via postgres.js: Neon (Singapore) in production, Docker locally. zod validates every request.
- **Vercel**, Singapore region (`sin1`), next to the database.
- **Google Gemini API** (optional) for the stop guide and bill scanning; Photon (Komoot) for place search; OSRM (OpenStreetMap routing) for road distances; Frankfurter (ECB reference rates) for suggested exchange rates. All are called from the phone or server with no key except Gemini, and the app works without any of them.
- A **service worker** and web app manifest make it installable and let saved trips open offline.
- **Vitest + fast-check** for unit, property and database tests; tsx for scripts.

Project layout:

```
src/lib/engine/     money engine: splits, balances, settlement, analysis (pure, tested)
src/server/         database access, auth, write operations, demo seed, stop guide, bill scan
src/app/api/        HTTP routes: trips, join, ops, guide, scan, demo, health
src/components/     UI: home, join, trip tabs (route, expenses, people, balances)
db/schema.sql       idempotent schema
tests/              database integration tests
scripts/            migrate.mts, verify-live.ts (API checks), e2e-ui.ts (four-phone browser test)
docs/               decisions log, demo script, screenshots
```

## Setup

Requirements: Node.js 20+ and Docker (for a local Postgres) or any Postgres 14+.

```bash
git clone https://github.com/rishu-tgbmrk11-boop/tripsplit.git
cd tripsplit
npm install

# local database
docker run -d --name tripsplit-pg -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=tripsplit -p 54329:5432 postgres:16-alpine

# environment
cp .env.example .env.development.local   # local dev
npm run db:migrate                       # creates tables (safe to re-run)

npm run dev                              # http://localhost:3000
```

Tests:

```bash
npm test               # engine unit + property tests, and DB integration tests
npm run typecheck
npm run lint
npm run verify:live -- https://tripsplit-gilt.vercel.app   # black-box check of every Section 5 case
```

The DB tests use `TEST_DATABASE_URL` if set, otherwise `DATABASE_URL` from `.env.development.local`. They never read `.env.local`, so they can't touch production.

Deploy: create a Neon database, put its pooled connection string in `.env.local`, run `npm run db:migrate` against it, set `DATABASE_URL` (and optionally `GEMINI_API_KEY`) in the Vercel project, then `npx vercel deploy --prod`.

## Environment variables

See `.env.example`. No key is committed.

| Variable | Required | Purpose |
|---|---|---|
| `DATABASE_URL` | Yes | Postgres connection string (Neon pooled URL in production). |
| `DATABASE_URL_UNPOOLED` | No | Direct connection used only to `LISTEN` for live sync. If unset, it is derived from a Neon pooled URL by dropping `-pooler` from the host; a plain Postgres URL is used as is. |
| `GEMINI_API_KEY` | No | Enables AI suggestions in the stop guide and bill scanning. Without it the built-in guide is used and bills are typed in by hand. |
| `VERCEL_TOKEN` | No | Only for deploying from the CLI. |
| `TEST_DATABASE_URL` | No | Database for integration tests. |

## Declared libraries and boilerplate

The project started from `create-next-app` (Next.js 16, TypeScript, Tailwind, ESLint). Everything else was written during the event. Open-source libraries used: next, react, react-dom, tailwindcss, postgres (postgres.js), zod, leaflet, react-leaflet, lucide-react, sonner, qrcode, nanoid, fractional-indexing, server-only, vitest, fast-check, tsx, eslint, playwright-core (browser test only). External services: Neon, Vercel, OpenStreetMap tiles, Photon geocoding, OSRM routing, Frankfurter exchange rates, Google Gemini API.

## Known limitations

- **No passwords.** Identity is a device token saved in the browser when you create or join a trip. To use a second device, make a sign-in link (QR) from your card on the People tab; if someone loses their phone, an admin can make one for them. Anyone holding such a link can act as that person, so the app says to share it only with them.
- **Live sync needs the app open on screen.** Phones close the live connection when the app goes to the background and reconnect (and catch up) as soon as it's opened again. Each connection lasts up to 4 minutes on Vercel's Hobby plan and then reconnects by itself; while it is down the app checks every 3 seconds.
- **One trip currency.** Expenses paid in other currencies are converted into it at the rate the payer confirms when adding them; balances and settlement are always in the trip currency. The suggested rate is the latest ECB reference rate, not a card or exchange-counter rate, and there is no suggestion for the Sri Lankan rupee (type the rate).
- **Travel times are estimates.** Road journeys use OSRM's driving time (bus, scooter, auto and walking times are scaled from it), not live traffic; trains, flights and ferries use straight-line distance with average speeds, not timetables. CO₂ figures are per-km averages.
- **The AI guide and bill scanning depend on Gemini's free tier**, which is often overloaded. The built-in guide covers Delhi, Jaipur, Ajmer, Pushkar, Udaipur, Agra and Goa, and other places get general tips; if a bill can't be read, you type it in.
- **Offline mode works for trips opened before on that phone.** A trip never opened on the phone needs a connection the first time. Offline, adding expenses and recording payments work; editing, deleting and route changes need a connection (replaying them later could overwrite someone else's newer change).
- **Provably minimal settlement up to 18 people** with non-zero balances; larger groups get a greedy plan with at most n - 1 payments.
- Demo copies are deleted after 3 days without changes.

More detail on the design choices is in [docs/DECISIONS.md](docs/DECISIONS.md), a 2-minute walkthrough to present live is in [docs/DEMO_SCRIPT.md](docs/DEMO_SCRIPT.md), and the recorded demo is [docs/demo/tripsplit-demo-v2.mp4](docs/demo/tripsplit-demo-v2.mp4).
