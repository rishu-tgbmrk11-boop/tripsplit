# Every feature, its worst case, and the result

Every feature of TripSplit, down to the small ones, with the worst case it was pushed to and what happened. All of it is automated and re-runnable:

| Suite | What it does | Command | Result |
|---|---|---|---|
| Unit, property and database tests | Money engine, rounding, settlement, by-item split, voice parser, currency, export, every server operation on a real Postgres | `npx vitest run` | **80/80** |
| API stress | 25 worst cases against a running server: limits, huge trips, races, bad input, security | `npx tsx scripts/stress.ts <url>` | **25/25** |
| Screen stress | 10 worst cases in a real browser on a 320 px phone: longest names, crore amounts, every sheet, lost and hanging saves, offline, slow 3G | `npx tsx scripts/stress-screens.ts <url>` | **10/10** |
| Lag timings | Every screen timed on a phone with the CPU slowed 4×, with 40 and with 600 expenses | `npx tsx scripts/stress-ui.ts <url>` | see [Lag](#lag-on-a-slow-phone) |
| Full app, four phones | The PS Section 9 trip tapped through on four browsers, every Section 5 edge case | `npx tsx scripts/e2e-ui.ts <url>` | **23/23** (local and live) |
| Live smoke test | Security headers, API, demo, real-time, offline files on the deployed site | `npx tsx scripts/verify-live.ts <url>` | **18/18** (live) |

The stress scripts create data, so they were run against a local production build (`next build && next start`) with a local database, never against production. The last two were also run on the live site after deploying.

## Bugs the stress tests found (all fixed and re-tested)

| # | Found by | Bug | Fix |
|---|---|---|---|
| 1 | API stress | A name made only of invisible characters (zero-width spaces) was accepted, giving a person with a blank name | Names, titles, stop and trip names must contain a visible character |
| 2 | API stress | A file that isn't a photo sent to the bill scanner returned 503 ("try later") | It now returns 422 "That file isn't a photo" before calling the AI |
| 3 | Lag timings | The Balances tab blocked a slow phone for 640 ms (the chart library) | Charts are now small hand-drawn SVGs: about 115 ms |
| 4 | Lag timings | A 600-expense list blocked for 577 ms when opening the Expenses tab | 60 rows at a time with "Show more", plus a search box: about 140 ms |
| 5 | Lag timings | Saving waited for the network round trip (0.5 to 2 s on mobile data) | New expenses and payments appear at once and are sent in the background |
| 6 | Screen stress | A save on a stalled connection could spin forever | It gives up after 15 s and keeps the change on the phone, sent again later |
| 7 | Screen stress | Crore-sized totals spilled out of their cards on a 320 px phone | Long amounts step down in size |
| 8 | Screen stress | The Balances table and the three stat boxes were too wide for crore amounts | The table scrolls inside its card; the stat boxes shorten to ₹6.1Cr (exact on hover) |
| 9 | Screen stress | A long route name pushed a sheet's close button off the screen | Sheet titles wrap; the close button never shrinks |
| 10 | Screen stress | "Invite not opened" wrapped into a three-line blob next to long names | Tags never wrap |
| 11 | Screen stress | The map threw an error (`_leaflet_pos`) when the tab changed while it was still zooming | The map only refits when visible, without animation |
| 12 | Full app test | After someone left "now", other phones kept saying "leaves at …" | The server time shown to phones comes from the same clock that stamps exits |

## Lag on a slow phone

Chrome with the CPU slowed 4× (a mid-range phone), 390 px screen. "Blocked" is the time the screen could not respond (tasks over 50 ms). Before = the build at the start of this round.

| Screen | Before | After (40 expenses) | After (600 expenses) |
|---|---|---|---|
| Open a trip | 651 ms blocked | 390 ms | 590 ms |
| Expenses tab | 577 ms (600 exp.) | 136 ms | 202 ms |
| Balances tab (analysis + charts) | 641 ms | 115 ms | 254 ms |
| Open the Add expense form | about 250 ms | 200 ms | 215 ms |
| Typing in the form | no lag | no lag | no lag |
| Save, on a 1.5 s network | waited for the network | shown in 0.2 s | shown in 0.2 s |
| Scrolling the list | no lag | no lag | no lag |

## Every feature

### Trip and group

| Feature | Worst case tested | Result |
|---|---|---|
| Create a trip (name, origin, destination, dates, currency, mode) | 60-character name, 80-character places, end before start, empty body, year 275760, 3 MB body | Saved / clear 400 for each bad one |
| Trip Admin role | A member tries 7 admin actions (close, rename, remove, roles, override…) | All 7 refused (403) |
| Invite by link, 6-character code, QR; Copy, WhatsApp, Share | A bad invite code; joining from the link on three phones | 404; all joined (full app test) |
| Join an ongoing trip at any time | 12 people join at the same moment; the same name 5× at once; racing to the 30-person cap | All 12 saved, no duplicates; 1 copy of the name; stops at exactly 30 (8 refused) |
| Add someone by name (admin) | 30th person added, 31st refused, by admin and by link | Exact limit enforced both ways |
| Claim your name from the invite link on your own phone | Four phones | Pass (full app test) |
| Leave early (now or later), come back | Charged at the exact join instant but not 1 ms before; not charged at the exact leave instant; leaving before joining | ₹5 / ₹0 / ₹0 / ₹5 as expected; 400 |
| Only an admin can backdate an exit | A server rule (5 minutes' grace for a slow clock) | Not covered by an automated test |
| Names in any language | Hindi, emoji, HTML, 41 characters, invisible-only, duplicate name | Stored exactly / 400 / 400 / 409 |
| Act as another person (demo), sign in on another device | Token of another trip, junk token, removed person's token | All 401 |
| Trip settings (rename, dates, currency, budget) | Shrinking the dates after expenses exist | Nothing lost; the expense stays counted |
| Close and reopen the trip | Closing while 20 expenses are being added | Each is either saved before the close or refused, never half; settlement matches |

### Route

| Feature | Worst case tested | Result |
|---|---|---|
| Any number of stops between origin and destination | 40 stops (the limit), the 41st refused | Order consistent |
| Insert a stop anywhere | 20 stops inserted at the same spot at the same moment | All saved, one order on every phone, destination still last |
| Travel mode per journey | Mode changed on one phone | Other phones updated in 6 ms (full app test) |
| Arrival, departure, stay, notes | Full app test | Pass |
| Delete a stop that has expenses; undo | Deleting it, restoring it, going below 2 stops | Expenses kept; restored; below 2 refused |
| Map with the route | 40 stops, tab switched mid-zoom | No error (bug 11 fixed) |
| Real road distance and time, CO₂ | 40 stops | Shown; if OSRM can't be reached the app uses its straight-line estimate (by design, not stress-tested) |
| Place search (Photon) | Full app test (typing places on the phone) | Pass |
| AI guide for a stop ("Places & local food") | A stop that doesn't exist; the guide sheet opened on a 320 px phone | 404; sheet fits. Gemini overload falls back to the built-in guide (by design, not stress-tested) |

### Expenses

| Feature | Worst case tested | Result |
|---|---|---|
| Add an expense | 600 expenses, 25 at a time | None lost; balances sum to zero |
| Amount limits | ₹1 crore (max) saved; over the max, zero, negative, fractional paise, text, null, 1e300, true | Max saved; every bad one 400 |
| Exact rounding | ₹0.01 among 30 people; 600 × ₹1 crore | Whole paise, totals exact to the paisa (₹8,511 crore) |
| Equal split (all or some people) | Late joiner, early leaver, ₹100 among 3 | ₹33.34 + ₹33.33 + ₹33.33 = ₹100.00 |
| Exact amounts split | Mismatch, negative share, a stranger, all zero, nobody picked | All 400 |
| Split by shares (2:1:1) | Mixed into the 600-expense trip | Pass |
| Split by item (tax shared in proportion) | ₹330 bill, items ₹300 | ₹73.34 / ₹73.34 / ₹183.32 (sums to ₹330) |
| Paid in another currency | Wrong converted amount, unknown currency, the trip's own currency | 400 / 400 / 400; correct one 200 |
| Scan a bill (photo) | A file that isn't a photo; wrong type | 422 (bug 2 fixed) / 400 |
| Say it (voice) | "Chirag paid 450 for chai and samosa split with Bala"; Hinglish | Filled correctly; ₹225 each |
| Fixed costs entered up front | Hotel for 3 named people | ₹3,000 × 3 |
| Late joiner rule + admin "include" | Neha joins Day 4 | Not charged for Day 1–2; admin include and undo work on every phone |
| Edit an expense | 30 phones edit the same expense at the same moment | Exactly 1 saved, 29 get "someone changed this", nothing half-saved |
| Save twice (double tap, retries) | Same expense sent 10 times at once; double tap on Save | Saved exactly once |
| Instant save | 1.5 s network | Shown in 0.2 s, confirmed after 2.1 s |
| Lost reply | The server saved it but the reply never arrived | Sent again automatically; saved once |
| Hanging save | The server never answers | Gives up at 15 s, keeps it, sends it later; saved once |
| Offline entry | 3 expenses offline, app reloaded while offline, then back online | All kept and each saved once |
| Delete with Undo | Full app test | Pass |
| Text safety | `<script>` and `<img onerror>` as titles | Shown as text; nothing runs |
| Category guessed from the title | Typing "dinner" | Food is picked (seen in the full app test; no separate automated test) |
| Filters, search, "Show more" | 600 expenses | Opens in about 140 ms (bug 4 fixed) |
| CSV export | Titles starting with = + - @ (spreadsheet formulas) | Escaped so they open as text |

### Balances and settlement

| Feature | Worst case tested | Result |
|---|---|---|
| Live balances on every screen | 600 expenses, 200 payments | Sum to zero to the paisa |
| Why this balance? (ledger) | Late joiner sees why | Pass (full app test) |
| Minimum-payment settlement | 18 people (exact search) and 30 people (greedy) | 26 ms, 13 payments (optimal); 0.1 ms, 22 payments |
| Circular debts | A→B→C→A | Simplified away: "Everyone is settled up" |
| Record a payment (UPI or cash), undo | 20 recorded and undone at once by both sides; paying yourself or a stranger | Balances add up; 400 / 400 |
| Only the payer or receiver gets the buttons | Third person | No buttons |
| Pay sheet: UPI link and QR, Paid by UPI or cash; WhatsApp reminder; copy the plan | Neha pays Aman in cash on her phone | Aman's phone listed it 76 ms later (full app test); the UPI app hand-off itself can't be automated |
| End-of-trip analysis and charts | 30 people, 40 stops, crore amounts on a 320 px phone | Fits (bugs 7 and 8 fixed) |
| Trip recap image | Made on the phone | 1080 × 1920 |
| Group budget bar | Demo trip at 50% of its budget | Shown (screen stress); the over-budget colour is not covered by an automated test |

### Sync, offline and safety

| Feature | Worst case tested | Result |
|---|---|---|
| Real-time sync (server-sent events) | 30 phones watching one trip | 30 of 30 heard the change, slowest 39 ms |
| Polling fallback | A huge trip that hasn't changed, 30 polls | 2 ms each, a few bytes |
| Honest Live / Offline badge | Four phones live; network switched off and back on | "Live" on every phone; offline banner, then synced (full app test) |
| Installable, opens with no network | Trip reloaded with the network off | Opened from the phone's copy |
| Activity feed and change alerts | The feed opened from every tab on a 320 px phone | Fits, no errors (screen stress) |
| Demo trip | 15 visitors at the same moment | 15 private copies, p95 211 ms |
| Broken requests never crash the server | Bad JSON, empty body, array, unknown operation, wrong types, 3 MB body, bad ids, bad dates | Clear 4xx every time, never a 500 |
| No framing by other sites | Live headers | Pass (live smoke test) |
| Small screens | 320 px phone, every tab scrolled, 15 sheets opened | Nothing spills off the screen; no page errors |
