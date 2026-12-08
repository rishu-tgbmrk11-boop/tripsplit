import "server-only";
import type { ActivityDTO, ExpenseDTO, LegDTO, MemberDTO, Snapshot, StopDTO, TransferDTO, TripDTO } from "@/lib/dto";
import type { Tx } from "./db";
import { notFound } from "./errors";

const iso = (v: unknown): string => new Date(v as string).toISOString();
const isoOrNull = (v: unknown): string | null => (v == null ? null : iso(v));

/**
 * Load everything a trip page needs in ONE database round trip (json_agg sub-selects),
 * which matters when the function and the database are in different regions.
 */
export async function loadSnapshot(sql: Tx, tripId: string, me: { memberId: string; role: "admin" | "member" }): Promise<Snapshot> {
  const [row] = await sql<
    {
      trip: Record<string, unknown> | null;
      members: Record<string, unknown>[];
      stops: Record<string, unknown>[];
      legs: Record<string, unknown>[];
      expenses: Record<string, unknown>[];
      transfers: Record<string, unknown>[];
      activity: Record<string, unknown>[];
      now: Date;
    }[]
  >`
    select
      (select row_to_json(t) from (
        select id, name, start_date::text as "startDate", end_date::text as "endDate", currency, timezone,
               invite_code as "inviteCode", status, closed_at as "closedAt", is_demo as "isDemo",
               budget_paise as "budgetPaise", rev, version, created_at as "createdAt"
        from trips where id = ${tripId}) t) as trip,
      (select coalesce(json_agg(m order by m."order", m.id), '[]'::json) from (
        select id, name, role, upi_id as "upiId", joined_at as "joinedAt", left_at as "leftAt", claimed,
               sort_order as "order", version, created_at as "createdAt"
        from members where trip_id = ${tripId}) m) as members,
      (select coalesce(json_agg(s), '[]'::json) from (
        select id, name, position, lat, lon, place_detail as "placeDetail", arrive_at as "arriveAt",
               depart_at as "departAt", notes, version, updated_at as "updatedAt", updated_by as "updatedBy"
        from stops where trip_id = ${tripId} and deleted_at is null) s) as stops,
      (select coalesce(json_agg(l), '[]'::json) from (
        select from_stop_id as "fromStopId", to_stop_id as "toStopId", mode, notes, version, updated_by as "updatedBy"
        from legs where trip_id = ${tripId}) l) as legs,
      (select coalesce(json_agg(e order by e."occurredAt" desc, e."createdAt" desc), '[]'::json) from (
        select id, title, amount_paise as amount, category, occurred_at as "occurredAt", paid_by as "paidBy",
               split_type as "splitType", participant_mode as "participantMode", participants,
               exact_shares as "exactShares", share_weights as "shareWeights", include_override as "includeOverride",
               is_planned as "isPlanned", stop_id as "stopId", notes, created_by as "createdBy",
               updated_by as "updatedBy", version, created_at as "createdAt", updated_at as "updatedAt",
               orig_currency as "origCurrency", orig_amount as "origAmount", fx_rate_micro as "fxRateMicro"
        from expenses where trip_id = ${tripId} and deleted_at is null) e) as expenses,
      (select coalesce(json_agg(x order by x."occurredAt" desc), '[]'::json) from (
        select id, from_member as "fromId", to_member as "toId", amount_paise as amount, occurred_at as "occurredAt",
               method, note, created_by as "createdBy", created_at as "createdAt"
        from transfers where trip_id = ${tripId} and deleted_at is null) x) as transfers,
      (select coalesce(json_agg(a order by a.id desc), '[]'::json) from (
        select id, member_id as "memberId", kind, message, created_at as "createdAt"
        from activity where trip_id = ${tripId} order by id desc limit 60) a) as activity
  `;
  if (!row?.trip) throw notFound("This trip does not exist (or was deleted).");
  const t = row.trip;
  const trip: TripDTO = {
    id: t.id as string,
    name: t.name as string,
    startDate: t.startDate as string,
    endDate: t.endDate as string,
    currency: t.currency as string,
    timezone: t.timezone as string,
    inviteCode: t.inviteCode as string,
    status: t.status as TripDTO["status"],
    closedAt: isoOrNull(t.closedAt),
    isDemo: Boolean(t.isDemo),
    budgetPaise: t.budgetPaise == null ? null : Number(t.budgetPaise),
    rev: Number(t.rev),
    version: Number(t.version),
    createdAt: iso(t.createdAt),
  };
  const members: MemberDTO[] = row.members.map((m) => ({
    id: m.id as string,
    name: m.name as string,
    role: m.role as MemberDTO["role"],
    upiId: (m.upiId as string) ?? null,
    joinedAt: isoOrNull(m.joinedAt),
    leftAt: isoOrNull(m.leftAt),
    claimed: Boolean(m.claimed),
    order: Number(m.order),
    version: Number(m.version),
    createdAt: iso(m.createdAt),
  }));
  const stops: StopDTO[] = row.stops
    .map((s) => ({
      id: s.id as string,
      name: s.name as string,
      position: s.position as string,
      lat: (s.lat as number) ?? null,
      lon: (s.lon as number) ?? null,
      placeDetail: (s.placeDetail as string) ?? null,
      arriveAt: isoOrNull(s.arriveAt),
      departAt: isoOrNull(s.departAt),
      notes: (s.notes as string) ?? null,
      version: Number(s.version),
      updatedAt: iso(s.updatedAt),
      updatedBy: (s.updatedBy as string) ?? null,
    }))
    // Byte-wise order (same as fractional-indexing expects); id breaks exact ties deterministically.
    .sort((a, b) => (a.position < b.position ? -1 : a.position > b.position ? 1 : a.id < b.id ? -1 : 1));
  const legs = row.legs.map((l) => ({ ...l, version: Number(l.version) })) as unknown as LegDTO[];
  const expenses: ExpenseDTO[] = row.expenses.map((e) => ({
    id: e.id as string,
    title: e.title as string,
    amount: Number(e.amount),
    category: e.category as ExpenseDTO["category"],
    occurredAt: iso(e.occurredAt),
    paidBy: e.paidBy as string,
    splitType: e.splitType as ExpenseDTO["splitType"],
    participantMode: e.participantMode as ExpenseDTO["participantMode"],
    participants: (e.participants as string[]) ?? [],
    exactShares: (e.exactShares as Record<string, number>) ?? null,
    shareWeights: (e.shareWeights as Record<string, number>) ?? null,
    includeOverride: (e.includeOverride as string[]) ?? [],
    isPlanned: Boolean(e.isPlanned),
    stopId: (e.stopId as string) ?? null,
    notes: (e.notes as string) ?? null,
    createdBy: (e.createdBy as string) ?? null,
    updatedBy: (e.updatedBy as string) ?? null,
    version: Number(e.version),
    fx: e.origCurrency
      ? { currency: e.origCurrency as string, amount: Number(e.origAmount), rateMicro: Number(e.fxRateMicro) }
      : null,
    createdAt: iso(e.createdAt),
    updatedAt: iso(e.updatedAt),
  }));
  const transfers: TransferDTO[] = row.transfers.map((x) => ({
    id: x.id as string,
    fromId: x.fromId as string,
    toId: x.toId as string,
    amount: Number(x.amount),
    occurredAt: iso(x.occurredAt),
    method: x.method as string,
    note: (x.note as string) ?? null,
    createdBy: (x.createdBy as string) ?? null,
    createdAt: iso(x.createdAt),
  }));
  const activity: ActivityDTO[] = row.activity.map((a) => ({
    id: Number(a.id),
    memberId: (a.memberId as string) ?? null,
    kind: a.kind as string,
    message: a.message as string,
    createdAt: iso(a.createdAt),
  }));
  // The app server's clock: the same clock that stamps "now" for expenses, joins and exits, so
  // "has Karan left yet?" never compares two clocks (a database clock even half a second behind
  // kept showing "leaves at…" after the exit).
  return { trip, me, members, stops, legs, expenses, transfers, activity, serverTime: new Date().toISOString() };
}
