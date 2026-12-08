import "server-only";
import { generateNKeysBetween } from "fractional-indexing";
import { isCurrency } from "@/lib/engine";
import { wallToUtcIso } from "@/lib/time";
import { createSession, hashToken, newId, newInviteCode } from "./auth";
import { db, type Tx } from "./db";
import { badRequest, conflict, notFound } from "./errors";
import { bumpRev } from "./realtime";
import { createTripInput, joinInput } from "./validation";

function validTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** Create a trip: the creator becomes its admin and is on the trip from the start. */
export async function createTrip(body: unknown) {
  const input = createTripInput.parse(body);
  if (!isCurrency(input.currency)) throw badRequest("That currency isn't supported yet.");
  const timezone = validTimeZone(input.timezone) ? input.timezone : "Asia/Kolkata";
  const sql = db();
  return sql.begin(async (tx) => {
    const tripId = newId();
    const code = await uniqueInviteCode(tx);
    await tx`
      insert into trips (id, name, start_date, end_date, currency, timezone, invite_code)
      values (${tripId}, ${input.name}, ${input.startDate}::date, ${input.endDate}::date, ${input.currency}, ${timezone}, ${code})`;
    const memberId = newId();
    await tx`
      insert into members (id, trip_id, name, role, joined_at, claimed, sort_order)
      values (${memberId}, ${tripId}, ${input.yourName}, 'admin', null, true, 0)`;
    const [k1, k2] = generateNKeysBetween(null, null, 2);
    const originId = newId();
    const destId = newId();
    for (const [sid, place, pos] of [
      [originId, input.origin, k1],
      [destId, input.destination, k2],
    ] as const) {
      await tx`
        insert into stops (id, trip_id, name, position, lat, lon, place_detail, updated_by)
        values (${sid}, ${tripId}, ${place.name}, ${pos}, ${place.lat ?? null}, ${place.lon ?? null}, ${place.placeDetail ?? null}, ${memberId})`;
    }
    await tx`insert into legs (trip_id, from_stop_id, to_stop_id, mode, updated_by) values (${tripId}, ${originId}, ${destId}, ${input.mode}, ${memberId})`;
    await tx`insert into activity (trip_id, member_id, kind, message) values (${tripId}, ${memberId}, 'trip.create', ${`${input.yourName} created the trip`})`;
    const token = await createSession(tx, tripId, memberId);
    return { tripId, memberId, token };
  });
}

async function uniqueInviteCode(tx: Tx): Promise<string> {
  for (let i = 0; i < 5; i++) {
    const code = newInviteCode();
    const [hit] = await tx`select 1 from trips where invite_code = ${code}`;
    if (!hit) return code;
  }
  throw new Error("Could not generate an invite code");
}

export function normaliseCode(code: string) {
  return code.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
}

/** Public preview of a trip behind an invite code (no expenses, only what the join screen needs). */
export async function previewJoin(code: string, token: string | null) {
  const sql = db();
  const [trip] = await sql<{ id: string; name: string; startDate: string; endDate: string; status: string; isDemo: boolean }[]>`
    select id, name, start_date::text as "startDate", end_date::text as "endDate", status, is_demo as "isDemo"
    from trips where invite_code = ${normaliseCode(code)}`;
  if (!trip) throw notFound("This invite link or code isn't valid. It may have been reset by the trip admin.");
  const members = await sql<{ id: string; name: string; claimed: boolean; role: string }[]>`
    select id, name, claimed, role from members where trip_id = ${trip.id} order by sort_order`;
  let alreadyMember: string | null = null;
  if (token) {
    const [s] = await sql<{ memberId: string }[]>`select member_id as "memberId" from sessions where token_hash = ${hashToken(token)} and trip_id = ${trip.id}`;
    alreadyMember = s?.memberId ?? null;
  }
  const [stops] = await sql<{ names: string[] }[]>`
    select coalesce(array_agg(name order by position collate "C"), '{}') as names from stops where trip_id = ${trip.id} and deleted_at is null`;
  return {
    trip: { ...trip, route: stops?.names ?? [] },
    members: members.map((m) => ({ id: m.id, name: m.name, claimed: m.claimed, role: m.role })),
    alreadyMember,
  };
}

/**
 * Join a trip with an invite code: either as a new person (the join time is recorded now) or
 * by claiming a person the admin already added. People who join before the trip starts count
 * as on the trip from the start.
 */
export async function joinTrip(code: string, body: unknown) {
  const input = joinInput.parse(body);
  const sql = db();
  return sql.begin(async (tx) => {
    const [trip] = await tx<{ id: string; startDate: string; timezone: string; status: string }[]>`
      select id, start_date::text as "startDate", timezone, status from trips where invite_code = ${normaliseCode(code)} for update`;
    if (!trip) throw notFound("This invite link or code isn't valid. It may have been reset by the trip admin.");
    let memberId: string;
    let name: string;
    if ("claimMemberId" in input) {
      const [m] = await tx<{ id: string; name: string; claimed: boolean }[]>`
        select id, name, claimed from members where id = ${input.claimMemberId} and trip_id = ${trip.id}`;
      if (!m) throw notFound("That person is no longer on this trip.");
      if (m.claimed) throw conflict(`${m.name} is already signed in on another device. If that's you, ask an admin for a sign-in link from the People tab.`);
      memberId = m.id;
      name = m.name;
      await tx`insert into activity (trip_id, member_id, kind, message) values (${trip.id}, ${memberId}, 'member.claim', ${`${name} joined from the invite link`})`;
    } else {
      const members = await tx<{ name: string; order: number }[]>`select name, sort_order as "order" from members where trip_id = ${trip.id}`;
      if (members.some((m) => m.name.toLowerCase() === input.name.toLowerCase())) {
        throw conflict(`There's already someone called ${input.name} on this trip. If that's you, pick your name from the list; otherwise add an initial (e.g. ${input.name} K).`);
      }
      // Someone already on the trip may still claim their name (to see the final settlement and
      // pay), but nobody new joins a closed trip: the settlement is final.
      if (trip.status === "closed") throw conflict("This trip is closed, so nobody new can join. Ask a trip admin to reopen it.");
      if (members.length >= 30) throw badRequest("This trip is full (30 people max).");
      memberId = newId();
      name = input.name;
      const now = new Date();
      const tripStart = new Date(wallToUtcIso(trip.startDate, trip.timezone));
      // Join time is recorded now. Before the trip starts there's nothing to exclude them from.
      const joinedAt = now < tripStart ? null : now.toISOString();
      const order = Math.max(-1, ...members.map((m) => m.order)) + 1;
      await tx`
        insert into members (id, trip_id, name, role, joined_at, claimed, sort_order)
        values (${memberId}, ${trip.id}, ${name}, 'member', ${joinedAt}::timestamptz, true, ${order})`;
      await tx`insert into activity (trip_id, member_id, kind, message) values (${trip.id}, ${memberId}, 'member.join', ${`${name} joined the trip`})`;
    }
    const token = await createSession(tx, trip.id, memberId);
    await bumpRev(tx, trip.id);
    return { tripId: trip.id, memberId, token };
  });
}
