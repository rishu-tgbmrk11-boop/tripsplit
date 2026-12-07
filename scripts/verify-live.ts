/**
 * Black-box check of every PS Section 5 edge case (and the Section 9 sample) against a running
 * deployment, over plain HTTP, the same way an evaluator's browser talks to it.
 *
 *   npx tsx scripts/verify-live.ts https://tripsplit-gilt.vercel.app
 *
 * Creates its own trips (marked by name "verify-live ...") and prints PASS/FAIL per case.
 * Balances are computed with the same engine the UI uses.
 */
import { analyseTrip, computeSplit, tripContext } from "../src/lib/engine";
import { addDays, utcToDate, wallToUtcIso } from "../src/lib/time";
import { engineInputs, toEngineExpense, toEngineMember } from "../src/lib/to-engine";
import type { Snapshot } from "../src/lib/dto";

const BASE = (process.argv[2] ?? "http://localhost:3000").replace(/\/$/, "");
const TZ = "Asia/Kolkata";
let n = 0;
const rid = (p: string) => `${p}${Date.now().toString(36)}${(n++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;

async function call<T = any>(path: string, body?: unknown, token?: string): Promise<{ status: number; data: T }> {
  const res = await fetch(BASE + path, {
    method: body === undefined ? "GET" : "POST",
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, data: (await res.json().catch(() => null)) as T };
}
async function snap(tripId: string, token: string): Promise<Snapshot> {
  const r = await call<Snapshot>(`/api/trips/${tripId}`, undefined, token);
  if (r.status !== 200) throw new Error(`snapshot ${r.status}`);
  return r.data;
}
async function op(tripId: string, token: string, body: Record<string, unknown>) {
  return call<{ snapshot: Snapshot; result: any; error?: { message: string } }>(`/api/trips/${tripId}/ops`, body, token);
}
async function must(tripId: string, token: string, body: Record<string, unknown>) {
  const r = await op(tripId, token, body);
  if (r.status !== 200) throw new Error(`${body.op} -> ${r.status} ${JSON.stringify(r.data)}`);
  return r.data;
}
const analyse = (s: Snapshot) => {
  const i = engineInputs(s);
  return analyseTrip(i.meta, i.members, i.expenses, i.transfers);
};
const shares = (s: Snapshot, id: string) =>
  computeSplit(toEngineExpense(s.expenses.find((e) => e.id === id)!), s.members.map(toEngineMember), tripContext(s.trip)).shares;

const results: { name: string; ok: boolean; detail: string }[] = [];
async function check(name: string, fn: () => Promise<string>) {
  try {
    const detail = await fn();
    results.push({ name, ok: true, detail });
    console.log(`PASS  ${name}\n      ${detail}`);
  } catch (e) {
    results.push({ name, ok: false, detail: (e as Error).message });
    console.log(`FAIL  ${name}\n      ${(e as Error).message}`);
  }
}
function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg);
}

async function newTrip() {
  const today = utcToDate(new Date(), TZ);
  const start = addDays(today, -3);
  const r = await call("/api/trips", {
    name: `verify-live ${new Date().toISOString()}`,
    origin: { name: "Delhi", lat: 28.61, lon: 77.21 },
    destination: { name: "Udaipur", lat: 24.58, lon: 73.71 },
    startDate: start,
    endDate: addDays(today, 2),
    yourName: "Aman",
    mode: "train",
  });
  assert(r.status === 201, `create trip -> ${r.status}`);
  const s = await snap(r.data.tripId, r.data.token);
  return { tripId: r.data.tripId as string, admin: { id: r.data.memberId as string, token: r.data.token as string }, code: s.trip.inviteCode, start };
}
const at = (start: string, day: number, hhmm = "12:00") => wallToUtcIso(`${addDays(start, day - 1)}T${hhmm}`, TZ);
const exp = (title: string, amount: number, paidBy: string, occurredAt: string, extra: Record<string, unknown> = {}) => ({
  op: "expense.add",
  id: rid("e"),
  title,
  amount,
  category: "food",
  occurredAt,
  paidBy,
  splitType: "equal",
  participantMode: "all",
  ...extra,
});

async function main() {
  console.log(`Verifying ${BASE}\n`);
  const health = await call("/api/health");
  console.log(`health: ${health.status} ${JSON.stringify(health.data)}\n`);

  await check("Person joins mid-trip: not charged for earlier expenses unless explicitly included", async () => {
    const t = await newTrip();
    const day1 = exp("Day 1 dinner", 300000, t.admin.id, at(t.start, 1, "20:00"));
    await must(t.tripId, t.admin.token, day1);
    const j = await call(`/api/join/${t.code}`, { name: "Neha" });
    assert(j.status === 201, `join -> ${j.status}`);
    const neha = { id: j.data.memberId, token: j.data.token };
    let s = await snap(t.tripId, neha.token);
    const joinedAt = s.members.find((m) => m.id === neha.id)!.joinedAt;
    assert(joinedAt, "join time not recorded");
    assert((shares(s, day1.id).get(neha.id) ?? 0) === 0, "Neha charged for Day 1 dinner");
    const later = exp("Snacks", 100000, t.admin.id, new Date(Date.now() + 1000).toISOString());
    await must(t.tripId, t.admin.token, later);
    const sneak = await op(t.tripId, neha.token, exp("Day 1 cab", 60000, neha.id, at(t.start, 1), { includeOverride: [neha.id] }));
    assert(sneak.status === 403, `member override should be 403, got ${sneak.status}`);
    s = await snap(t.tripId, t.admin.token);
    const e = s.expenses.find((x) => x.id === day1.id)!;
    await must(t.tripId, t.admin.token, { ...e, op: "expense.update", expenseId: e.id, includeOverride: [neha.id] });
    s = await snap(t.tripId, t.admin.token);
    assert(shares(s, later.id).get(neha.id) === 50000, "Neha should share later expense");
    assert(shares(s, day1.id).get(neha.id) === 150000, "admin override should charge Neha");
    return `join recorded ${joinedAt}; Day-1 share 0 by default, ₹1,500 after admin override; member override refused (403); later expense split ₹500/₹500`;
  });

  await check("Person leaves early: not charged for expenses after their exit", async () => {
    const t = await newTrip();
    const k = await must(t.tripId, t.admin.token, { op: "member.add", name: "Karan" });
    const karan = k.result.memberId as string;
    const before = exp("Lunch", 200000, t.admin.id, at(t.start, 1));
    await must(t.tripId, t.admin.token, before);
    await must(t.tripId, t.admin.token, { op: "member.update", memberId: karan, leftAt: at(t.start, 2, "08:00") });
    const after = exp("Dinner", 200000, t.admin.id, at(t.start, 2, "20:00"));
    await must(t.tripId, t.admin.token, after);
    const s = await snap(t.tripId, t.admin.token);
    assert(shares(s, before.id).get(karan) === 100000, "Karan should share lunch before leaving");
    assert((shares(s, after.id).get(karan) ?? 0) === 0, "Karan charged after leaving");
    return "₹1,000 of lunch before exit, ₹0 of dinner after exit";
  });

  await check("Expense split among only some people: only those people are affected", async () => {
    const t = await newTrip();
    const ids = [t.admin.id];
    for (const nm of ["Riya", "Karan"]) ids.push((await must(t.tripId, t.admin.token, { op: "member.add", name: nm })).result.memberId);
    const e = exp("Museum", 60000, ids[0], at(t.start, 1), { participantMode: "some", participants: [ids[0], ids[1]] });
    await must(t.tripId, t.admin.token, e);
    const s = await snap(t.tripId, t.admin.token);
    const a = analyse(s);
    const karan = a.people.find((p) => p.memberId === ids[2])!;
    assert((shares(s, e.id).get(ids[2]) ?? 0) === 0 && karan.net === 0, "Karan affected");
    return "Aman+Riya ₹300 each, Karan ₹0 and balance untouched";
  });

  await check("Same person pays and is part of the split: own share not owed to themselves", async () => {
    const t = await newTrip();
    const riya = (await must(t.tripId, t.admin.token, { op: "member.add", name: "Riya" })).result.memberId;
    await must(t.tripId, t.admin.token, exp("Dinner", 240000, t.admin.id, at(t.start, 1)));
    const a = analyse(await snap(t.tripId, t.admin.token));
    const aman = a.people.find((p) => p.memberId === t.admin.id)!;
    assert(aman.net === 120000, `Aman net should be +₹1,200, got ${aman.net}`);
    assert(a.settlements.length === 1 && a.settlements[0].fromId === riya && a.settlements[0].amount === 120000, "settlement wrong");
    return "Aman paid ₹2,400, owed back only ₹1,200 (Riya's half)";
  });

  await check("Amounts that don't divide evenly: totals always match exactly", async () => {
    const t = await newTrip();
    for (const nm of ["Riya", "Karan"]) await must(t.tripId, t.admin.token, { op: "member.add", name: nm });
    const e = exp("Auto", 10000, t.admin.id, at(t.start, 1));
    await must(t.tripId, t.admin.token, e);
    const e2 = exp("Chai", 1, t.admin.id, at(t.start, 1));
    await must(t.tripId, t.admin.token, e2);
    const s = await snap(t.tripId, t.admin.token);
    const sh = [...shares(s, e.id).values()];
    const sh2 = [...shares(s, e2.id).values()];
    assert(sh.reduce((x, y) => x + y, 0) === 10000, "₹100 split doesn't add up");
    assert(sh2.reduce((x, y) => x + y, 0) === 1, "₹0.01 split doesn't add up");
    const a = analyse(s);
    assert(a.people.reduce((x, p) => x + p.net, 0) === 0, "balances don't sum to zero");
    return `₹100 / 3 = ${sh.map((x) => (x / 100).toFixed(2)).join(" + ")}; ₹0.01 / 3 = ${sh2.join(" + ")} paisa; balances sum to 0`;
  });

  await check("Circular debts (A→B→C→A): simplified in the final settlement", async () => {
    const t = await newTrip();
    const ids = [t.admin.id];
    for (const nm of ["B", "C"]) ids.push((await must(t.tripId, t.admin.token, { op: "member.add", name: nm })).result.memberId);
    for (const [p, o] of [[0, 1], [1, 2], [2, 0]]) {
      await must(t.tripId, t.admin.token, exp("Loan", 50000, ids[p], at(t.start, 1), { participantMode: "some", participants: [ids[o]] }));
    }
    const a = analyse(await snap(t.tripId, t.admin.token));
    assert(a.settlements.length === 0, `expected 0 payments, got ${a.settlements.length}`);
    return "3 debts of ₹500 in a circle → 0 payments needed";
  });

  await check("Two people editing at the same time: no data loss or corruption", async () => {
    const t = await newTrip();
    const j = await call(`/api/join/${t.code}`, { name: "Riya" });
    const riya = { id: j.data.memberId, token: j.data.token };
    const e = exp("Cab", 100000, t.admin.id, new Date().toISOString());
    await must(t.tripId, t.admin.token, e);
    const base = (await snap(t.tripId, t.admin.token)).expenses.find((x) => x.id === e.id)!;
    const [r1, r2] = await Promise.all([
      op(t.tripId, t.admin.token, { ...base, op: "expense.update", expenseId: e.id, amount: 120000 }),
      op(t.tripId, riya.token, { ...base, op: "expense.update", expenseId: e.id, title: "Cab to fort" }),
    ]);
    const codes = [r1.status, r2.status].sort();
    assert(codes[0] === 200 && codes[1] === 409, `expected one 200 and one 409, got ${codes}`);
    const loser = r1.status === 409 ? r1 : r2;
    // 20 parallel adds from two people: all saved.
    const many = Array.from({ length: 20 }, (_, i) => exp(`Item ${i}`, 1000 + i, i % 2 ? riya.id : t.admin.id, new Date().toISOString()));
    await Promise.all(many.map((m, i) => must(t.tripId, i % 2 ? riya.token : t.admin.token, m)));
    const s = await snap(t.tripId, riya.token);
    assert(many.every((m) => s.expenses.some((x) => x.id === m.id)), "lost an expense");
    // Same add sent twice: saved once.
    const dup = exp("Water", 2000, t.admin.id, new Date().toISOString());
    await Promise.all([op(t.tripId, t.admin.token, dup), op(t.tripId, t.admin.token, dup)]);
    const s2 = await snap(t.tripId, t.admin.token);
    assert(s2.expenses.filter((x) => x.id === dup.id).length === 1, "duplicate saved twice");
    return `concurrent edits → [${codes}] ("${(loser.data as any).error.message.slice(0, 70)}…"); 20 parallel adds all saved; double-submit saved once`;
  });

  await check("New stop added between two existing stops: route order updates correctly for everyone", async () => {
    const t = await newTrip();
    const j = await call(`/api/join/${t.code}`, { name: "Riya" });
    const s0 = await snap(t.tripId, t.admin.token);
    const [delhi] = s0.stops;
    const jaipur = rid("s");
    const pushkar = rid("s");
    await must(t.tripId, t.admin.token, { op: "stop.add", id: jaipur, place: { name: "Jaipur" }, afterStopId: delhi.id });
    await must(t.tripId, t.admin.token, { op: "stop.add", id: pushkar, place: { name: "Pushkar" }, afterStopId: jaipur, modeIn: "car", modeOut: "bus" });
    await must(t.tripId, j.data.token, { op: "stop.add", id: rid("s"), place: { name: "Ajmer" }, afterStopId: jaipur });
    const a = (await snap(t.tripId, t.admin.token)).stops.map((x) => x.name);
    const b = (await snap(t.tripId, j.data.token)).stops.map((x) => x.name);
    assert(JSON.stringify(a) === JSON.stringify(["Delhi", "Jaipur", "Ajmer", "Pushkar", "Udaipur"]), `order ${a}`);
    assert(JSON.stringify(a) === JSON.stringify(b), "different order for different people");
    return `both people see ${a.join(" → ")}`;
  });

  await check("Travel mode changed between two stops: new mode saved and shown for that journey", async () => {
    const t = await newTrip();
    const s0 = await snap(t.tripId, t.admin.token);
    const [delhi, udaipur] = s0.stops;
    const jaipur = rid("s");
    await must(t.tripId, t.admin.token, { op: "stop.add", id: jaipur, place: { name: "Jaipur" }, afterStopId: delhi.id });
    const s1 = await snap(t.tripId, t.admin.token);
    const leg = s1.legs.find((l) => l.fromStopId === jaipur && l.toStopId === udaipur.id)!;
    await must(t.tripId, t.admin.token, { op: "leg.set", fromStopId: jaipur, toStopId: udaipur.id, mode: "flight", version: leg.version });
    const s2 = await snap(t.tripId, t.admin.token);
    const m1 = s2.legs.find((l) => l.fromStopId === jaipur && l.toStopId === udaipur.id)!.mode;
    const m0 = s2.legs.find((l) => l.fromStopId === delhi.id && l.toStopId === jaipur)!.mode;
    assert(m1 === "flight" && m0 === "train", `modes ${m0}/${m1}`);
    return "Jaipur → Udaipur now Flight; Delhi → Jaipur still Train";
  });

  await check("PS Section 9 sample (demo trip): numbers", async () => {
    const d = await call("/api/demo", {});
    assert(d.status === 201, `demo -> ${d.status}`);
    const s = await snap(d.data.tripId, d.data.token);
    const a = analyse(s);
    const nm = (id: string) => s.members.find((m) => m.id === id)!.name;
    const plan = a.settlements.map((x) => `${nm(x.fromId)} pays ${nm(x.toId)} ₹${x.amount / 100}`);
    const neha = a.people.find((p) => nm(p.memberId) === "Neha")!;
    assert(a.total === 1260000 && neha.consumed === 30000, "demo totals wrong");
    return `route ${s.stops.map((x) => x.name).join(" → ")}; total ₹12,600; Neha's share ₹300; ${plan.join("; ")}`;
  });

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed against ${BASE}`);
  process.exit(failed.length ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
