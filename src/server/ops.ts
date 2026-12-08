import "server-only";
import { generateKeyBetween, generateNKeysBetween } from "fractional-indexing";
import {
  computeSplit,
  convertToTripPaise,
  eligibilityTime,
  formatMoney,
  inactiveReason,
  rateToInput,
  type EngineContext,
  type EngineExpense,
  type EngineMember,
} from "@/lib/engine";
import { MODE_LABEL } from "@/lib/labels";
import { addDays, formatDateTime, wallToUtcIso } from "@/lib/time";
import { createSession, newId, newInviteCode, requireMember, type Caller } from "./auth";
import { db, type Tx } from "./db";
import { badRequest, conflict, forbidden, notFound } from "./errors";
import { bumpRev } from "./realtime";
import { loadSnapshot } from "./snapshot";
import { opInput, type ExpenseFields, type OpInput } from "./validation";

interface LockedTrip {
  id: string;
  name: string;
  status: "active" | "closed";
  currency: string;
  timezone: string;
  startDate: string;
  endDate: string;
  version: number;
}

interface MemberRow extends EngineMember {
  role: "admin" | "member";
  version: number;
}

interface Ctx {
  sql: Tx;
  trip: LockedTrip;
  caller: Caller;
  engine: EngineContext;
  members(): Promise<MemberRow[]>;
  log(kind: string, message: string): Promise<void>;
  money(paise: number): string;
}

type Op<K extends OpInput["op"]> = Extract<OpInput, { op: K }>;

/**
 * Run one change against a trip. Every change:
 *  1. runs in a transaction that locks the trip row (SELECT ... FOR UPDATE), so changes to the
 *     same trip are applied one at a time, in order, never interleaved;
 *  2. checks the record version for edits (optimistic concurrency): if someone else changed the
 *     record since you loaded it, you get a 409 instead of silently overwriting their change;
 *  3. bumps trips.rev and sends a NOTIFY on commit, so every other open phone is told at once
 *     (see realtime.ts); phones that missed it still pick the change up on their next poll.
 */
export async function runOp(tripId: string, token: string | null, body: unknown) {
  const input = opInput.parse(body);
  const sql = db();
  let result: unknown = null;
  await sql.begin(async (tx) => {
    const caller = await requireMember(tx, tripId, token);
    const [trip] = await tx<LockedTrip[]>`
      select id, name, status, currency, timezone, start_date::text as "startDate", end_date::text as "endDate", version
      from trips where id = ${tripId} for update`;
    if (!trip) throw notFound("This trip does not exist.");
    let memberCache: MemberRow[] | null = null;
    const ctx: Ctx = {
      sql: tx,
      trip,
      caller,
      engine: { tripStart: wallToUtcIso(trip.startDate, trip.timezone) },
      async members() {
        if (!memberCache) memberCache = await loadMembers(tx, tripId);
        return memberCache;
      },
      async log(kind, message) {
        await tx`insert into activity (trip_id, member_id, kind, message) values (${tripId}, ${caller.memberId}, ${kind}, ${message})`;
      },
      money: (p) => formatMoney(p, trip.currency),
    };
    result = await dispatch(ctx, input);
    await bumpRev(tx, tripId);
  });
  const me = await requireMember(sql, tripId, token);
  const snapshot = await loadSnapshot(sql, tripId, me);
  return { snapshot, result };
}

async function loadMembers(sql: Tx, tripId: string): Promise<MemberRow[]> {
  const rows = await sql<
    { id: string; name: string; role: "admin" | "member"; joinedAt: Date | null; leftAt: Date | null; order: number; version: number }[]
  >`select id, name, role, joined_at as "joinedAt", left_at as "leftAt", sort_order as "order", version
    from members where trip_id = ${tripId} order by sort_order, id`;
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    role: r.role,
    joinedAt: r.joinedAt ? new Date(r.joinedAt).toISOString() : null,
    leftAt: r.leftAt ? new Date(r.leftAt).toISOString() : null,
    order: r.order,
    version: r.version,
  }));
}

function dispatch(ctx: Ctx, input: OpInput): Promise<unknown> {
  switch (input.op) {
    case "trip.update":
      return tripUpdate(ctx, input);
    case "trip.close":
      return tripClose(ctx, true);
    case "trip.reopen":
      return tripClose(ctx, false);
    case "trip.rotateInvite":
      return tripRotateInvite(ctx);
    case "member.add":
      return memberAdd(ctx, input);
    case "member.update":
      return memberUpdate(ctx, input);
    case "member.remove":
      return memberRemove(ctx, input);
    case "member.deviceLink":
      return memberDeviceLink(ctx, input);
    case "stop.add":
      return stopAdd(ctx, input);
    case "stop.update":
      return stopUpdate(ctx, input);
    case "stop.move":
      return stopMove(ctx, input);
    case "stop.delete":
      return stopDelete(ctx, input, true);
    case "stop.restore":
      return stopDelete(ctx, input, false);
    case "leg.set":
      return legSet(ctx, input);
    case "expense.add":
      return expenseAdd(ctx, input);
    case "expense.update":
      return expenseUpdate(ctx, input);
    case "expense.delete":
      return expenseDelete(ctx, input, true);
    case "expense.restore":
      return expenseDelete(ctx, input, false);
    case "transfer.add":
      return transferAdd(ctx, input);
    case "transfer.delete":
      return transferDelete(ctx, input);
  }
}

// ---------------------------------------------------------------------------------------------
// Guards
// ---------------------------------------------------------------------------------------------

function assertAdmin(ctx: Ctx, what = "do that") {
  if (ctx.caller.role !== "admin") throw forbidden(`Only a trip admin can ${what}.`);
}

function assertOpen(ctx: Ctx) {
  if (ctx.trip.status === "closed") throw conflict("This trip is closed, so it can't be changed. An admin can reopen it from the Settle tab.");
}

async function memberName(ctx: Ctx, id: string | null) {
  if (!id) return "Someone";
  const m = (await ctx.members()).find((x) => x.id === id);
  return m?.name ?? "Someone";
}

const listNames = (names: string[]) =>
  names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;

// ---------------------------------------------------------------------------------------------
// Trip
// ---------------------------------------------------------------------------------------------

async function tripUpdate(ctx: Ctx, input: Op<"trip.update">) {
  assertAdmin(ctx, "change trip settings");
  if (input.version !== ctx.trip.version) {
    throw conflict("Someone else changed the trip settings a moment ago. The latest settings are loaded now; please re-apply your change.");
  }
  const start = input.startDate ?? ctx.trip.startDate;
  const end = input.endDate ?? ctx.trip.endDate;
  if (end < start) throw badRequest("The trip can't end before it starts.");
  if ((input.startDate || input.endDate || input.currency) && ctx.trip.status === "closed") assertOpen(ctx);
  if (input.currency && input.currency !== ctx.trip.currency) {
    const [{ n }] = await ctx.sql<{ n: number }[]>`
      select (select count(*) from expenses where trip_id = ${ctx.trip.id} and deleted_at is null)::int
           + (select count(*) from transfers where trip_id = ${ctx.trip.id} and deleted_at is null)::int as n`;
    if (n > 0) throw conflict("The currency can only be changed before any expenses are added.");
  }
  await ctx.sql`
    update trips set
      name = ${input.name ?? ctx.trip.name},
      start_date = ${start}::date,
      end_date = ${end}::date,
      currency = ${input.currency ?? ctx.trip.currency},
      budget_paise = case when ${input.budgetPaise === undefined} then budget_paise else ${input.budgetPaise ?? null}::bigint end,
      version = version + 1
    where id = ${ctx.trip.id}`;
  await ctx.log("trip.update", `${ctx.caller.name} updated the trip settings`);
  return null;
}

async function tripClose(ctx: Ctx, close: boolean) {
  assertAdmin(ctx, close ? "close the trip" : "reopen the trip");
  if (close && ctx.trip.status === "closed") return null;
  if (!close && ctx.trip.status === "active") return null;
  await ctx.sql`
    update trips set status = ${close ? "closed" : "active"}, closed_at = ${close ? new Date().toISOString() : null}::timestamptz,
      version = version + 1
    where id = ${ctx.trip.id}`;
  await ctx.log(
    close ? "trip.close" : "trip.reopen",
    close ? `${ctx.caller.name} closed the trip. The final settlement is ready.` : `${ctx.caller.name} reopened the trip`,
  );
  return null;
}

async function tripRotateInvite(ctx: Ctx) {
  assertAdmin(ctx, "reset the invite link");
  const code = newInviteCode();
  await ctx.sql`update trips set invite_code = ${code} where id = ${ctx.trip.id}`;
  await ctx.log("trip.invite", `${ctx.caller.name} reset the invite link (old links stop working)`);
  return { inviteCode: code };
}

// ---------------------------------------------------------------------------------------------
// Members
// ---------------------------------------------------------------------------------------------

async function memberAdd(ctx: Ctx, input: Op<"member.add">) {
  assertAdmin(ctx, "add people directly (others can join with the invite link)");
  const members = await ctx.members();
  if (members.some((m) => m.name.toLowerCase() === input.name.toLowerCase())) {
    throw conflict(`There's already someone called ${input.name} on this trip. Use a different name (e.g. add an initial).`);
  }
  if (members.length >= 30) throw badRequest("A trip can have at most 30 people.");
  const id = newId();
  const order = Math.max(-1, ...members.map((m) => m.order)) + 1;
  const joinedAt = input.joinedNow ? new Date().toISOString() : (input.joinedAt ?? null);
  await ctx.sql`
    insert into members (id, trip_id, name, role, joined_at, claimed, sort_order)
    values (${id}, ${ctx.trip.id}, ${input.name}, 'member', ${joinedAt}::timestamptz, false, ${order})`;
  await ctx.log(
    "member.add",
    joinedAt
      ? `${ctx.caller.name} added ${input.name} (joined ${formatDateTime(joinedAt, ctx.trip.timezone)})`
      : `${ctx.caller.name} added ${input.name} to the trip`,
  );
  return { memberId: id };
}

async function memberUpdate(ctx: Ctx, input: Op<"member.update">) {
  const members = await ctx.members();
  const target = members.find((m) => m.id === input.memberId);
  if (!target) throw notFound("That person is no longer on this trip.");
  const isSelf = target.id === ctx.caller.memberId;
  const isAdmin = ctx.caller.role === "admin";
  if (input.version !== undefined && input.version !== target.version) {
    throw conflict(`${target.name}'s details were changed by someone else a moment ago. The latest version is loaded now.`);
  }
  if ((input.name !== undefined || input.upiId !== undefined || input.leftAt !== undefined || input.leftNow) && !isSelf && !isAdmin) {
    throw forbidden("You can only change your own details. Ask a trip admin to change someone else's.");
  }
  if ((input.joinedAt !== undefined || input.role !== undefined) && !isAdmin) {
    throw forbidden("Only a trip admin can change join dates and roles.");
  }
  if (input.name && members.some((m) => m.id !== target.id && m.name.toLowerCase() === input.name!.toLowerCase())) {
    throw conflict(`There's already someone called ${input.name} on this trip.`);
  }
  if (input.role === "member" && target.role === "admin" && members.filter((m) => m.role === "admin").length === 1) {
    throw conflict("A trip needs at least one admin. Make someone else an admin first.");
  }

  const joinedAt = input.joinedAt !== undefined ? input.joinedAt : target.joinedAt;
  const leftAt = input.leftNow ? new Date().toISOString() : input.leftAt !== undefined ? input.leftAt : target.leftAt;
  // Members can say "I'm leaving now / later", never "I left last Tuesday": a past exit time
  // would take them out of expenses they were part of and move their share onto everyone else.
  // Backdating is for a trip admin (5 minutes' grace for a slow phone clock or a slow tap).
  if (!isAdmin && leftAt !== target.leftAt && leftAt && new Date(leftAt).getTime() < Date.now() - 5 * 60_000) {
    throw forbidden("You can set when you leave from now on. To record that you left earlier, ask a trip admin.");
  }
  const datesChanged = joinedAt !== target.joinedAt || leftAt !== target.leftAt;
  if (datesChanged) {
    assertOpen(ctx);
    if (joinedAt && leftAt && new Date(leftAt) <= new Date(joinedAt)) {
      throw badRequest("Someone can't leave before they join.");
    }
    // Make sure no expense ends up invalid (e.g. nobody left to split among, or an exact
    // amount charged to someone who is no longer on the trip at that time).
    const updated = members.map((m) => (m.id === target.id ? { ...m, joinedAt, leftAt } : m));
    const expenses = await loadEngineExpenses(ctx.sql, ctx.trip.id);
    const problems: string[] = [];
    for (const e of expenses) {
      const split = computeSplit(e, updated, ctx.engine);
      if (split.error) problems.push(`“${e.title}” would have nobody to split among`);
      else if (e.splitType === "exact" && (e.exactShares?.[target.id] ?? 0) > 0 && !e.includeOverride.includes(target.id)) {
        const reason = inactiveReason({ ...target, joinedAt, leftAt }, eligibilityTime(e.occurredAt, ctx.engine));
        if (reason) problems.push(`“${e.title}” has an exact amount for ${target.name}`);
      }
    }
    if (problems.length) {
      throw conflict(`Can't change ${target.name}'s dates yet: ${problems.slice(0, 3).join("; ")}. Edit ${problems.length > 1 ? "those expenses" : "that expense"} first.`, {
        problems,
      });
    }
  }

  await ctx.sql`
    update members set
      name = ${input.name ?? target.name},
      upi_id = case when ${input.upiId === undefined} then upi_id else ${input.upiId ?? null} end,
      joined_at = ${joinedAt}::timestamptz,
      left_at = ${leftAt}::timestamptz,
      role = ${input.role ?? target.role},
      version = version + 1
    where id = ${target.id}`;

  const tz = ctx.trip.timezone;
  const who = isSelf ? target.name : `${ctx.caller.name} marked ${target.name}`;
  if ((input.leftAt !== undefined || input.leftNow) && leftAt !== target.leftAt) {
    await ctx.log(
      "member.left",
      leftAt
        ? isSelf
          ? `${target.name} left the trip (from ${formatDateTime(leftAt, tz)})`
          : `${who} as left from ${formatDateTime(leftAt, tz)}`
        : `${target.name} is back on the trip`,
    );
  }
  if (input.joinedAt !== undefined && joinedAt !== target.joinedAt) {
    await ctx.log(
      "member.joined",
      joinedAt
        ? `${ctx.caller.name} set ${target.name}'s join time to ${formatDateTime(joinedAt, tz)}`
        : `${ctx.caller.name} set ${target.name} as on the trip from the start`,
    );
  }
  if (input.role && input.role !== target.role) {
    await ctx.log("member.role", `${ctx.caller.name} made ${target.name} ${input.role === "admin" ? "an admin" : "a member"}`);
  }
  if (input.name && input.name !== target.name) await ctx.log("member.rename", `${target.name} is now called ${input.name}`);
  if (input.upiId !== undefined) await ctx.log("member.upi", `${input.name ?? target.name} updated their UPI ID`);
  return null;
}

async function memberRemove(ctx: Ctx, input: Op<"member.remove">) {
  assertAdmin(ctx, "remove people");
  const target = (await ctx.members()).find((m) => m.id === input.memberId);
  if (!target) return null;
  if (target.id === ctx.caller.memberId) throw badRequest("You can't remove yourself. Mark yourself as left instead.");
  const [{ n }] = await ctx.sql<{ n: number }[]>`
    select (
      (select count(*) from expenses where trip_id = ${ctx.trip.id} and (
        paid_by = ${target.id} or participants ? ${target.id} or coalesce(exact_shares, '{}') ? ${target.id}
        or coalesce(share_weights, '{}') ? ${target.id} or include_override ? ${target.id}))
      + (select count(*) from transfers where trip_id = ${ctx.trip.id} and (from_member = ${target.id} or to_member = ${target.id}))
    )::int as n`;
  if (n > 0) {
    throw conflict(`${target.name} is part of ${n} expense${n > 1 ? "s" : ""} or payment${n > 1 ? "s" : ""}, so they can't be removed. Mark them as left instead: they won't be charged for anything after that.`);
  }
  await ctx.sql`delete from members where id = ${target.id}`;
  await ctx.log("member.remove", `${ctx.caller.name} removed ${target.name} from the trip`);
  return null;
}

async function memberDeviceLink(ctx: Ctx, input: Op<"member.deviceLink">) {
  const target = (await ctx.members()).find((m) => m.id === input.memberId);
  if (!target) throw notFound("That person is not on this trip.");
  if (target.id !== ctx.caller.memberId && ctx.caller.role !== "admin") {
    throw forbidden("Only a trip admin can create a sign-in link for someone else.");
  }
  const token = await createSession(ctx.sql, ctx.trip.id, target.id);
  return { token, memberId: target.id };
}

// ---------------------------------------------------------------------------------------------
// Route: stops and legs
// ---------------------------------------------------------------------------------------------

interface StopRow {
  id: string;
  name: string;
  position: string;
}

async function orderedStops(sql: Tx, tripId: string): Promise<StopRow[]> {
  const rows = await sql<StopRow[]>`select id, name, position from stops where trip_id = ${tripId} and deleted_at is null`;
  return rows.sort((a, b) => (a.position < b.position ? -1 : a.position > b.position ? 1 : a.id < b.id ? -1 : 1));
}

/** Fractional key between two neighbours; if keys ever collide, renumber the whole route. */
async function keyBetween(sql: Tx, tripId: string, stops: StopRow[], prev: StopRow | null, next: StopRow | null): Promise<string> {
  try {
    return generateKeyBetween(prev?.position ?? null, next?.position ?? null);
  } catch {
    const keys = generateNKeysBetween(null, null, stops.length);
    for (let i = 0; i < stops.length; i++) {
      stops[i].position = keys[i];
      await sql`update stops set position = ${keys[i]} where id = ${stops[i].id}`;
    }
    return generateKeyBetween(prev?.position ?? null, next?.position ?? null);
  }
}

async function legMode(sql: Tx, from: string, to: string): Promise<string | null> {
  const [row] = await sql<{ mode: string }[]>`select mode from legs where from_stop_id = ${from} and to_stop_id = ${to}`;
  return row?.mode ?? null;
}

async function upsertLeg(ctx: Ctx, from: string, to: string, mode: string) {
  await ctx.sql`
    insert into legs (trip_id, from_stop_id, to_stop_id, mode, updated_by)
    values (${ctx.trip.id}, ${from}, ${to}, ${mode}, ${ctx.caller.memberId})
    on conflict (from_stop_id, to_stop_id) do update set mode = excluded.mode, version = legs.version + 1,
      updated_at = now(), updated_by = excluded.updated_by`;
}

function checkTimes(arriveAt: string | null | undefined, departAt: string | null | undefined) {
  if (arriveAt && departAt && new Date(departAt) < new Date(arriveAt)) {
    throw badRequest("Departure can't be before arrival.");
  }
}

async function stopAdd(ctx: Ctx, input: Op<"stop.add">) {
  assertOpen(ctx);
  const [dup] = await ctx.sql<{ tripId: string }[]>`select trip_id as "tripId" from stops where id = ${input.id}`;
  if (dup) {
    if (dup.tripId === ctx.trip.id) return { duplicate: true };
    throw conflict("Duplicate stop id.");
  }
  checkTimes(input.arriveAt, input.departAt);
  const stops = await orderedStops(ctx.sql, ctx.trip.id);
  if (stops.length >= 40) throw badRequest("A route can have at most 40 stops.");
  let index = -1;
  if (input.afterStopId) {
    index = stops.findIndex((s) => s.id === input.afterStopId);
    if (index < 0) throw conflict("The stop you were adding after was just removed by someone else. Please try again.");
  }
  const prev = stops[index] ?? null;
  const next = stops[index + 1] ?? null;
  const position = await keyBetween(ctx.sql, ctx.trip.id, stops, prev, next);
  await ctx.sql`
    insert into stops (id, trip_id, name, position, lat, lon, place_detail, arrive_at, depart_at, notes, updated_by)
    values (${input.id}, ${ctx.trip.id}, ${input.place.name}, ${position}, ${input.place.lat ?? null}, ${input.place.lon ?? null},
      ${input.place.placeDetail ?? null}, ${input.arriveAt ?? null}::timestamptz, ${input.departAt ?? null}::timestamptz,
      ${input.notes ?? null}, ${ctx.caller.memberId})`;
  const oldMode = prev && next ? await legMode(ctx.sql, prev.id, next.id) : null;
  if (prev) await upsertLeg(ctx, prev.id, input.id, input.modeIn ?? oldMode ?? "car");
  if (next) await upsertLeg(ctx, input.id, next.id, input.modeOut ?? oldMode ?? "car");
  const name = input.place.name;
  await ctx.log(
    "stop.add",
    prev && next
      ? `${ctx.caller.name} added ${name} between ${prev.name} and ${next.name}`
      : prev
        ? `${ctx.caller.name} added ${name} at the end of the route`
        : `${ctx.caller.name} added ${name} as the new starting point`,
  );
  return { stopId: input.id };
}

async function stopUpdate(ctx: Ctx, input: Op<"stop.update">) {
  assertOpen(ctx);
  const [row] = await ctx.sql<{ name: string; version: number; arriveAt: Date | null; departAt: Date | null; updatedBy: string | null }[]>`
    select name, version, arrive_at as "arriveAt", depart_at as "departAt", updated_by as "updatedBy"
    from stops where id = ${input.stopId} and trip_id = ${ctx.trip.id} and deleted_at is null`;
  if (!row) throw notFound("This stop was removed by someone else.");
  if (row.version !== input.version) {
    throw conflict(`${await memberName(ctx, row.updatedBy)} changed ${row.name} while you were editing. Your edit was not saved; the latest version is loaded now.`);
  }
  const arriveAt = input.arriveAt !== undefined ? input.arriveAt : row.arriveAt?.toISOString() ?? null;
  const departAt = input.departAt !== undefined ? input.departAt : row.departAt?.toISOString() ?? null;
  checkTimes(arriveAt, departAt);
  const p = input.place;
  await ctx.sql`
    update stops set
      name = ${p?.name ?? row.name},
      lat = case when ${p === undefined} then lat else ${p?.lat ?? null}::float8 end,
      lon = case when ${p === undefined} then lon else ${p?.lon ?? null}::float8 end,
      place_detail = case when ${p === undefined} then place_detail else ${p?.placeDetail ?? null} end,
      arrive_at = ${arriveAt}::timestamptz,
      depart_at = ${departAt}::timestamptz,
      notes = case when ${input.notes === undefined} then notes else ${input.notes ?? null} end,
      version = version + 1, updated_at = now(), updated_by = ${ctx.caller.memberId}
    where id = ${input.stopId}`;
  await ctx.log("stop.update", `${ctx.caller.name} updated ${p?.name ?? row.name}`);
  return null;
}

async function stopMove(ctx: Ctx, input: Op<"stop.move">) {
  assertOpen(ctx);
  if (input.afterStopId === input.stopId) return null;
  const all = await orderedStops(ctx.sql, ctx.trip.id);
  const moving = all.find((s) => s.id === input.stopId);
  if (!moving) throw notFound("This stop was removed by someone else.");
  const stops = all.filter((s) => s.id !== input.stopId);
  let index = -1;
  if (input.afterStopId) {
    index = stops.findIndex((s) => s.id === input.afterStopId);
    if (index < 0) throw conflict("The route changed while you were moving this stop. Please try again.");
  }
  const prev = stops[index] ?? null;
  const next = stops[index + 1] ?? null;
  const oldIndex = all.findIndex((s) => s.id === input.stopId);
  if ((all[oldIndex - 1]?.id ?? null) === (prev?.id ?? null)) return null; // already there
  const position = await keyBetween(ctx.sql, ctx.trip.id, stops, prev, next);
  await ctx.sql`update stops set position = ${position}, version = version + 1, updated_at = now(), updated_by = ${ctx.caller.memberId} where id = ${moving.id}`;
  await ctx.log(
    "stop.move",
    prev ? `${ctx.caller.name} moved ${moving.name} to after ${prev.name}` : `${ctx.caller.name} moved ${moving.name} to the start of the route`,
  );
  return null;
}

async function stopDelete(ctx: Ctx, input: { stopId: string }, remove: boolean) {
  assertOpen(ctx);
  const [row] = await ctx.sql<{ name: string; position: string; deleted: boolean }[]>`
    select name, position, deleted_at is not null as deleted from stops where id = ${input.stopId} and trip_id = ${ctx.trip.id}`;
  if (!row) throw notFound("Stop not found.");
  if (remove) {
    if (row.deleted) return null;
    const stops = await orderedStops(ctx.sql, ctx.trip.id);
    if (stops.length <= 2) throw badRequest("A route needs at least a start and an end. Add another stop before removing this one.");
    await ctx.sql`update stops set deleted_at = now(), version = version + 1, updated_by = ${ctx.caller.memberId} where id = ${input.stopId}`;
    await ctx.log("stop.delete", `${ctx.caller.name} removed ${row.name} from the route`);
  } else {
    if (!row.deleted) return null;
    const stops = await orderedStops(ctx.sql, ctx.trip.id);
    let position = row.position;
    const clash = stops.findIndex((s) => s.position === position);
    if (clash >= 0) position = await keyBetween(ctx.sql, ctx.trip.id, stops, stops[clash], stops[clash + 1] ?? null);
    await ctx.sql`update stops set deleted_at = null, position = ${position}, version = version + 1, updated_by = ${ctx.caller.memberId} where id = ${input.stopId}`;
    await ctx.log("stop.restore", `${ctx.caller.name} put ${row.name} back on the route`);
  }
  return null;
}

async function legSet(ctx: Ctx, input: Op<"leg.set">) {
  assertOpen(ctx);
  const stops = await orderedStops(ctx.sql, ctx.trip.id);
  const i = stops.findIndex((s) => s.id === input.fromStopId);
  if (i < 0 || stops[i + 1]?.id !== input.toStopId) {
    throw conflict("The route changed while you were editing (a stop was added, moved or removed here). Please pick the mode again.");
  }
  const [existing] = await ctx.sql<{ mode: string; version: number; updatedBy: string | null }[]>`
    select mode, version, updated_by as "updatedBy" from legs where from_stop_id = ${input.fromStopId} and to_stop_id = ${input.toStopId}`;
  if (existing && input.version !== undefined && existing.version !== input.version) {
    throw conflict(`${await memberName(ctx, existing.updatedBy)} just changed this journey to ${MODE_LABEL[existing.mode as keyof typeof MODE_LABEL] ?? existing.mode}. Your change was not saved; pick again if you still want to change it.`);
  }
  await ctx.sql`
    insert into legs (trip_id, from_stop_id, to_stop_id, mode, notes, updated_by)
    values (${ctx.trip.id}, ${input.fromStopId}, ${input.toStopId}, ${input.mode}, ${input.notes ?? null}, ${ctx.caller.memberId})
    on conflict (from_stop_id, to_stop_id) do update set mode = excluded.mode,
      notes = case when ${input.notes === undefined} then legs.notes else excluded.notes end,
      version = legs.version + 1, updated_at = now(), updated_by = excluded.updated_by`;
  const from = stops[i].name;
  const to = stops[i + 1].name;
  const label = MODE_LABEL[input.mode];
  await ctx.log(
    "leg.set",
    existing && existing.mode !== input.mode
      ? `${ctx.caller.name} changed ${from} → ${to} from ${MODE_LABEL[existing.mode as keyof typeof MODE_LABEL] ?? existing.mode} to ${label}`
      : `${ctx.caller.name} set ${from} → ${to} to ${label}`,
  );
  return null;
}

// ---------------------------------------------------------------------------------------------
// Expenses
// ---------------------------------------------------------------------------------------------

async function loadEngineExpenses(sql: Tx, tripId: string): Promise<EngineExpense[]> {
  const rows = await sql<Record<string, unknown>[]>`
    select id, title, amount_paise as amount, category, occurred_at as "occurredAt", paid_by as "paidBy",
      split_type as "splitType", participant_mode as "participantMode", participants, exact_shares as "exactShares",
      share_weights as "shareWeights", include_override as "includeOverride"
    from expenses where trip_id = ${tripId} and deleted_at is null`;
  return rows.map((r) => ({
    ...(r as unknown as EngineExpense),
    amount: Number(r.amount),
    occurredAt: new Date(r.occurredAt as string).toISOString(),
  }));
}

/**
 * Validate and normalise an expense. Enforces the late-joiner rule for writes: only an admin
 * may charge someone for an expense from a time they were not on the trip.
 */
async function buildExpense(ctx: Ctx, id: string, f: ExpenseFields, previousOverride: string[] = []): Promise<EngineExpense> {
  const members = await ctx.members();
  const byId = new Map(members.map((m) => [m.id, m]));
  if (!byId.has(f.paidBy)) throw badRequest("The person who paid is not on this trip.");
  const at = new Date(f.occurredAt).getTime();
  const latest = new Date(wallToUtcIso(addDays(ctx.trip.endDate, 31), ctx.trip.timezone)).getTime();
  const earliest = new Date(wallToUtcIso(addDays(ctx.trip.startDate, -366), ctx.trip.timezone)).getTime();
  if (at >= latest) throw badRequest(`That date is long after the trip ends (${ctx.trip.endDate}). Check the date, or change the trip's dates first.`);
  if (at < earliest) throw badRequest("That date is more than a year before the trip starts. Check the date.");
  if (f.fx) {
    // The phone converts and shows the result before saving; the server checks the same
    // integer arithmetic, so the split always uses exactly the amount the payer confirmed.
    if (f.fx.currency === ctx.trip.currency) throw badRequest(`This trip is already in ${ctx.trip.currency}; no conversion needed.`);
    const converted = convertToTripPaise(f.fx.amount, f.fx.rateMicro);
    if (converted !== f.amount) {
      throw badRequest(
        `${formatMoney(f.fx.amount, f.fx.currency)} at ${rateToInput(f.fx.rateMicro)} is ${ctx.money(converted)}, not ${ctx.money(f.amount)}. Check the amount and rate.`,
      );
    }
  }
  const unknown = (ids: string[]) => ids.filter((x) => !byId.has(x));
  const when = eligibilityTime(f.occurredAt, ctx.engine);

  let participants: string[] = [];
  let exactShares: Record<string, number> | null = null;
  let shareWeights: Record<string, number> | null = null;
  if (f.splitType === "equal" && f.participantMode === "some") {
    participants = [...new Set(f.participants)];
    if (!participants.length) throw badRequest("Pick at least one person to split with.");
    if (unknown(participants).length) throw badRequest("Some selected people are no longer on this trip. Refresh and try again.");
  }
  if (f.splitType === "exact") {
    exactShares = Object.fromEntries(Object.entries(f.exactShares ?? {}).filter(([, v]) => v > 0));
    if (unknown(Object.keys(exactShares)).length) throw badRequest("Some people in the split are no longer on this trip.");
    const sum = Object.values(exactShares).reduce((a, b) => a + b, 0);
    if (sum !== f.amount) {
      throw badRequest(`The amounts add up to ${ctx.money(sum)}, but the expense is ${ctx.money(f.amount)}. They must match exactly.`);
    }
  }
  if (f.splitType === "shares") {
    shareWeights = Object.fromEntries(Object.entries(f.shareWeights ?? {}).filter(([, v]) => v > 0));
    if (!Object.keys(shareWeights).length) throw badRequest("Give at least one person a share.");
    if (unknown(Object.keys(shareWeights)).length) throw badRequest("Some people in the split are no longer on this trip.");
  }

  // Explicit inclusion of people who were not on the trip at that time.
  const outside = (mid: string) => (byId.has(mid) ? inactiveReason(byId.get(mid)!, when) : null);
  const override = new Set([...new Set(f.includeOverride)].filter((mid) => outside(mid)));
  if (exactShares) {
    for (const mid of Object.keys(exactShares)) {
      if (!outside(mid) || override.has(mid)) continue;
      if (ctx.caller.role === "admin") override.add(mid); // an admin typing an amount for them is explicit
      else {
        const m = byId.get(mid)!;
        throw forbidden(
          `${m.name} ${outside(mid) === "not_joined_yet" ? "hadn't joined yet" : "had already left"} at that time. Only a trip admin can charge them for it.`,
        );
      }
    }
  }
  const before = new Set(previousOverride);
  const added = [...override].filter((mid) => !before.has(mid));
  if (added.length && ctx.caller.role !== "admin") {
    throw forbidden(`Only a trip admin can include ${listNames(added.map((x) => byId.get(x)!.name))} in an expense from when they weren't on the trip.`);
  }

  const expense: EngineExpense = {
    id,
    title: f.title,
    amount: f.amount,
    category: f.category,
    occurredAt: f.occurredAt,
    paidBy: f.paidBy,
    splitType: f.splitType,
    participantMode: f.splitType === "equal" ? f.participantMode : "some",
    participants,
    exactShares,
    shareWeights,
    includeOverride: [...override],
  };
  const split = computeSplit(expense, members, ctx.engine);
  if (split.error) {
    throw badRequest(
      split.error === "No one to split among."
        ? "Nobody in this split was on the trip at that time. Check the date, or (admin) include people explicitly."
        : split.error,
    );
  }
  return expense;
}

async function writeExpense(ctx: Ctx, e: EngineExpense, f: ExpenseFields, mode: "insert" | "update") {
  let stopId = f.stopId ?? null;
  if (stopId) {
    const [s] = await ctx.sql`select 1 from stops where id = ${stopId} and trip_id = ${ctx.trip.id}`;
    if (!s) stopId = null;
  }
  // Sent as text and cast in SQL: a param typed jsonb would be JSON-encoded a second time by postgres.js.
  const j = (v: unknown) => (v == null ? null : JSON.stringify(v));
  const fx = f.fx ?? null;
  if (mode === "insert") {
    await ctx.sql`
      insert into expenses (id, trip_id, title, amount_paise, category, occurred_at, paid_by, split_type, participant_mode,
        participants, exact_shares, share_weights, include_override, is_planned, stop_id, notes, created_by, updated_by,
        orig_currency, orig_amount, fx_rate_micro)
      values (${e.id}, ${ctx.trip.id}, ${e.title}, ${e.amount}, ${e.category}, ${e.occurredAt}::timestamptz, ${e.paidBy},
        ${e.splitType}, ${e.participantMode}, ${j(e.participants)}::text::jsonb, ${j(e.exactShares)}::text::jsonb, ${j(e.shareWeights)}::text::jsonb,
        ${j(e.includeOverride)}::text::jsonb, ${f.isPlanned}, ${stopId}, ${f.notes ?? null}, ${ctx.caller.memberId}, ${ctx.caller.memberId},
        ${fx?.currency ?? null}, ${fx?.amount ?? null}, ${fx?.rateMicro ?? null})`;
  } else {
    await ctx.sql`
      update expenses set title = ${e.title}, amount_paise = ${e.amount}, category = ${e.category},
        occurred_at = ${e.occurredAt}::timestamptz, paid_by = ${e.paidBy}, split_type = ${e.splitType},
        participant_mode = ${e.participantMode}, participants = ${j(e.participants)}::text::jsonb,
        exact_shares = ${j(e.exactShares)}::text::jsonb, share_weights = ${j(e.shareWeights)}::text::jsonb,
        include_override = ${j(e.includeOverride)}::text::jsonb, is_planned = ${f.isPlanned}, stop_id = ${stopId},
        notes = ${f.notes ?? null}, orig_currency = ${fx?.currency ?? null}, orig_amount = ${fx?.amount ?? null},
        fx_rate_micro = ${fx?.rateMicro ?? null}, updated_by = ${ctx.caller.memberId}, updated_at = now(), version = version + 1
      where id = ${e.id}`;
  }
}

/** " (paid $45 at 92.73)" for an expense paid in another currency, for the activity feed. */
function paidIn(f: ExpenseFields): string {
  return f.fx ? ` (paid ${formatMoney(f.fx.amount, f.fx.currency)} at ${rateToInput(f.fx.rateMicro)})` : "";
}

async function expenseAdd(ctx: Ctx, input: Op<"expense.add">) {
  const [dup] = await ctx.sql<{ tripId: string }[]>`select trip_id as "tripId" from expenses where id = ${input.id}`;
  if (dup) {
    // Same client id sent twice (double tap, retry after a network blip): already saved, do nothing.
    if (dup.tripId === ctx.trip.id) return { duplicate: true };
    throw conflict("Duplicate expense id.");
  }
  assertOpen(ctx);
  const fields = { ...input, occurredAt: input.occurredAt ?? new Date().toISOString() };
  const e = await buildExpense(ctx, input.id, fields);
  await writeExpense(ctx, e, fields, "insert");
  const payer = await memberName(ctx, e.paidBy);
  await ctx.log(
    "expense.add",
    `${ctx.caller.name} added “${e.title}” · ${ctx.money(e.amount)}${paidIn(fields)}${payer !== ctx.caller.name ? ` (paid by ${payer})` : ""}`,
  );
  return { expenseId: e.id };
}

async function expenseUpdate(ctx: Ctx, input: Op<"expense.update">) {
  assertOpen(ctx);
  const [row] = await ctx.sql<{ version: number; title: string; updatedBy: string | null; includeOverride: string[] }[]>`
    select version, title, updated_by as "updatedBy", include_override as "includeOverride"
    from expenses where id = ${input.expenseId} and trip_id = ${ctx.trip.id} and deleted_at is null`;
  if (!row) throw notFound("This expense was deleted by someone else.");
  if (row.version !== input.version) {
    throw conflict(
      `${await memberName(ctx, row.updatedBy)} changed “${row.title}” while you were editing. Your edit was not saved, so nothing of theirs was overwritten. Load their version, then make your change again.`,
    );
  }
  const e = await buildExpense(ctx, input.expenseId, input, row.includeOverride ?? []);
  await writeExpense(ctx, e, input, "update");
  await ctx.log("expense.update", `${ctx.caller.name} edited “${e.title}” · ${ctx.money(e.amount)}${paidIn(input)}`);
  return null;
}

async function expenseDelete(ctx: Ctx, input: { expenseId: string }, remove: boolean) {
  assertOpen(ctx);
  const [row] = await ctx.sql<Record<string, unknown>[]>`
    select id, title, amount_paise as amount, category, occurred_at as "occurredAt", paid_by as "paidBy",
      split_type as "splitType", participant_mode as "participantMode", participants, exact_shares as "exactShares",
      share_weights as "shareWeights", include_override as "includeOverride", is_planned as "isPlanned",
      deleted_at is not null as deleted
    from expenses where id = ${input.expenseId} and trip_id = ${ctx.trip.id}`;
  if (!row) throw notFound("Expense not found.");
  const amount = ctx.money(Number(row.amount));
  if (remove) {
    if (row.deleted) return null;
    await ctx.sql`update expenses set deleted_at = now(), version = version + 1, updated_by = ${ctx.caller.memberId} where id = ${input.expenseId}`;
    await ctx.log("expense.delete", `${ctx.caller.name} deleted “${row.title}” · ${amount}`);
  } else {
    if (!row.deleted) return null;
    // Re-check the split: people's dates may have changed since it was deleted.
    const members = await ctx.members();
    const e = { ...(row as unknown as EngineExpense), amount: Number(row.amount), occurredAt: new Date(row.occurredAt as string).toISOString() };
    if (computeSplit(e, members, ctx.engine).error) throw conflict("This expense can't be restored: nobody in its split is on the trip at that time any more.");
    await ctx.sql`update expenses set deleted_at = null, version = version + 1, updated_by = ${ctx.caller.memberId} where id = ${input.expenseId}`;
    await ctx.log("expense.restore", `${ctx.caller.name} restored “${row.title}” · ${amount}`);
  }
  return null;
}

// ---------------------------------------------------------------------------------------------
// Settle-up payments
// ---------------------------------------------------------------------------------------------

async function transferAdd(ctx: Ctx, input: Op<"transfer.add">) {
  const [dup] = await ctx.sql<{ tripId: string }[]>`select trip_id as "tripId" from transfers where id = ${input.id}`;
  if (dup) {
    if (dup.tripId === ctx.trip.id) return { duplicate: true };
    throw conflict("Duplicate payment id.");
  }
  if (input.fromId === input.toId) throw badRequest("Someone can't pay themselves.");
  const members = await ctx.members();
  const from = members.find((m) => m.id === input.fromId);
  const to = members.find((m) => m.id === input.toId);
  if (!from || !to) throw badRequest("Both people must be on this trip.");
  // A payment is between two people, so only they can record it: the payer ("I paid") or the
  // receiver ("I got it"). Nobody else, admins included, can mark someone else's debt as paid.
  if (ctx.caller.memberId !== from.id && ctx.caller.memberId !== to.id) {
    throw forbidden(`Only ${from.name} or ${to.name} can record this payment.`);
  }
  await ctx.sql`
    insert into transfers (id, trip_id, from_member, to_member, amount_paise, occurred_at, method, note, created_by)
    values (${input.id}, ${ctx.trip.id}, ${from.id}, ${to.id}, ${input.amount}, ${input.occurredAt ?? new Date().toISOString()}::timestamptz,
      ${input.method}, ${input.note ?? null}, ${ctx.caller.memberId})`;
  await ctx.log(
    "transfer.add",
    `${from.name} paid ${to.name} ${ctx.money(input.amount)}${input.method === "upi" ? " via UPI" : input.method === "cash" ? " in cash" : ""}${ctx.caller.memberId !== from.id ? ` (marked received by ${ctx.caller.name})` : ""}`,
  );
  return { transferId: input.id };
}

async function transferDelete(ctx: Ctx, input: Op<"transfer.delete">) {
  const [row] = await ctx.sql<{ fromId: string; toId: string; createdBy: string | null; amount: number }[]>`
    select from_member as "fromId", to_member as "toId", created_by as "createdBy", amount_paise as amount
    from transfers where id = ${input.transferId} and trip_id = ${ctx.trip.id} and deleted_at is null`;
  if (!row) return null;
  const me = ctx.caller.memberId;
  if (me !== row.fromId && me !== row.toId) {
    throw forbidden("Only the two people in a payment can undo it.");
  }
  await ctx.sql`update transfers set deleted_at = now() where id = ${input.transferId}`;
  await ctx.log(
    "transfer.delete",
    `${ctx.caller.name} undid the payment ${await memberName(ctx, row.fromId)} → ${await memberName(ctx, row.toId)} · ${ctx.money(Number(row.amount))}`,
  );
  return null;
}
