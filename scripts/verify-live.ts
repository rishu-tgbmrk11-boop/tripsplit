/* eslint-disable @typescript-eslint/no-explicit-any -- black-box test script: API responses are loosely typed JSON */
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

  // ---- Section 4 core requirements -------------------------------------------------------

  await check("4.1 Create a trip with name, origin, destination, dates and base currency", async () => {
    const today = utcToDate(new Date(), TZ);
    const r = await call("/api/trips", {
      name: `verify-live currency ${new Date().toISOString()}`,
      origin: { name: "Mumbai" },
      destination: { name: "Goa" },
      startDate: today,
      endDate: addDays(today, 4),
      currency: "USD",
      yourName: "Ishaan",
    });
    assert(r.status === 201, `create -> ${r.status}`);
    const s = await snap(r.data.tripId, r.data.token);
    assert(s.trip.currency === "USD" && s.trip.startDate === today && s.trip.endDate === addDays(today, 4), "trip fields not saved");
    assert(s.stops.map((x) => x.name).join(">") === "Mumbai>Goa", "origin/destination not saved");
    assert(s.me.role === "admin", "creator should be admin");
    const bad = await call("/api/trips", { name: "x", origin: { name: "A" }, destination: { name: "B" }, startDate: today, endDate: addDays(today, -1), yourName: "Z" });
    assert(bad.status === 400, `end before start should be 400, got ${bad.status}`);
    return `Mumbai → Goa, ${today} to ${addDays(today, 4)}, USD, creator is admin; end-before-start refused (400)`;
  });

  await check("4.1 Invite by code or link, join any time, two roles (admin and member)", async () => {
    const t = await newTrip();
    const preview = await call(`/api/join/${t.code}`);
    assert(preview.status === 200, `invite preview -> ${preview.status}`);
    const sloppy = `${t.code.slice(0, 3).toLowerCase()} ${t.code.slice(3).toLowerCase()}`;
    const j = await call(`/api/join/${encodeURIComponent(sloppy)}`, { name: "Riya" });
    assert(j.status === 201, `join with lower-case, spaced code -> ${j.status}`);
    const riya = j.data.token as string;
    const s = await snap(t.tripId, riya);
    assert(s.me.role === "member", "joiner should be a member");
    const deny = await op(t.tripId, riya, { op: "trip.update", version: s.trip.version, name: "Hijacked" });
    const deny2 = await op(t.tripId, riya, { op: "member.update", memberId: t.admin.id, role: "member" });
    assert(deny.status === 403 && deny2.status === 403, `member doing admin things -> ${deny.status}/${deny2.status}`);
    await must(t.tripId, t.admin.token, { op: "trip.rotateInvite" });
    const old = await call(`/api/join/${t.code}`, { name: "Late" });
    assert(old.status === 404, `old code after reset -> ${old.status}`);
    return `preview 200; "${sloppy}" joins as member; member can't edit trip settings or roles (403/403); reset code kills old link (404)`;
  });

  await check("4.1 Changes by one person are visible to others (revision polling)", async () => {
    const t = await newTrip();
    const j = await call(`/api/join/${t.code}`, { name: "Riya" });
    const s0 = await snap(t.tripId, j.data.token);
    const quiet = await call(`/api/trips/${t.tripId}?since=${s0.trip.rev}`, undefined, j.data.token);
    assert(quiet.data?.unchanged === true, "unchanged poll should be cheap");
    const e = exp("Petrol", 250000, t.admin.id, new Date().toISOString());
    await must(t.tripId, t.admin.token, e);
    const next = await call<Snapshot>(`/api/trips/${t.tripId}?since=${s0.trip.rev}`, undefined, j.data.token);
    assert(next.data.trip?.rev > s0.trip.rev && next.data.expenses.some((x) => x.id === e.id), "Riya didn't get Aman's expense");
    return `Riya's poll: "unchanged" until Aman adds an expense, then rev ${s0.trip.rev} → ${next.data.trip.rev} with the new expense`;
  });

  await check("4.2 Stops: add, edit (arrival, departure, stay, notes), reorder, remove; every travel mode", async () => {
    const t = await newTrip();
    const [delhi, udaipur] = (await snap(t.tripId, t.admin.token)).stops;
    const jaipur = rid("s");
    const agra = rid("s");
    await must(t.tripId, t.admin.token, { op: "stop.add", id: jaipur, place: { name: "Jaipur" }, afterStopId: delhi.id });
    await must(t.tripId, t.admin.token, { op: "stop.add", id: agra, place: { name: "Agra" }, afterStopId: jaipur });
    let s = await snap(t.tripId, t.admin.token);
    const jp = s.stops.find((x) => x.id === jaipur)!;
    const arrive = at(t.start, 1, "11:00");
    const depart = at(t.start, 3, "09:00");
    await must(t.tripId, t.admin.token, { op: "stop.update", stopId: jaipur, version: jp.version, arriveAt: arrive, departAt: depart, notes: "Hotel near Hawa Mahal" });
    await must(t.tripId, t.admin.token, { op: "stop.move", stopId: agra, afterStopId: delhi.id }); // Agra before Jaipur
    s = await snap(t.tripId, t.admin.token);
    const order1 = s.stops.map((x) => x.name).join(" → ");
    assert(order1 === "Delhi → Agra → Jaipur → Udaipur", `reorder: ${order1}`);
    const jp2 = s.stops.find((x) => x.id === jaipur)!;
    assert(jp2.notes === "Hotel near Hawa Mahal" && new Date(jp2.arriveAt!).getTime() === new Date(arrive).getTime() && jp2.departAt, "stop details not saved");
    const modes = ["car", "bus", "train", "flight", "bike", "walk"];
    const legs = [
      [delhi.id, agra],
      [agra, jaipur],
      [jaipur, udaipur.id],
    ];
    for (const [i, m] of modes.entries()) {
      const [from, to] = legs[i % 3];
      // A journey created by a move has no row until someone picks a mode (the UI shows the default).
      const cur = (await snap(t.tripId, t.admin.token)).legs.find((l) => l.fromStopId === from && l.toStopId === to);
      await must(t.tripId, t.admin.token, { op: "leg.set", fromStopId: from, toStopId: to, mode: m, version: cur?.version });
      const saved = (await snap(t.tripId, t.admin.token)).legs.find((l) => l.fromStopId === from && l.toStopId === to)?.mode;
      assert(saved === m, `mode ${m} not saved (got ${saved})`);
    }
    await must(t.tripId, t.admin.token, { op: "stop.delete", stopId: agra });
    s = await snap(t.tripId, t.admin.token);
    const order2 = s.stops.map((x) => x.name).join(" → ");
    assert(order2 === "Delhi → Jaipur → Udaipur", `after remove: ${order2}`);
    const stayH = (new Date(depart).getTime() - new Date(arrive).getTime()) / 3600000;
    return `reordered to ${order1}; Jaipur in/out saved (${stayH} h stay) with notes; all 6 modes accepted; Agra removed → ${order2}`;
  });

  await check("4.3 Expense fields, exact amounts, and fixed costs with the people who pay", async () => {
    const t = await newTrip();
    const ids = [t.admin.id];
    for (const nm of ["Riya", "Karan"]) ids.push((await must(t.tripId, t.admin.token, { op: "member.add", name: nm })).result.memberId);
    const exact = exp("Shopping at Johari Bazaar", 300000, ids[1], at(t.start, 2, "17:00"), {
      category: "shopping",
      splitType: "exact",
      participantMode: "some",
      exactShares: { [ids[0]]: 50000, [ids[1]]: 200000, [ids[2]]: 50000 },
    });
    await must(t.tripId, t.admin.token, exact);
    const wrong = await op(t.tripId, t.admin.token, { ...exact, id: rid("e"), exactShares: { [ids[0]]: 100000 } });
    assert(wrong.status === 400, `exact amounts not adding up should be 400, got ${wrong.status}`);
    const hotel = exp("Hotel booking (prepaid)", 900000, ids[0], at(t.start, -10, "10:00"), {
      category: "stay",
      isPlanned: true,
      participantMode: "some",
      participants: [ids[0], ids[1]],
    });
    await must(t.tripId, t.admin.token, hotel);
    const s = await snap(t.tripId, t.admin.token);
    const e = s.expenses.find((x) => x.id === exact.id)!;
    const sh = shares(s, exact.id);
    const h = shares(s, hotel.id);
    assert(e.category === "shopping" && e.paidBy === ids[1] && sh.get(ids[1]) === 200000 && sh.get(ids[2]) === 50000, "exact split wrong");
    assert(s.expenses.find((x) => x.id === hotel.id)!.isPlanned && h.get(ids[0]) === 450000 && (h.get(ids[2]) ?? 0) === 0, "fixed cost wrong");
    return "exact ₹500/₹2,000/₹500 saved with category, payer and date; mismatched exact amounts refused (400); prepaid hotel booked 10 days early split only between the 2 named people";
  });

  await check("4.4 / 4.5 Live balances, then close the trip: analysis and minimised settlement", async () => {
    const t = await newTrip();
    const ids = [t.admin.id];
    for (const nm of ["Riya", "Karan"]) ids.push((await must(t.tripId, t.admin.token, { op: "member.add", name: nm })).result.memberId);
    await must(t.tripId, t.admin.token, exp("Hotel", 600000, ids[0], at(t.start, 1), { category: "stay" }));
    await must(t.tripId, t.admin.token, exp("Dinner", 150000, ids[1], at(t.start, 2), { category: "food" }));
    await must(t.tripId, t.admin.token, exp("Cab", 90000, ids[2], at(t.start, 3), { category: "transport" }));
    const mid = analyse(await snap(t.tripId, t.admin.token));
    assert(mid.people.reduce((x, p) => x + p.net, 0) === 0, "balances must sum to zero");
    await must(t.tripId, t.admin.token, { op: "trip.close" });
    const s = await snap(t.tripId, t.admin.token);
    assert(s.trip.status === "closed", "not closed");
    const blocked = await op(t.tripId, t.admin.token, exp("Late snack", 1000, ids[0], new Date().toISOString()));
    assert(blocked.status === 409, `closed trip should refuse new expenses, got ${blocked.status}`);
    const a = analyse(s);
    assert(a.total === 840000 && a.byCategory.length === 3 && a.byDay.filter((d) => d.total > 0).length === 3, "analysis wrong");
    assert(a.settlements.length <= 2, `expected at most 2 payments, got ${a.settlements.length}`);
    for (const x of a.settlements) await must(t.tripId, t.admin.token, { op: "transfer.add", id: rid("t"), fromId: x.fromId, toId: x.toId, amount: x.amount, method: "upi" });
    const after = analyse(await snap(t.tripId, t.admin.token));
    assert(after.people.every((p) => p.net === 0) && after.settlements.length === 0, "payments didn't settle everyone");
    const nm = (id: string) => s.members.find((m) => m.id === id)!.name;
    return `total ₹8,400, 3 categories, 3 days; paid vs consumed per person; plan: ${a.settlements.map((x) => `${nm(x.fromId)} → ${nm(x.toId)} ₹${x.amount / 100}`).join(", ")}; closed trip refuses new expenses (409) but records payments; everyone at 0 afterwards`;
  });

  await check("Settle-up: only the payer or the receiver can record or undo a payment, and other phones see it", async () => {
    const t = await newTrip();
    const riya = await call(`/api/join/${t.code}`, { name: "Riya" });
    const karan = await call(`/api/join/${t.code}`, { name: "Karan" });
    const R = { id: riya.data.memberId as string, token: riya.data.token as string };
    const K = { id: karan.data.memberId as string, token: karan.data.token as string };
    // Karan pays a ₹1,000 cab for Riya and himself, so Riya owes Karan ₹500. Aman (admin) is not in it.
    await must(t.tripId, K.token, exp("Cab", 100000, K.id, new Date().toISOString(), { participantMode: "some", participants: [R.id, K.id] }));
    const pay = () => ({ op: "transfer.add", id: rid("t"), fromId: R.id, toId: K.id, amount: 50000, method: "upi" });
    const byAdmin = await op(t.tripId, t.admin.token, pay());
    assert(byAdmin.status === 403, `admin recording someone else's payment -> ${byAdmin.status}`);
    const before = await snap(t.tripId, t.admin.token);
    assert(before.transfers.length === 0, "a refused payment was saved");
    const rev0 = before.trip.rev;
    const p = pay();
    await must(t.tripId, R.token, p); // the payer: "I paid"
    const seen = await call<Snapshot>(`/api/trips/${t.tripId}?since=${rev0}`, undefined, t.admin.token);
    assert(seen.data.transfers?.some((x) => x.id === p.id), "Aman's next poll didn't show Riya's payment");
    const undoByAdmin = await op(t.tripId, t.admin.token, { op: "transfer.delete", transferId: p.id });
    assert(undoByAdmin.status === 403, `admin undoing someone else's payment -> ${undoByAdmin.status}`);
    await must(t.tripId, K.token, { op: "transfer.delete", transferId: p.id }); // the receiver can undo it
    await must(t.tripId, K.token, pay()); // the receiver: "I got it"
    const end = analyse(await snap(t.tripId, R.token));
    assert(end.people.every((x) => x.net === 0), "balances not zero after the receiver recorded it");
    return `admin outside the payment: record 403, undo 403, nothing saved; Riya (payer) records it and Aman's next poll shows it (rev ${rev0} → ${seen.data.trip.rev}); Karan (receiver) can undo it and record it; everyone at 0`;
  });

  await check("Real-time sync: another phone is told about a change the moment it is saved", async () => {
    const t = await newTrip();
    const j = await call(`/api/join/${t.code}`, { name: "Riya" });
    const ctrl = new AbortController();
    const res = await fetch(`${BASE}/api/trips/${t.tripId}/events`, { headers: { authorization: `Bearer ${j.data.token}` }, signal: ctrl.signal });
    assert(res.ok && res.headers.get("content-type")?.startsWith("text/event-stream"), `events -> ${res.status} ${res.headers.get("content-type")}`);
    const noAuth = await fetch(`${BASE}/api/trips/${t.tripId}/events`);
    assert(noAuth.status === 401, `events without a token -> ${noAuth.status}`);
    const reader = res.body!.getReader();
    const dec = new TextDecoder();
    let buf = "";
    const nextRev = async (ms: number) => {
      const until = Date.now() + ms;
      while (Date.now() < until) {
        const m = buf.match(/event: rev\ndata: (\d+)\n\n/);
        if (m) {
          buf = buf.slice(m.index! + m[0].length);
          return Number(m[1]);
        }
        const r = await Promise.race([reader.read(), new Promise<null>((ok) => setTimeout(() => ok(null), until - Date.now()))]);
        if (!r || r.done) break;
        buf += dec.decode(r.value, { stream: true });
      }
      throw new Error(`no rev event within ${ms} ms`);
    };
    try {
      const first = await nextRev(5000);
      const times: number[] = [];
      for (let i = 0; i < 3; i++) {
        const e = exp(`Chai ${i + 1}`, 6000, t.admin.id, new Date().toISOString());
        const sent = Date.now();
        await must(t.tripId, t.admin.token, e);
        const rev = await nextRev(5000);
        times.push(Date.now() - sent);
        assert(rev === first + i + 1, `expected rev ${first + i + 1}, got ${rev}`);
      }
      const worst = Math.max(...times);
      assert(worst < 2500, `slowest push took ${worst} ms`);
      return `Riya's open stream got each of Aman's 3 changes ${times.map((x) => `${x} ms`).join(", ")} after he sent it (round trip from this machine, save included); no token -> 401`;
    } finally {
      ctrl.abort();
    }
  });

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed against ${BASE}`);
  process.exit(failed.length ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
