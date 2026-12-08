/**
 * DB integration tests: the real server code (ops, trips, snapshot, demo) against a real Postgres.
 * Covers the PS Section 5 edge cases end to end, through the same functions the API routes call.
 *
 * Needs the local Docker Postgres (see .env.development.local) or TEST_DATABASE_URL.
 * Every trip created here is deleted afterwards.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { analyseTrip, computeSplit, tripContext } from "@/lib/engine";
import type { Snapshot } from "@/lib/dto";
import { addDays, utcToDate, wallToUtcIso } from "@/lib/time";
import { engineInputs, toEngineExpense, toEngineMember } from "@/lib/to-engine";
import { db } from "@/server/db";
import { createDemoTrip } from "@/server/demo";
import { ApiError } from "@/server/errors";
import { runOp } from "@/server/ops";
import { closeRealtime, subscribe } from "@/server/realtime";
import { loadSnapshot } from "@/server/snapshot";
import { createTrip, joinTrip, previewJoin } from "@/server/trips";
import { requireMember } from "@/server/auth";

const TZ = "Asia/Kolkata";
const created: string[] = [];
let dbUp = false;
let seq = 0;
const uid = (p: string) => `${p}${Date.now().toString(36)}${(seq++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;

beforeAll(async () => {
  try {
    await db()`select 1`;
    dbUp = true;
  } catch (e) {
    console.warn("DB not reachable, DB integration tests will fail:", (e as Error).message);
  }
});

afterAll(async () => {
  await closeRealtime();
  if (created.length) await db()`delete from trips where id in ${db()(created)}`;
  await db().end({ timeout: 5 });
  globalThis.__tripsplitSql = undefined;
});

async function snap(tripId: string, token: string): Promise<Snapshot> {
  const me = await requireMember(db(), tripId, token);
  return loadSnapshot(db(), tripId, me);
}

async function op(tripId: string, token: string, body: Record<string, unknown>) {
  return runOp(tripId, token, body);
}

async function expectApiError(p: Promise<unknown>, status: number, re?: RegExp) {
  try {
    await p;
  } catch (e) {
    expect(e).toBeInstanceOf(ApiError);
    expect((e as ApiError).status).toBe(status);
    if (re) expect((e as ApiError).message).toMatch(re);
    return e as ApiError;
  }
  throw new Error(`Expected an ApiError ${status}, but the call succeeded`);
}

/** A trip that started 3 days ago (so joiners now are mid-trip joiners) with admin Aman. */
async function startedTrip(name = "Test trip") {
  const today = utcToDate(new Date(), TZ);
  const res = await createTrip({
    name,
    origin: { name: "Delhi" },
    destination: { name: "Udaipur" },
    startDate: addDays(today, -3),
    endDate: addDays(today, 2),
    yourName: "Aman",
    mode: "train",
  });
  created.push(res.tripId);
  const s = await snap(res.tripId, res.token);
  return { tripId: res.tripId, admin: { id: res.memberId, token: res.token }, code: s.trip.inviteCode, start: addDays(today, -3) };
}

async function join(code: string, name: string) {
  const r = await joinTrip(code, { name });
  return { id: r.memberId, token: r.token };
}

const dayAt = (start: string, day: number, hhmm = "12:00") => wallToUtcIso(`${addDays(start, day - 1)}T${hhmm}`, TZ);

function equalExpense(id: string, title: string, amount: number, paidBy: string, occurredAt: string, extra: Record<string, unknown> = {}) {
  return { op: "expense.add", id, title, amount, category: "food", occurredAt, paidBy, splitType: "equal", participantMode: "all", ...extra };
}

function shareOf(s: Snapshot, expenseId: string) {
  const e = s.expenses.find((x) => x.id === expenseId)!;
  return computeSplit(toEngineExpense(e), s.members.map(toEngineMember), tripContext(s.trip)).shares;
}

describe("database", () => {
  it("is reachable and migrated", async () => {
    expect(dbUp).toBe(true);
    const tables = await db()<{ t: string }[]>`select table_name as t from information_schema.tables where table_schema = 'public'`;
    expect(tables.map((r) => r.t)).toEqual(expect.arrayContaining(["trips", "members", "stops", "legs", "expenses", "transfers", "sessions", "activity"]));
  });

  it("stores split lists as real JSON arrays/objects, not JSON-encoded strings", async () => {
    const t = await startedTrip();
    const riya = await join(t.code, "Riya");
    const e1 = uid("e");
    const e2 = uid("e");
    await op(t.tripId, t.admin.token, equalExpense(e1, "Chai", 4000, t.admin.id, new Date().toISOString(), { participantMode: "some", participants: [riya.id] }));
    await op(t.tripId, t.admin.token, {
      ...equalExpense(e2, "Gift", 4000, t.admin.id, new Date().toISOString()),
      splitType: "exact",
      exactShares: { [riya.id]: 4000 },
    });
    const rows = await db()<{ p: string; x: string | null; o: string }[]>`
      select jsonb_typeof(participants) as p, jsonb_typeof(exact_shares) as x, jsonb_typeof(include_override) as o
      from expenses where id in (${e1}, ${e2}) order by id = ${e2}`;
    expect(rows).toEqual([
      { p: "array", x: null, o: "array" },
      { p: "array", x: "object", o: "array" },
    ]);
  });
});

describe("expenses paid in another currency", () => {
  it("stores the original amount and rate, splits the converted amount, and refuses a wrong conversion", async () => {
    const t = await startedTrip();
    const riya = await join(t.code, "Riya");
    const e = uid("e");
    // $45.00 at 92.73 = ₹4,172.85 exactly (417285 paise), split ₹2,086.43 / ₹2,086.42.
    await op(t.tripId, t.admin.token, equalExpense(e, "Museum tickets", 417285, t.admin.id, new Date().toISOString(), {
      fx: { currency: "USD", amount: 4500, rateMicro: 92_730_000 },
    }));
    const s = await snap(t.tripId, t.admin.token);
    const stored = s.expenses.find((x) => x.id === e)!;
    expect(stored.amount).toBe(417285);
    expect(stored.fx).toEqual({ currency: "USD", amount: 4500, rateMicro: 92_730_000 });
    const shares = shareOf(s, e);
    expect((shares.get(t.admin.id) ?? 0) + (shares.get(riya.id) ?? 0)).toBe(417285);
    expect(s.activity[0].message).toMatch(/paid \$45(\.00)? at 92\.73/);

    // The converted amount must match the rate exactly; the server never trusts a rounded guess.
    await expectApiError(
      op(t.tripId, t.admin.token, equalExpense(uid("e"), "Dinner", 417300, t.admin.id, new Date().toISOString(), {
        fx: { currency: "USD", amount: 4500, rateMicro: 92_730_000 },
      })),
      400,
      /Check the amount and rate/,
    );
    // Same currency as the trip: no conversion.
    await expectApiError(
      op(t.tripId, t.admin.token, equalExpense(uid("e"), "Tea", 1000, t.admin.id, new Date().toISOString(), {
        fx: { currency: "INR", amount: 1000, rateMicro: 1_000_000 },
      })),
      400,
    );

    // Editing it back to rupees clears the foreign amount.
    await op(t.tripId, t.admin.token, {
      ...equalExpense(e, "Museum tickets", 400000, t.admin.id, stored.occurredAt),
      op: "expense.update",
      expenseId: e,
      version: stored.version,
      fx: null,
    });
    const s2 = await snap(t.tripId, t.admin.token);
    expect(s2.expenses.find((x) => x.id === e)).toMatchObject({ amount: 400000, fx: null });
  });
});

describe("trip creation and joining", () => {
  it("creates a trip with origin, destination, a leg, an admin and an invite code", async () => {
    const t = await startedTrip();
    const s = await snap(t.tripId, t.admin.token);
    expect(s.trip.currency).toBe("INR");
    expect(s.trip.inviteCode).toMatch(/^[A-Z2-9]{6}$/);
    expect(s.members).toHaveLength(1);
    expect(s.members[0]).toMatchObject({ name: "Aman", role: "admin", joinedAt: null });
    expect(s.stops.map((x) => x.name)).toEqual(["Delhi", "Udaipur"]);
    expect(s.legs).toHaveLength(1);
    expect(s.legs[0]).toMatchObject({ fromStopId: s.stops[0].id, toStopId: s.stops[1].id, mode: "train" });
  });

  it("join code is case/space insensitive, preview shows the route, and joining mid-trip records the join time", async () => {
    const t = await startedTrip();
    const preview = await previewJoin(` ${t.code.toLowerCase()} `, null);
    expect(preview.trip.route).toEqual(["Delhi", "Udaipur"]);
    const before = Date.now();
    const neha = await join(t.code, "Neha");
    const s = await snap(t.tripId, neha.token);
    const m = s.members.find((x) => x.name === "Neha")!;
    expect(m.role).toBe("member");
    expect(m.joinedAt).not.toBeNull();
    expect(new Date(m.joinedAt!).getTime()).toBeGreaterThanOrEqual(before - 2000);
  });

  it("refuses a duplicate name and a rotated (old) invite code", async () => {
    const t = await startedTrip();
    await join(t.code, "Riya");
    await expectApiError(joinTrip(t.code, { name: "riya" }), 409, /already someone called/);
    await op(t.tripId, t.admin.token, { op: "trip.rotateInvite" });
    await expectApiError(joinTrip(t.code, { name: "Karan" }), 404);
  });

  it("an admin-added person can be claimed once from the invite link", async () => {
    const t = await startedTrip();
    const { result } = await op(t.tripId, t.admin.token, { op: "member.add", name: "Karan" });
    const karanId = (result as { memberId: string }).memberId;
    const r = await joinTrip(t.code, { claimMemberId: karanId });
    expect(r.memberId).toBe(karanId);
    await expectApiError(joinTrip(t.code, { claimMemberId: karanId }), 409, /already signed in/);
  });

  it("a token for one trip cannot read or change another trip", async () => {
    const a = await startedTrip();
    const b = await startedTrip();
    await expectApiError(snap(b.tripId, a.admin.token), 401);
    await expectApiError(op(b.tripId, a.admin.token, { op: "trip.close" }), 401);
  });
});

describe("roles", () => {
  it("only an admin can change trip settings, add/remove people, close the trip", async () => {
    const t = await startedTrip();
    const riya = await join(t.code, "Riya");
    const s = await snap(t.tripId, riya.token);
    await expectApiError(op(t.tripId, riya.token, { op: "trip.update", version: s.trip.version, name: "Hijacked" }), 403);
    await expectApiError(op(t.tripId, riya.token, { op: "member.add", name: "X" }), 403);
    await expectApiError(op(t.tripId, riya.token, { op: "trip.close" }), 403);
    await expectApiError(
      op(t.tripId, riya.token, { op: "member.update", memberId: t.admin.id, upiId: "evil@upi" }),
      403,
    );
    // ...but can edit their own details
    await op(t.tripId, riya.token, { op: "member.update", memberId: riya.id, upiId: "riya@okaxis" });
  });

  it("the last admin cannot demote themselves", async () => {
    const t = await startedTrip();
    await expectApiError(op(t.tripId, t.admin.token, { op: "member.update", memberId: t.admin.id, role: "member" }), 409, /at least one admin/);
  });
});

describe("Section 5: person joins mid-trip", () => {
  it("is not charged for earlier expenses unless an admin explicitly includes them", async () => {
    const t = await startedTrip();
    const riya = await join(t.code, "Riya");
    // Riya joined "now" (Day 4). Make her founding for the test's purpose? No: keep her as a late joiner.
    const s0 = await snap(t.tripId, t.admin.token);
    const riyaJoined = s0.members.find((m) => m.id === riya.id)!.joinedAt!;
    const e1 = uid("e");
    await op(t.tripId, t.admin.token, equalExpense(e1, "Day 1 dinner", 300000, t.admin.id, dayAt(t.start, 1, "20:00")));
    const e2 = uid("e");
    await op(t.tripId, t.admin.token, equalExpense(e2, "Snacks after Riya joined", 100000, t.admin.id, new Date(new Date(riyaJoined).getTime() + 60000).toISOString()));
    const s = await snap(t.tripId, t.admin.token);
    expect(shareOf(s, e1).get(riya.id) ?? 0).toBe(0);
    expect(shareOf(s, e1).get(t.admin.id)).toBe(300000);
    expect(shareOf(s, e2).get(riya.id)).toBe(50000);

    // A member can't sneak a late joiner into an earlier expense...
    const e3 = uid("e");
    await expectApiError(
      op(t.tripId, riya.token, equalExpense(e3, "Day 1 cab", 60000, riya.id, dayAt(t.start, 1, "09:00"), { includeOverride: [riya.id] })),
      403,
      /Only a trip admin/,
    );
    // ...but the admin can.
    const s1 = await snap(t.tripId, t.admin.token);
    const dinner = s1.expenses.find((x) => x.id === e1)!;
    await op(t.tripId, t.admin.token, { op: "expense.update", expenseId: e1, ...dinner, version: dinner.version, includeOverride: [riya.id] });
    const s2 = await snap(t.tripId, t.admin.token);
    expect(shareOf(s2, e1).get(riya.id)).toBe(150000);
  });

  it("hand-picking a late joiner for an earlier expense still does not charge them", async () => {
    const t = await startedTrip();
    const riya = await join(t.code, "Riya");
    const e = uid("e");
    await op(t.tripId, t.admin.token, equalExpense(e, "Day 2 fort tickets", 100000, t.admin.id, dayAt(t.start, 2), { participantMode: "some", participants: [t.admin.id, riya.id] }));
    const s = await snap(t.tripId, t.admin.token);
    expect(shareOf(s, e).get(riya.id) ?? 0).toBe(0);
    expect(shareOf(s, e).get(t.admin.id)).toBe(100000);
  });

  it("an expense added seconds after someone joins, with no time given, charges them too", async () => {
    const t = await startedTrip();
    const neha = await join(t.code, "Neha");
    const e = uid("e");
    // No occurredAt: the server stamps the exact moment, which is after Neha's join time even
    // within the same minute.
    const { occurredAt: _drop, ...scooter } = equalExpense(e, "Scooter rental", 120000, t.admin.id, "");
    void _drop;
    await op(t.tripId, t.admin.token, scooter);
    const s = await snap(t.tripId, t.admin.token);
    const stored = s.expenses.find((x) => x.id === e)!;
    const joined = s.members.find((m) => m.id === neha.id)!.joinedAt!;
    expect(new Date(stored.occurredAt).getTime()).toBeGreaterThanOrEqual(new Date(joined).getTime());
    expect(shareOf(s, e).get(neha.id)).toBe(60000);
  });
});

describe("Section 5: person leaves early", () => {
  it("is not charged for expenses after their exit, and balances reflect it", async () => {
    const t = await startedTrip();
    const { result } = await op(t.tripId, t.admin.token, { op: "member.add", name: "Karan" });
    const karan = (result as { memberId: string }).memberId;
    const before = uid("e");
    await op(t.tripId, t.admin.token, equalExpense(before, "Day 1 lunch", 200000, t.admin.id, dayAt(t.start, 1)));
    await op(t.tripId, t.admin.token, { op: "member.update", memberId: karan, leftAt: dayAt(t.start, 2, "08:00") });
    const after = uid("e");
    await op(t.tripId, t.admin.token, equalExpense(after, "Day 2 dinner", 200000, t.admin.id, dayAt(t.start, 2, "20:00")));
    const s = await snap(t.tripId, t.admin.token);
    expect(shareOf(s, before).get(karan)).toBe(100000);
    expect(shareOf(s, after).get(karan) ?? 0).toBe(0);
    const a = analyseTrip(...(Object.values(engineInputs(s)) as Parameters<typeof analyseTrip>));
    expect(a.people.find((p) => p.memberId === karan)!.net).toBe(-100000);
  });

  it("'leaving now' uses the exact second, so an expense added just before still charges them", async () => {
    const t = await startedTrip();
    const { result } = await op(t.tripId, t.admin.token, { op: "member.add", name: "Karan" });
    const karan = (result as { memberId: string }).memberId;
    const e = uid("e");
    const { occurredAt: _drop, ...parking } = equalExpense(e, "Parking", 30000, t.admin.id, "");
    void _drop;
    await op(t.tripId, t.admin.token, parking);
    await op(t.tripId, t.admin.token, { op: "member.update", memberId: karan, leftNow: true });
    const s = await snap(t.tripId, t.admin.token);
    const left = s.members.find((m) => m.id === karan)!.leftAt!;
    expect(new Date(left).getTime()).toBeGreaterThan(new Date(s.expenses.find((x) => x.id === e)!.occurredAt).getTime());
    expect(shareOf(s, e).get(karan)).toBe(15000);
    // A member may only say this for themself.
    const riya = await join(t.code, "Riya");
    await expectApiError(op(t.tripId, riya.token, { op: "member.update", memberId: t.admin.id, leftNow: true }), 403);
  });

  it("an admin adding someone who 'joins now' charges them only from that second", async () => {
    const t = await startedTrip();
    const e = uid("e");
    const { occurredAt: _drop, ...tea } = equalExpense(e, "Tea", 6000, t.admin.id, "");
    void _drop;
    await op(t.tripId, t.admin.token, tea);
    const { result } = await op(t.tripId, t.admin.token, { op: "member.add", name: "Neha", joinedNow: true });
    const neha = (result as { memberId: string }).memberId;
    const s = await snap(t.tripId, t.admin.token);
    expect(s.members.find((m) => m.id === neha)!.joinedAt).not.toBeNull();
    expect(shareOf(s, e).get(neha) ?? 0).toBe(0);
  });

  it("refuses an exit date that would leave an expense with nobody to split among", async () => {
    const t = await startedTrip();
    const { result } = await op(t.tripId, t.admin.token, { op: "member.add", name: "Karan" });
    const karan = (result as { memberId: string }).memberId;
    const e = uid("e");
    await op(t.tripId, t.admin.token, equalExpense(e, "Karan's museum", 50000, t.admin.id, dayAt(t.start, 3), { participantMode: "some", participants: [karan] }));
    await expectApiError(
      op(t.tripId, t.admin.token, { op: "member.update", memberId: karan, leftAt: dayAt(t.start, 2) }),
      409,
      /nobody to split among/,
    );
  });

  it("a person who is part of expenses cannot be deleted (mark as left instead)", async () => {
    const t = await startedTrip();
    const riya = await join(t.code, "Riya");
    await op(t.tripId, t.admin.token, equalExpense(uid("e"), "Chai", 4000, riya.id, new Date().toISOString()));
    await expectApiError(op(t.tripId, t.admin.token, { op: "member.remove", memberId: riya.id }), 409, /Mark them as left/);
  });
});

describe("Section 5: split among some, payer in split, uneven amounts", () => {
  it("only the selected people are affected; the payer's own share is not owed to themselves; totals match to the paisa", async () => {
    const t = await startedTrip();
    const ids: string[] = [t.admin.id];
    for (const n of ["Riya", "Karan", "Neha"]) {
      const { result } = await op(t.tripId, t.admin.token, { op: "member.add", name: n });
      ids.push((result as { memberId: string }).memberId);
    }
    const [aman, riya, karan, neha] = ids;
    const e = uid("e");
    // ₹100 among 3 (Aman paid, Aman+Riya+Karan): 33.34 / 33.33 / 33.33
    await op(t.tripId, t.admin.token, equalExpense(e, "Auto", 10000, aman, dayAt(t.start, 1), { participantMode: "some", participants: [aman, riya, karan] }));
    const s = await snap(t.tripId, t.admin.token);
    const shares = shareOf(s, e);
    expect([...shares.values()].reduce((a, b) => a + b, 0)).toBe(10000);
    expect(shares.get(neha) ?? 0).toBe(0);
    expect(shares.get(aman)).toBe(3334); // payer absorbs the extra paisa
    expect(shares.get(riya)).toBe(3333);
    const a = analyseTrip(...(Object.values(engineInputs(s)) as Parameters<typeof analyseTrip>));
    const net = Object.fromEntries(a.people.map((p) => [p.memberId, p.net]));
    expect(net[aman]).toBe(6666); // paid 100.00, consumed 33.34: owed only the others' shares
    expect(net[riya]).toBe(-3333);
    expect(net[karan]).toBe(-3333);
    expect(net[neha]).toBe(0);
    expect(a.settlements.reduce((sum, x) => sum + x.amount, 0)).toBe(6666);
  });

  it("exact split must add up to the total, or the expense is refused", async () => {
    const t = await startedTrip();
    const riya = await join(t.code, "Riya");
    await expectApiError(
      op(t.tripId, t.admin.token, {
        ...equalExpense(uid("e"), "Shopping", 100000, t.admin.id, new Date().toISOString()),
        splitType: "exact",
        exactShares: { [t.admin.id]: 60000, [riya.id]: 30000 },
      }),
      400,
      /must match exactly/,
    );
    const ok = uid("e");
    await op(t.tripId, t.admin.token, {
      ...equalExpense(ok, "Shopping", 100000, t.admin.id, new Date().toISOString()),
      splitType: "exact",
      exactShares: { [t.admin.id]: 70000, [riya.id]: 30000 },
    });
    const s = await snap(t.tripId, t.admin.token);
    expect(shareOf(s, ok).get(riya.id)).toBe(30000);
  });
});

describe("Section 5: circular debts", () => {
  it("A→B→C→A cancels out in the final settlement", async () => {
    const t = await startedTrip();
    const ids = [t.admin.id];
    for (const n of ["B", "C"]) {
      const { result } = await op(t.tripId, t.admin.token, { op: "member.add", name: n });
      ids.push((result as { memberId: string }).memberId);
    }
    const [a, b, c] = ids;
    // A pays for B, B pays for C, C pays for A: ₹500 each.
    for (const [payer, ower] of [[a, b], [b, c], [c, a]]) {
      await op(t.tripId, t.admin.token, equalExpense(uid("e"), "Loan", 50000, payer, dayAt(t.start, 1), { participantMode: "some", participants: [ower] }));
    }
    const s = await snap(t.tripId, t.admin.token);
    const an = analyseTrip(...(Object.values(engineInputs(s)) as Parameters<typeof analyseTrip>));
    expect(an.people.every((p) => p.net === 0)).toBe(true);
    expect(an.settlements).toEqual([]);
  });

  it("recorded settle-up payments reduce balances to zero", async () => {
    const t = await startedTrip();
    const riya = await join(t.code, "Riya");
    await op(t.tripId, t.admin.token, equalExpense(uid("e"), "Dinner", 100000, t.admin.id, new Date().toISOString()));
    let s = await snap(t.tripId, t.admin.token);
    let an = analyseTrip(...(Object.values(engineInputs(s)) as Parameters<typeof analyseTrip>));
    expect(an.settlements).toEqual([{ fromId: riya.id, toId: t.admin.id, amount: 50000 }]);
    await op(t.tripId, riya.token, { op: "transfer.add", id: uid("x"), fromId: riya.id, toId: t.admin.id, amount: 50000, method: "upi" });
    s = await snap(t.tripId, t.admin.token);
    an = analyseTrip(...(Object.values(engineInputs(s)) as Parameters<typeof analyseTrip>));
    expect(an.settlements).toEqual([]);
    expect(an.people.every((p) => p.net === 0)).toBe(true);
  });

  it("only the payer or the receiver can record or undo a payment; nobody else, not even an admin", async () => {
    const t = await startedTrip();
    const riya = await join(t.code, "Riya");
    const karan = await join(t.code, "Karan");
    // Riya owes Karan. Aman (admin) and anyone else are outsiders to that payment.
    await op(t.tripId, karan.token, equalExpense(uid("e"), "Cab", 100000, karan.id, new Date().toISOString(), { participantMode: "some", participants: [riya.id, karan.id] }));
    const pay = (token: string) => op(t.tripId, token, { op: "transfer.add", id: uid("x"), fromId: riya.id, toId: karan.id, amount: 50000, method: "upi" });
    await expectApiError(pay(t.admin.token), 403, /Only Riya or Karan/);
    let s = await snap(t.tripId, t.admin.token);
    expect(s.transfers).toHaveLength(0);

    await pay(riya.token); // the payer says "I paid"
    s = await snap(t.tripId, t.admin.token);
    expect(s.transfers).toHaveLength(1);
    const first = s.transfers[0].id;
    await expectApiError(op(t.tripId, t.admin.token, { op: "transfer.delete", transferId: first }), 403);
    await op(t.tripId, karan.token, { op: "transfer.delete", transferId: first }); // the receiver can undo it

    await pay(karan.token); // the receiver says "I got it"
    s = await snap(t.tripId, t.admin.token);
    expect(s.transfers).toHaveLength(1);
    expect(s.transfers[0].createdBy).toBe(karan.id);
  });
});

describe("Live sync", () => {
  it("a change is pushed to listeners as soon as it commits, and a refused change is not", async () => {
    const t = await startedTrip();
    const riya = await join(t.code, "Riya");
    const heard: number[] = [];
    const sub = await subscribe(t.tripId, (rev) => heard.push(rev));
    try {
      expect(sub.live).toBe(true);
      const before = (await snap(t.tripId, riya.token)).trip.rev;
      const sent = Date.now();
      await op(t.tripId, t.admin.token, equalExpense(uid("e"), "Chai", 6000, t.admin.id, new Date().toISOString()));
      while (!heard.length && Date.now() - sent < 3000) await new Promise((r) => setTimeout(r, 20));
      expect(heard).toEqual([before + 1]);
      // A change the server refuses rolls back: nothing is announced.
      await expectApiError(op(t.tripId, riya.token, { op: "trip.close" }), 403);
      await new Promise((r) => setTimeout(r, 300));
      expect(heard).toEqual([before + 1]);
    } finally {
      sub.stop();
    }
  });
});

describe("Section 5: two people editing at the same time", () => {
  it("concurrent edits of the same expense: one wins, the other gets a 409, nothing is silently lost", async () => {
    const t = await startedTrip();
    const riya = await join(t.code, "Riya");
    const e = uid("e");
    await op(t.tripId, t.admin.token, equalExpense(e, "Cab", 100000, t.admin.id, new Date().toISOString()));
    const s = await snap(t.tripId, t.admin.token);
    const base = s.expenses.find((x) => x.id === e)!;
    const results = await Promise.allSettled([
      op(t.tripId, t.admin.token, { op: "expense.update", expenseId: e, ...base, version: base.version, amount: 120000 }),
      op(t.tripId, riya.token, { op: "expense.update", expenseId: e, ...base, version: base.version, title: "Cab to Amber Fort" }),
    ]);
    const ok = results.filter((r) => r.status === "fulfilled");
    const bad = results.filter((r) => r.status === "rejected") as PromiseRejectedResult[];
    expect(ok).toHaveLength(1);
    expect(bad).toHaveLength(1);
    expect((bad[0].reason as ApiError).status).toBe(409);
    const after = (await snap(t.tripId, t.admin.token)).expenses.find((x) => x.id === e)!;
    expect(after.version).toBe(base.version + 1);
    // The row is exactly one of the two edits, never a mix.
    const isA = after.amount === 120000 && after.title === "Cab";
    const isB = after.amount === 100000 && after.title === "Cab to Amber Fort";
    expect(isA || isB).toBe(true);
  });

  it("many people adding expenses at once: every one is saved, rev counts every change", async () => {
    const t = await startedTrip();
    const people = await Promise.all(["P1", "P2", "P3", "P4"].map((n) => join(t.code, n)));
    const rev0 = (await snap(t.tripId, t.admin.token)).trip.rev;
    const N = 20;
    const ids = Array.from({ length: N }, () => uid("e"));
    await Promise.all(
      ids.map((id, i) => {
        const who = people[i % people.length];
        return op(t.tripId, who.token, equalExpense(id, `Item ${i}`, 1000 + i, who.id, new Date().toISOString()));
      }),
    );
    const s = await snap(t.tripId, t.admin.token);
    expect(s.expenses.filter((e) => ids.includes(e.id))).toHaveLength(N);
    expect(s.trip.rev).toBe(rev0 + N);
  });

  it("the same expense submitted twice (double tap / retry) is saved once", async () => {
    const t = await startedTrip();
    const id = uid("e");
    const body = equalExpense(id, "Water", 4000, t.admin.id, new Date().toISOString());
    const [r1, r2] = await Promise.all([op(t.tripId, t.admin.token, body), op(t.tripId, t.admin.token, body)]);
    const dupes = [r1.result, r2.result].filter((r) => (r as { duplicate?: boolean }).duplicate);
    expect(dupes).toHaveLength(1);
    const s = await snap(t.tripId, t.admin.token);
    expect(s.expenses.filter((e) => e.id === id)).toHaveLength(1);
  });

  it("two people inserting stops at the same place at once both land, in a consistent order", async () => {
    const t = await startedTrip();
    const riya = await join(t.code, "Riya");
    const s0 = await snap(t.tripId, t.admin.token);
    const [delhi] = s0.stops;
    const [a, b] = [uid("s"), uid("s")];
    await Promise.all([
      op(t.tripId, t.admin.token, { op: "stop.add", id: a, place: { name: "Jaipur" }, afterStopId: delhi.id }),
      op(t.tripId, riya.token, { op: "stop.add", id: b, place: { name: "Agra" }, afterStopId: delhi.id }),
    ]);
    const s1 = await snap(t.tripId, t.admin.token);
    const s2 = await snap(t.tripId, riya.token);
    expect(s1.stops.map((x) => x.id)).toEqual(s2.stops.map((x) => x.id));
    expect(s1.stops).toHaveLength(4);
    expect(s1.stops[0].name).toBe("Delhi");
    expect(s1.stops[3].name).toBe("Udaipur");
    expect(new Set(s1.stops.map((x) => x.position)).size).toBe(4);
  });

  it("editing a stop someone else just changed is refused, not overwritten", async () => {
    const t = await startedTrip();
    const riya = await join(t.code, "Riya");
    const s0 = await snap(t.tripId, t.admin.token);
    const stop = s0.stops[1];
    await op(t.tripId, t.admin.token, { op: "stop.update", stopId: stop.id, version: stop.version, notes: "Lake Pichola boat ride" });
    await expectApiError(op(t.tripId, riya.token, { op: "stop.update", stopId: stop.id, version: stop.version, notes: "City Palace" }), 409, /Aman changed/);
    const s1 = await snap(t.tripId, riya.token);
    expect(s1.stops[1].notes).toBe("Lake Pichola boat ride");
  });
});

describe("Section 5: route edits", () => {
  it("a stop added between two existing stops updates the order for everyone and splits the journey in two", async () => {
    const t = await startedTrip();
    const riya = await join(t.code, "Riya");
    const s0 = await snap(t.tripId, t.admin.token);
    const [delhi, udaipur] = s0.stops;
    const jaipur = uid("s");
    const pushkar = uid("s");
    await op(t.tripId, t.admin.token, { op: "stop.add", id: jaipur, place: { name: "Jaipur", lat: 26.91, lon: 75.79 }, afterStopId: delhi.id });
    await op(t.tripId, t.admin.token, { op: "stop.add", id: pushkar, place: { name: "Pushkar" }, afterStopId: jaipur, modeIn: "car", modeOut: "bus" });
    const ajmer = uid("s");
    await op(t.tripId, riya.token, { op: "stop.add", id: ajmer, place: { name: "Ajmer" }, afterStopId: jaipur });
    const s = await snap(t.tripId, riya.token); // seen by the other person
    expect(s.stops.map((x) => x.name)).toEqual(["Delhi", "Jaipur", "Ajmer", "Pushkar", "Udaipur"]);
    const mode = (from: string, to: string) => s.legs.find((l) => l.fromStopId === from && l.toStopId === to)?.mode;
    expect(mode(delhi.id, jaipur)).toBe("train"); // inherited from Delhi→Udaipur
    expect(mode(jaipur, ajmer)).toBe("car"); // inherited from Jaipur→Pushkar
    expect(mode(ajmer, pushkar)).toBe("car");
    expect(mode(pushkar, udaipur.id)).toBe("bus");
    const act = s.activity.map((a) => a.message);
    expect(act).toContain("Riya added Ajmer between Jaipur and Pushkar");
  });

  it("reorder, remove (keeps at least 2) and restore stops", async () => {
    const t = await startedTrip();
    const s0 = await snap(t.tripId, t.admin.token);
    const [delhi, udaipur] = s0.stops;
    const j = uid("s");
    await op(t.tripId, t.admin.token, { op: "stop.add", id: j, place: { name: "Jaipur" }, afterStopId: delhi.id });
    await op(t.tripId, t.admin.token, { op: "stop.move", stopId: j, afterStopId: udaipur.id });
    expect((await snap(t.tripId, t.admin.token)).stops.map((x) => x.name)).toEqual(["Delhi", "Udaipur", "Jaipur"]);
    await op(t.tripId, t.admin.token, { op: "stop.move", stopId: j, afterStopId: null });
    expect((await snap(t.tripId, t.admin.token)).stops.map((x) => x.name)).toEqual(["Jaipur", "Delhi", "Udaipur"]);
    await op(t.tripId, t.admin.token, { op: "stop.delete", stopId: delhi.id });
    expect((await snap(t.tripId, t.admin.token)).stops.map((x) => x.name)).toEqual(["Jaipur", "Udaipur"]);
    await expectApiError(op(t.tripId, t.admin.token, { op: "stop.delete", stopId: j }), 400, /at least a start and an end/);
    await op(t.tripId, t.admin.token, { op: "stop.restore", stopId: delhi.id });
    expect((await snap(t.tripId, t.admin.token)).stops.map((x) => x.name)).toEqual(["Jaipur", "Delhi", "Udaipur"]);
  });

  it("changing the travel mode between two stops is saved and shown for that journey only", async () => {
    const t = await startedTrip();
    const riya = await join(t.code, "Riya");
    const s0 = await snap(t.tripId, t.admin.token);
    const [delhi, udaipur] = s0.stops;
    const j = uid("s");
    await op(t.tripId, t.admin.token, { op: "stop.add", id: j, place: { name: "Jaipur" }, afterStopId: delhi.id });
    const s1 = await snap(t.tripId, riya.token);
    const leg = s1.legs.find((l) => l.fromStopId === j && l.toStopId === udaipur.id)!;
    await op(t.tripId, riya.token, { op: "leg.set", fromStopId: j, toStopId: udaipur.id, mode: "flight", version: leg.version });
    const s2 = await snap(t.tripId, t.admin.token);
    expect(s2.legs.find((l) => l.fromStopId === j && l.toStopId === udaipur.id)!.mode).toBe("flight");
    expect(s2.legs.find((l) => l.fromStopId === delhi.id && l.toStopId === j)!.mode).toBe("train");
    expect(s2.activity[0].message).toBe("Riya changed Jaipur → Udaipur from Train to Flight");
    // A stale mode change (based on the old version) is refused.
    await expectApiError(op(t.tripId, t.admin.token, { op: "leg.set", fromStopId: j, toStopId: udaipur.id, mode: "bus", version: leg.version }), 409);
    // A mode change for a journey that no longer exists (stop inserted in between) is refused.
    await expectApiError(op(t.tripId, t.admin.token, { op: "leg.set", fromStopId: delhi.id, toStopId: udaipur.id, mode: "bus" }), 409, /route changed/);
  });
});

describe("closing the trip", () => {
  it("a closed trip refuses changes until an admin reopens it", async () => {
    const t = await startedTrip();
    await op(t.tripId, t.admin.token, { op: "trip.close" });
    const s = await snap(t.tripId, t.admin.token);
    expect(s.trip.status).toBe("closed");
    await expectApiError(op(t.tripId, t.admin.token, equalExpense(uid("e"), "Late", 1000, t.admin.id, new Date().toISOString())), 409, /closed/);
    await op(t.tripId, t.admin.token, { op: "trip.reopen" });
    await op(t.tripId, t.admin.token, equalExpense(uid("e"), "Late", 1000, t.admin.id, new Date().toISOString()));
  });

  it("nobody new can join a closed trip, but someone already on it can still claim their name", async () => {
    const t = await startedTrip();
    const { result } = await op(t.tripId, t.admin.token, { op: "member.add", name: "Riya" });
    const riya = (result as { memberId: string }).memberId;
    await op(t.tripId, t.admin.token, { op: "trip.close" });
    await expectApiError(joinTrip(t.code, { name: "Stranger" }), 409, /closed/);
    const claimed = await joinTrip(t.code, { claimMemberId: riya });
    expect(claimed.memberId).toBe(riya);
  });
});

describe("guards against gaming the split", () => {
  it("a member can leave now or later, but only an admin can backdate their exit", async () => {
    const t = await startedTrip();
    const { result } = await op(t.tripId, t.admin.token, { op: "member.add", name: "Karan" });
    const claimed = await joinTrip(t.code, { claimMemberId: (result as { memberId: string }).memberId });
    const karan = { id: claimed.memberId, token: claimed.token };
    const lunch = uid("e");
    await op(t.tripId, t.admin.token, equalExpense(lunch, "Lunch", 200000, t.admin.id, dayAt(t.start, 1)));
    // Karan tries to say he left before the lunch he ate: refused, and his share stays.
    await expectApiError(op(t.tripId, karan.token, { op: "member.update", memberId: karan.id, leftAt: dayAt(t.start, 1, "08:00") }), 403, /admin/);
    expect(shareOf(await snap(t.tripId, t.admin.token), lunch).get(karan.id)).toBe(100000);
    // Leaving later is his own call.
    const tomorrow = new Date(Date.now() + 86_400_000).toISOString();
    await op(t.tripId, karan.token, { op: "member.update", memberId: karan.id, leftAt: tomorrow });
    // An admin can record that he really left earlier.
    await op(t.tripId, t.admin.token, { op: "member.update", memberId: karan.id, leftAt: dayAt(t.start, 1, "08:00") });
    expect(shareOf(await snap(t.tripId, t.admin.token), lunch).get(karan.id) ?? 0).toBe(0);
  });

  it("expense dates must be near the trip: bookings up to a year ahead are fine, years later are not", async () => {
    const t = await startedTrip();
    await expectApiError(op(t.tripId, t.admin.token, equalExpense(uid("e"), "Typo", 1000, t.admin.id, "2030-01-01T06:30:00.000Z")), 400, /after the trip ends/);
    await op(t.tripId, t.admin.token, equalExpense(uid("e"), "Train tickets booked early", 1000, t.admin.id, dayAt(t.start, -60)));
  });

  it("split errors are shown in rupees, not paise", async () => {
    const t = await startedTrip();
    const s = await snap(t.tripId, t.admin.token);
    const split = computeSplit(
      { id: "x", title: "x", amount: 10000, category: "food", occurredAt: new Date().toISOString(), paidBy: t.admin.id, splitType: "exact", participantMode: "some", participants: [], exactShares: { [t.admin.id]: 5000 }, shareWeights: null, includeOverride: [] },
      s.members.map(toEngineMember),
      tripContext(s.trip),
    );
    expect(split.error).toBe("The amounts add up to 50.00, but the expense is 100.00.");
  });
});

describe("PS Section 9 sample scenario (demo trip)", () => {
  it("the seeded Rajasthan demo has the right route, modes, people and settlement", async () => {
    const d = await createDemoTrip();
    created.push(d.tripId);
    const s = await snap(d.tripId, d.token);
    expect(s.trip.isDemo).toBe(true);
    expect(s.stops.map((x) => x.name)).toEqual(["Delhi", "Jaipur", "Ajmer", "Pushkar", "Udaipur"]);
    const name = (id: string) => s.members.find((m) => m.id === id)!.name;
    const stopName = (id: string) => s.stops.find((x) => x.id === id)!.name;
    const route = s.stops.slice(0, -1).map((x, i) => {
      const leg = s.legs.find((l) => l.fromStopId === x.id && l.toStopId === s.stops[i + 1].id)!;
      return `${stopName(leg.fromStopId)}>${stopName(leg.toStopId)}:${leg.mode}`;
    });
    expect(route).toEqual(["Delhi>Jaipur:train", "Jaipur>Ajmer:car", "Ajmer>Pushkar:car", "Pushkar>Udaipur:bus"]);
    expect(s.members.map((m) => m.name)).toEqual(["Aman", "Riya", "Karan", "Neha"]);
    expect(s.members.find((m) => m.name === "Neha")!.joinedAt).not.toBeNull();

    const a = analyseTrip(...(Object.values(engineInputs(s)) as Parameters<typeof analyseTrip>));
    expect(a.total).toBe(1260000);
    const byName = Object.fromEntries(a.people.map((p) => [name(p.memberId), p]));
    expect(byName.Neha.consumed).toBe(30000); // only the scooter: not the dinner or the hotel
    expect(byName.Aman).toMatchObject({ paid: 900000, consumed: 410000, net: 490000 });
    expect(byName.Riya).toMatchObject({ paid: 240000, consumed: 410000, net: -170000 });
    expect(byName.Karan).toMatchObject({ paid: 120000, consumed: 410000, net: -290000 });
    const plan = a.settlements.map((x) => `${name(x.fromId)}>${name(x.toId)}:${x.amount}`).sort();
    expect(plan).toEqual(["Karan>Aman:290000", "Neha>Aman:30000", "Riya>Aman:170000"]);
    // Every demo member can sign in from their own device token.
    expect(Object.keys(d.demoTokens)).toHaveLength(4);
  });

  it("opening a new demo never deletes someone else's fresh demo copy", async () => {
    const a = await createDemoTrip();
    created.push(a.tripId);
    const b = await createDemoTrip();
    created.push(b.tripId);
    const s = await snap(a.tripId, a.token);
    expect(s.trip.id).toBe(a.tripId);
  });
});
