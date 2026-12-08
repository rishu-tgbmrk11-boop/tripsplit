# Decisions log

Short notes on the choices that shaped TripSplit, why they were made, and what they cost. Newest last.

## 1. Money is integer paise, computed by a pure engine
- **Decision:** every amount is an integer number of minor units (paise). Splits, balances, settlement and analysis live in `src/lib/engine`, a pure TypeScript module with no I/O, used by both the server and the UI previews.
- **Why:** floats lose paise (0.1 + 0.2), and the PS requires deterministic money logic. One engine on both sides means the preview a user sees before saving is exactly what the server stores.
- **Cost:** amounts must be parsed carefully from text (`parseAmountToPaise`, no `parseFloat`).

## 2. Rounding: floor shares, leftover paise to the payer first
- **Decision:** equal splits give everyone `floor(amount / n)`; the `amount mod n` leftover paise go one each to the payer first, then in join order. Shares use largest remainder. Exact splits must match the total.
- **Why:** shares always add up exactly, the result is deterministic on every device, and the payer (who already fronted the money) absorbs the odd paisa instead of someone owing them an extra paisa because of rounding.

## 3. Eligibility by time, not by a checkbox list
- **Decision:** members have `joinedAt` / `leftAt`; an expense charges only people on the trip at its date and time (`joinedAt <= t < leftAt`). Explicit inclusion is a separate `includeOverride` list that only admins can change, enforced on the server.
- **Why:** it makes the late-joiner rule the default instead of something people have to remember. Hand-picking a late joiner still doesn't charge them, because the PS says admin inclusion must be explicit.
- **Detail:** costs dated before the trip starts (advance bookings) are treated as start-of-trip costs, so a hotel booked a week earlier is shared by the founding group rather than by nobody.

## 4. Settlement: exact minimum up to 18 people, greedy above
- **Decision:** compute net balances, then find the largest partition into zero-sum groups with a bitmask DP (2^n), and settle each group greedily.
- **Why:** greedy alone is not minimal (it can miss sub-groups that cancel out). The DP gives a provably minimal number of payments and runs in milliseconds for real trip sizes. Netting first makes circular debts vanish.
- **Cost:** exponential, so it is capped at 18 people with a non-zero balance; larger groups fall back to greedy (at most n - 1 payments) and the UI stops claiming "fewest possible".

## 5. Concurrency: trip row lock + per-record versions + client ids
- **Decision:** every write runs in a transaction that locks the trip row (`SELECT ... FOR UPDATE`). Updates carry the record's `version`; a stale version gets 409. Adds use ids generated on the client, so retries and double taps are idempotent. The trip has a `rev` counter bumped on every change.
- **Why:** "two people editing at the same time" must never lose or mix data. Serialising writes per trip is simple and fast enough for a group of friends, and the version check stops a stale screen from overwriting someone else's edit. On a 409 the app reloads the latest data and tells the user.
- **Cost:** writes to one trip are serialised; fine for trips, not for thousands of writers.

## 6. Sync by polling a revision number
- **Decision:** clients poll `?since=rev` every 3 s while the tab is visible and download the full snapshot only when `rev` changed.
- **Why:** works on serverless (no long-lived sockets), survives cold starts and flaky mobile networks, and costs one tiny query per poll. The PS minimum is refresh-based sync; this gets close to real time without extra infrastructure.

## 7. Route order with fractional indexing; modes stored per journey
- **Decision:** stops have a `position` string (fractional index) so inserting between two stops never renumbers others. Travel modes live in a `legs` table keyed by (from stop, to stop).
- **Why:** inserting Ajmer between Jaipur and Pushkar writes one row and gives the same order on every phone, even with concurrent inserts (they are serialised by the trip lock). Keying modes by the pair means inserting a stop creates two new journeys (both inheriting the old mode) and removing it restores the original journey and its mode.

## 8. Device identity instead of accounts
- **Decision:** creating or joining a trip returns a random bearer token stored in the browser. No sign-up, passwords or emails.
- **Why:** friends join from a WhatsApp link in seconds, which matters more for a group trip than full accounts in a 1-day build. Admins can pre-add names that people claim once.
- **Cost:** a new phone or cleared browser loses the token. Mitigated with sign-in links: a member can make a QR/link for their own second device, and an admin can make one for someone who lost their phone. The token rides in the URL fragment (`#as=…&k=…`), which browsers don't send to the server, and is removed from the address bar once stored.

## 9. A fresh demo trip per visitor
- **Decision:** "Open the Rajasthan demo trip" creates a private copy of the Section 9 scenario with dates relative to today (today is Day 6), stores tokens for all four people, and shows an "act as" switcher.
- **Why:** evaluators can poke at the demo without breaking it for each other, and can see the trip from Neha's phone in one tap. Old demo copies are cleaned up after 3 days without changes (measured by `updated_at`, because `created_at` is back-dated to fit the story).

## 10. AI only for suggestions, with a fallback
- **Decision:** the stop guide asks Gemini for places, food and tips (structured JSON output, validated with zod), caches good answers per place, and falls back to a built-in guide or general tips.
- **Why:** the PS allows LLMs for suggestions only and requires graceful failure. The free tier often answers 503 "high demand" after a long wait, so the models are asked in parallel with a 9-second cap and the first valid answer wins; trying them one after another used to run out the clock.

## 11. Neon + Vercel in Singapore
- **Decision:** Neon Postgres (pooled URL) and Vercel functions both in Singapore (`sin1`).
- **Why:** closest free-tier region to India; keeping the function next to the database keeps each locked transaction short.

## 12. Bill scanning: the model reads, code converts, the person confirms
- **Decision:** the photo is shrunk on the phone (max 1600 px JPEG, a few hundred KB), sent to `/api/trips/:id/scan`, and Gemini returns the printed grand total *as text* plus title, category, date and time. The server converts the total with `parseAmountToPaise`, the same parser as typed amounts. The result only pre-fills the form; nothing is saved until the person taps Add.
- **Why:** paper bills are the biggest source of "I'll add it later" on Indian trips, and the PS forbids an LLM from calculating money. Copying a printed number is extraction, not calculation, and the person still sees and confirms it, with the late-joiner preview right below.

## 13. Offline outbox for adds
- **Decision:** when the phone is offline, `expense.add` and `transfer.add` are stored in a localStorage outbox, merged into the screen as "saved on this phone", and sent in order when the connection returns. Other operations still need a connection.
- **Why:** trains, highways and hill towns lose signal exactly when people are paying for things. Adds are safe to replay because their ids are made on the phone and the server ignores a repeat; edits and route changes are not queued because replaying them later could overwrite someone else's newer change (they would just get a 409).

## 14. Tests at three levels
- **Decision:** engine unit and property tests (fast-check), database integration tests against real Postgres (local Docker and Neon), and a black-box script that runs every Section 5 case against the live URL.
- **Why:** evaluators run hidden Section 5 tests on the live site, so the live check is the one that matters most. The DB tests caught a real bug: postgres.js JSON-encoded jsonb parameters twice, which silently broke "some people" and exact splits until it was fixed with `::text::jsonb`.

## 15. Only the payer or the receiver can record a payment
- **Decision:** `transfer.add` and `transfer.delete` are refused (403) unless the caller is the payer or the receiver. Admins get no exception. The UI shows **Pay** to the payer, **Received?** to the receiver and no button to anyone else.
- **Why:** a payment is between two people. Before this, any member could mark someone else's debt as paid, which a tester caught on the live site. Letting either side record it covers both "I paid" and "I got the cash", and either of them can undo a mistake.

## 16. Real-time sync: Postgres NOTIFY, pushed over server-sent events
- **Decision:** the transaction that bumps `trips.rev` also calls `pg_notify('trip_rev', '<trip>:<rev>')`. Each server instance holds one `LISTEN` connection (a direct Neon connection; the pooled one can't listen) shared by all open streams on it. Every open phone reads `/api/trips/:id/events` (server-sent events, read with `fetch` so the token goes in a header, not the URL) and fetches the new snapshot as soon as a revision arrives. The 3-second polling from decision 6 stays as the fallback and slows to every 10 s while the live connection is up (it was 30 s until a final live test saw one update arrive 20 s late; the 10 s check bounds that).
- **Why:** the PS lists real-time sync as a bonus, and two people at a dinner table should see each other's expense appear instantly. NOTIFY is delivered only on commit, so a refused or rolled-back change is never announced. Server-sent events need no extra service or account and work on Vercel functions.
- **Cost:** a stream holds a function open for up to 4 minutes (Hobby allows 5) before the phone reconnects, and phones drop it in the background. Each stream also re-checks the revision every 10 s in case a notification was lost during a reconnect.

## 17. "Now" is the server's clock, to the second
- **Decision:** when a new expense is added at "now", or someone joins or leaves "now", the phone sends no time and the server stamps it. Times typed by hand stay minute-precision.
- **Why:** the four-phone browser test found two real bugs: if Neha joined at, say, 10:30:41 and the scooter was added in the same minute, the expense was stored as 10:30:00, before her join, so she wasn't charged; leaving "now" had the mirror problem. One clock with seconds fixes both, and it is the same clock that records joins and exits.

## 18. One static page serves every trip URL
- **Decision:** `next.config.ts` rewrites `/t/:id` to a static `/trip` page, and the trip app reads the id from the address bar in the browser.
- **Why:** with `cacheComponents`, a dynamic route's first load needs a second request to the server for its content, which fails with no network and left the installed app blank offline. Every trip page is now the same static document (all data comes from the API anyway), so the service worker can serve any saved trip offline from one cached copy.

## 19. Service worker: network first for pages, cache first for built files, never the API
- **Decision:** pages are fetched from the network and the copy is saved; offline, the saved copy is used. Hashed `/_next/static` files are cache-first. The API, the live stream, Next.js router payloads and other sites are never cached. The trip data offline comes from the app's own saved snapshot per trip and person, and offline adds go through the outbox (decision 13).
- **Why:** online, nobody should ever see stale code or data; offline, the app must still open. Keeping the API out of the cache means money data is never served from an old copy by mistake.

## 20. Road distances from OSRM, fetched by the phone, one at a time
- **Decision:** each phone asks the public OSRM server for each consecutive pair of stops with coordinates, one request at a time with a 1.1 s gap (its usage policy), an 8 s timeout, and keeps the answer on the phone. Car time is OSRM's; bus is ×1.35 + 20 min, scooter ×1.15, auto at 25 km/h and walking at 4.5 km/h over the road distance.
- **Why:** a straight line with a fixed road factor can be far off on winding or indirect roads; the routed road is what people actually drive. No key or server cost, and if OSRM is slow or down the leg quietly keeps the old estimate, labelled as such.

## 21. Foreign-currency expenses: the person confirms the rate, integer maths converts
- **Decision:** an expense can be typed in another currency. The phone suggests the latest ECB rate (Frankfurter; AED and NPR by their pegs), the payer can change it, and the converted amount is `round(amount × rate)` in exact integer arithmetic (rate stored × 1,000,000, BigInt, half away from zero). The server recomputes the conversion and refuses the expense if it doesn't match to the paisa. The original amount, currency and rate are stored with the expense; the converted amount is the only one the engine uses.
- **Why:** Indian groups often have a leg abroad or pay a booking in dollars. A suggested rate saves looking it up, but the rate you actually paid (card markup, exchange counter) is the one that should count, so it is never applied without the person seeing it. No float or AI touches the converted money.

## 22. Place search ranks cities first, without a map bias
- **Decision:** Photon is asked for 15 results with no location bias, then cities, towns, states and countries come first, Indian places first among equals.
- **Why:** with a bias towards the middle of India, typing "Udaipur" offered only villages and districts in Madhya Pradesh, so road times were nonsense. The browser test caught it on the live map.

## 23. Rules that stop one person shifting costs onto the others
- **Decision:** after an outside audit of the live site: (1) a member may set their own exit only from now on; backdating it needs an admin (5 minutes' grace for a slow phone clock). (2) A closed trip takes no new members; someone already listed can still claim their name to see the final settlement and pay. (3) An expense's date must be within a year before the trip starts and a month after it ends. (4) Split errors are written in rupees, not paise.
- **Why:** the engine charges people only while they are on the trip, which is the point of the app, but it means the exit time decides who pays. A member who could set it to yesterday could step out of the hotel bill after the fact. The date bounds catch typos that would otherwise create a "Day 1124" that skews the day-by-day chart.
- **Kept open on purpose:** any member can still edit any expense, because the PS treats two people editing at once as a normal case; every change is versioned, in the activity feed and undoable.

## 24. Split by item is saved as exact amounts; voice entry is rules, not AI; the recap is drawn on the phone
- **Decision:** "By item" works out each person's share on the phone (items split among who had them, then tax and service in proportion, largest remainder) and saves it as an exact split, with the item list in the notes. Voice entry uses the browser's speech recognition to get text, then a deterministic parser (amount, payer, people, title) fills the form. The recap image is drawn on a canvas in the browser.
- **Why:** an exact split is already checked by the server (shares must add up to the total) and understood by every screen, the export and older phones, so no schema change was needed. Voice is about money, so the AI is kept out of it: the amount is read by exact decimal arithmetic, works offline, and the person confirms. Drawing the recap on the phone means nothing about the trip is uploaded to make it.
- **Cost:** editing a by-item expense later shows it as exact amounts, not items (the items stay readable in the notes). Speech recognition depends on the browser (Chrome, Edge, Safari, Android); elsewhere you type the sentence.

## 25. Saves show at once; charts are hand-drawn; long lists render in pages
- **Decision:** a new expense or payment goes into the same on-phone outbox as offline changes and is shown at once ("Saving…"), then sent in the background, in order. A save that hangs gives up after 15 s and waits on the phone. The charts are small SVG components written for the app instead of a chart library, and the expense list renders 60 rows at a time with "Show more" and a search box. The server time sent to phones comes from the app server's clock, the clock that stamps "now" for expenses, joins and exits.
- **Why:** stress tests on a phone with the CPU slowed 4× showed the chart library blocking the screen for 640 ms and a 600-expense list for 577 ms, and every save waited for a mobile network round trip. Client-made ids already made repeats harmless, so sending in the background could reuse the offline outbox without risk of double saves (checked with a lost reply and a hanging request). Mixing a database clock half a second behind with exit times stamped by the app server kept "leaves at…" on screen after someone had left.
- **Cost:** if the server refuses a background save (say the trip was closed a moment earlier), the form has already closed, so a toast says why and the person retypes it. Very long lists need a tap on "Show more" (or a search) to reach old expenses.
