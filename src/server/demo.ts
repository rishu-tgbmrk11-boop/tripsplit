import "server-only";
import { generateKeyBetween, generateNKeysBetween } from "fractional-indexing";
import { addDays, utcToDate, wallToUtcIso } from "@/lib/time";
import { createSession, newId, newInviteCode } from "./auth";
import { db } from "./db";

const TZ = "Asia/Kolkata";

/**
 * Create a fresh, private copy of the PS sample scenario (Section 9) for whoever opens the demo,
 * so evaluators never trip over each other. Dates are relative to today so that "now" is the
 * last day of the trip (Day 6) and anything new you add lands on that day.
 *
 *  - Aman creates "Rajasthan Trip": Delhi -> Jaipur (train) -> Pushkar (cab) -> Udaipur (bus), invites Riya and Karan.
 *  - Jaipur hotel ₹9,000 paid by Aman, fixed cost shared by Aman, Riya, Karan.
 *  - Day 2: Riya pays ₹2,400 for dinner, split equally among all three.
 *  - Day 3: Ajmer is inserted between Jaipur and Pushkar.
 *  - Day 4: Neha joins via the link. Karan pays ₹1,200 for scooters, split among all four.
 */
export async function createDemoTrip() {
  const sql = db();
  // Keep the database tidy: demo copies live for 3 days.
  // created_at is back-dated to fit the story, so age is measured by updated_at (real time of
  // the last change): only demo copies nobody has touched for 3 days are removed.
  await sql`delete from trips where is_demo and updated_at < now() - interval '3 days'`;

  const today = utcToDate(new Date(), TZ);
  const start = addDays(today, -5);
  const end = today;
  const t = (day: number, hhmm: string) => wallToUtcIso(`${addDays(start, day - 1)}T${hhmm}`, TZ);

  return sql.begin(async (tx) => {
    const tripId = newId();
    await tx`
      insert into trips (id, name, start_date, end_date, currency, timezone, invite_code, is_demo, budget_paise, created_at)
      values (${tripId}, 'Rajasthan Trip', ${start}::date, ${end}::date, 'INR', ${TZ}, ${newInviteCode()}, true, 2500000, ${t(-2, "20:00")}::timestamptz)`;

    const people = [
      { key: "aman", name: "Aman", role: "admin", joinedAt: null, created: t(-2, "20:00"), upi: "aman@example" },
      { key: "riya", name: "Riya", role: "member", joinedAt: null, created: t(-2, "20:05"), upi: "riya@example" },
      { key: "karan", name: "Karan", role: "member", joinedAt: null, created: t(-2, "20:06"), upi: "karan@example" },
      { key: "neha", name: "Neha", role: "member", joinedAt: t(4, "10:30"), created: t(4, "10:30"), upi: "neha@example" },
    ] as const;
    const ids: Record<string, string> = {};
    for (const [i, p] of people.entries()) {
      ids[p.key] = newId();
      await tx`
        insert into members (id, trip_id, name, role, upi_id, joined_at, claimed, sort_order, created_at)
        values (${ids[p.key]}, ${tripId}, ${p.name}, ${p.role}, ${p.upi}, ${p.joinedAt}::timestamptz, true, ${i}, ${p.created}::timestamptz)`;
    }

    // Route as originally planned, then Ajmer inserted between Jaipur and Pushkar (as on Day 3).
    const [kDelhi, kJaipur, kPushkar, kUdaipur] = generateNKeysBetween(null, null, 4);
    const kAjmer = generateKeyBetween(kJaipur, kPushkar);
    const stops = [
      { key: "delhi", name: "Delhi", pos: kDelhi, lat: 28.6139, lon: 77.209, detail: "Delhi, India", arrive: null, depart: t(1, "06:00"), notes: "Shatabdi from New Delhi station, 6:00 am." },
      { key: "jaipur", name: "Jaipur", pos: kJaipur, lat: 26.9124, lon: 75.7873, detail: "Jaipur, Rajasthan, India", arrive: t(1, "10:35"), depart: t(3, "09:00"), notes: "Hotel near Hawa Mahal. Amber Fort on Day 2 morning." },
      { key: "ajmer", name: "Ajmer", pos: kAjmer, lat: 26.4499, lon: 74.6399, detail: "Ajmer, Rajasthan, India", arrive: t(3, "11:30"), depart: t(3, "16:30"), notes: "Added on Day 3: Ajmer Sharif Dargah and Ana Sagar lake." },
      { key: "pushkar", name: "Pushkar", pos: kPushkar, lat: 26.4897, lon: 74.5511, detail: "Pushkar, Rajasthan, India", arrive: t(3, "17:15"), depart: t(5, "08:00"), notes: "Sunset at Savitri Temple. Neha meets us here." },
      { key: "udaipur", name: "Udaipur", pos: kUdaipur, lat: 24.5854, lon: 73.7125, detail: "Udaipur, Rajasthan, India", arrive: t(5, "14:30"), depart: t(6, "18:00"), notes: "Boat ride on Lake Pichola." },
    ];
    const sid: Record<string, string> = {};
    for (const s of stops) {
      sid[s.key] = newId();
      await tx`
        insert into stops (id, trip_id, name, position, lat, lon, place_detail, arrive_at, depart_at, notes, updated_by, created_at)
        values (${sid[s.key]}, ${tripId}, ${s.name}, ${s.pos}, ${s.lat}, ${s.lon}, ${s.detail}, ${s.arrive}::timestamptz,
          ${s.depart}::timestamptz, ${s.notes}, ${ids.aman}, ${s.key === "ajmer" ? t(3, "09:30") : t(-2, "20:10")}::timestamptz)`;
    }
    const legs: [string, string, string][] = [
      ["delhi", "jaipur", "train"],
      ["jaipur", "pushkar", "car"], // the original journey, before Ajmer was inserted
      ["jaipur", "ajmer", "car"],
      ["ajmer", "pushkar", "car"],
      ["pushkar", "udaipur", "bus"],
    ];
    for (const [a, b, mode] of legs) {
      await tx`insert into legs (trip_id, from_stop_id, to_stop_id, mode, updated_by) values (${tripId}, ${sid[a]}, ${sid[b]}, ${mode}, ${ids.aman})`;
    }

    const expenses = [
      {
        title: "Jaipur hotel (2 nights)", amount: 900000, category: "stay", at: t(1, "12:00"), by: "aman", mode: "some",
        participants: [ids.aman, ids.riya, ids.karan], planned: true, stop: "jaipur", notes: "Booked in advance for the three of us.", created: t(-2, "20:15"),
      },
      { title: "Dinner at Chokhi Dhani", amount: 240000, category: "food", at: t(2, "20:30"), by: "riya", mode: "all", participants: [], planned: false, stop: "jaipur", notes: null, created: t(2, "21:00") },
      { title: "Scooter rental", amount: 120000, category: "transport", at: t(4, "12:00"), by: "karan", mode: "all", participants: [], planned: false, stop: "pushkar", notes: "4 scooters for the day.", created: t(4, "12:10") },
    ];
    for (const e of expenses) {
      await tx`
        insert into expenses (id, trip_id, title, amount_paise, category, occurred_at, paid_by, split_type, participant_mode,
          participants, include_override, is_planned, stop_id, notes, created_by, updated_by, created_at, updated_at)
        values (${newId()}, ${tripId}, ${e.title}, ${e.amount}, ${e.category}, ${e.at}::timestamptz, ${ids[e.by]}, 'equal', ${e.mode},
          ${JSON.stringify(e.participants)}::text::jsonb, '[]'::jsonb, ${e.planned}, ${sid[e.stop]}, ${e.notes}, ${ids[e.by]}, ${ids[e.by]},
          ${e.created}::timestamptz, ${e.created}::timestamptz)`;
    }

    const log: [string, string, string, string][] = [
      [t(-2, "20:00"), "aman", "trip.create", "Aman created the trip"],
      [t(-2, "20:05"), "riya", "member.join", "Riya joined the trip"],
      [t(-2, "20:06"), "karan", "member.join", "Karan joined the trip"],
      [t(-2, "20:10"), "aman", "leg.set", "Aman set Delhi → Jaipur to Train, Jaipur → Pushkar to Car / Cab, Pushkar → Udaipur to Bus"],
      [t(-2, "20:15"), "aman", "expense.add", "Aman added “Jaipur hotel (2 nights)” · ₹9,000"],
      [t(2, "21:00"), "riya", "expense.add", "Riya added “Dinner at Chokhi Dhani” · ₹2,400"],
      [t(3, "09:30"), "aman", "stop.add", "Aman added Ajmer between Jaipur and Pushkar"],
      [t(4, "10:30"), "neha", "member.join", "Neha joined the trip"],
      [t(4, "12:10"), "karan", "expense.add", "Karan added “Scooter rental” · ₹1,200"],
    ];
    for (const [at, who, kind, msg] of log) {
      await tx`insert into activity (trip_id, member_id, kind, message, created_at) values (${tripId}, ${ids[who]}, ${kind}, ${msg}, ${at}::timestamptz)`;
    }

    const tokens: Record<string, string> = {};
    for (const p of people) tokens[ids[p.key]] = await createSession(tx, tripId, ids[p.key]);
    return { tripId, memberId: ids.aman, token: tokens[ids.aman], demoTokens: tokens };
  });
}
