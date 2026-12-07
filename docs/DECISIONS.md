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
- **Decision:** the transaction that bumps `trips.rev` also calls `pg_notify('trip_rev', '<trip>:<rev>')`. Each server instance holds one `LISTEN` connection (a direct Neon connection; the pooled one can't listen) shared by all open streams on it. Every open phone reads `/api/trips/:id/events` (server-sent events, read with `fetch` so the token goes in a header, not the URL) and fetches the new snapshot as soon as a revision arrives. The 3-second polling from decision 6 stays as the fallback and slows to every 30 s while the live connection is up.
- **Why:** the PS lists real-time sync as a bonus, and two people at a dinner table should see each other's expense appear instantly. NOTIFY is delivered only on commit, so a refused or rolled-back change is never announced. Server-sent events need no extra service or account and work on Vercel functions.
- **Cost:** a stream holds a function open for up to 4 minutes (Hobby allows 5) before the phone reconnects, and phones drop it in the background. Each stream also re-checks the revision every 10 s in case a notification was lost during a reconnect.
