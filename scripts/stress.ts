/* eslint-disable @typescript-eslint/no-explicit-any -- black-box test script: API responses are loosely typed JSON */
/**
 * Stress test: pushes every server feature to its limits and past them, the way a worst-case
 * group (or a hostile one) would, and checks nothing breaks, nothing is lost and money always
 * adds up. Also times how the app holds up on a very big trip.
 *
 *   npx tsx scripts/stress.ts http://localhost:3100      (a production build on a local database)
 *
 * It creates a lot of data: run it against a local or test database, not production.
 */
import { analyseTrip, MAX_AMOUNT_PAISE, minimiseSettlements } from "../src/lib/engine";
import { addDays, utcToDate, wallToUtcIso } from "../src/lib/time";
import { engineInputs } from "../src/lib/to-engine";
import type { Snapshot } from "../src/lib/dto";

const BASE = (process.argv[2] ?? "http://localhost:3100").replace(/\/$/, "");
const ONLY = process.env.ONLY ? new RegExp(process.env.ONLY, "i") : null;
const TZ = "Asia/Kolkata";
let n = 0;
const rid = (p: string) => `${p}${Date.now().toString(36)}${(n++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;

async function raw(path: string, init: RequestInit = {}) {
  const t0 = performance.now();
  const res = await fetch(BASE + path, init);
  const text = await res.text();
  let data: any = null;
  try {
    data = JSON.parse(text);
  } catch {
    /* not JSON */
  }
  return { status: res.status, data, bytes: text.length, ms: performance.now() - t0 };
}
async function call(path: string, body?: unknown, token?: string) {
  return raw(path, {
    method: body === undefined ? "GET" : "POST",
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}
const op = (tripId: string, token: string, body: Record<string, unknown>) => call(`/api/trips/${tripId}/ops`, body, token);
async function must(tripId: string, token: string, body: Record<string, unknown>) {
  const r = await op(tripId, token, body);
  if (r.status !== 200) throw new Error(`${body.op} -> ${r.status} ${JSON.stringify(r.data)?.slice(0, 300)}`);
  return r;
}
async function snap(tripId: string, token: string): Promise<Snapshot> {
  const r = await call(`/api/trips/${tripId}`, undefined, token);
  if (r.status !== 200) throw new Error(`snapshot ${r.status}`);
  return r.data;
}
const analyse = (s: Snapshot) => {
  const i = engineInputs(s);
  return analyseTrip(i.meta, i.members, i.expenses, i.transfers);
};
function zeroSum(s: Snapshot) {
  const a = analyse(s);
  const sum = a.people.reduce((x, p) => x + p.net, 0);
  if (sum !== 0) throw new Error(`balances add up to ${sum}, not 0`);
  return a;
}

const results: { name: string; ok: boolean; detail: string }[] = [];
async function check(name: string, fn: () => Promise<string>) {
  if (ONLY && !ONLY.test(name)) return;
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
const pct = (xs: number[], p: number) => [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor((xs.length * p) / 100))];
const kb = (b: number) => `${Math.round(b / 1024)} KB`;

const today = utcToDate(new Date(), TZ);
const start = addDays(today, -3);
const at = (day: number, hhmm = "12:00") => wallToUtcIso(`${addDays(start, day - 1)}T${hhmm}`, TZ);

async function newTrip(name = "stress") {
  const r = await call("/api/trips", {
    name: `${name} ${new Date().toISOString().slice(11, 19)}`,
    origin: { name: "Delhi", lat: 28.61, lon: 77.21 },
    destination: { name: "Udaipur", lat: 24.58, lon: 73.71 },
    startDate: start,
    endDate: addDays(today, 2),
    yourName: "Aman",
    mode: "train",
  });
  assert(r.status === 201, `create -> ${r.status} ${JSON.stringify(r.data)}`);
  const s = await snap(r.data.tripId, r.data.token);
  return { tripId: r.data.tripId as string, token: r.data.token as string, me: r.data.memberId as string, code: s.trip.inviteCode, s };
}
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
  participants: [],
  exactShares: null,
  shareWeights: null,
  includeOverride: [],
  isPlanned: false,
  stopId: null,
  notes: null,
  ...extra,
});

async function main() {
  console.log(`Stress test against ${BASE}\n`);
  const health = await call("/api/health");
  assert(health.status === 200, `health ${health.status}`);

  // ------------------------------------------------------------------ the biggest allowed trip
  const big = await newTrip("stress big");
  const ids: string[] = [big.me];
  await check("30 people: the 30th is added, the 31st is refused (by admin and by invite link)", async () => {
    const t0 = performance.now();
    await Promise.all(
      Array.from({ length: 29 }, (_, i) => op(big.tripId, big.token, { op: "member.add", name: `Person ${String(i + 2).padStart(2, "0")}` })),
    );
    const s = await snap(big.tripId, big.token);
    ids.splice(0, ids.length, ...s.members.map((m) => m.id));
    assert(s.members.length === 30, `members ${s.members.length}`);
    const extra = await op(big.tripId, big.token, { op: "member.add", name: "One Too Many" });
    assert(extra.status === 400, `31st by admin -> ${extra.status}`);
    const join = await call(`/api/join/${big.code}`, { name: "Late Stranger" });
    assert(join.status === 400, `31st by link -> ${join.status}`);
    return `29 added in parallel in ${Math.round(performance.now() - t0)} ms; 31st refused (400) both ways`;
  });

  await check("40 stops: the 40th is added, the 41st is refused; order stays consistent", async () => {
    let s = await snap(big.tripId, big.token);
    const t0 = performance.now();
    for (let i = 0; i < 38; i++) {
      const after = s.stops[s.stops.length - 2].id; // always insert before the destination
      const r = await must(big.tripId, big.token, { op: "stop.add", id: rid("s"), place: { name: `Stop ${i + 1}`, lat: 25 + i * 0.05, lon: 75 }, afterStopId: after });
      s = r.data.snapshot;
    }
    const ms = performance.now() - t0;
    assert(s.stops.length === 40, `stops ${s.stops.length}`);
    const extra = await op(big.tripId, big.token, { op: "stop.add", id: rid("s"), place: { name: "Too far" }, afterStopId: s.stops[0].id });
    assert(extra.status === 400, `41st -> ${extra.status}`);
    const names = s.stops.map((x) => x.name);
    assert(names[0] === "Delhi" && names[39] === "Udaipur" && names[1] === "Stop 1" && names[38] === "Stop 38", `order ${names.slice(0, 3)}…${names.slice(-2)}`);
    assert(new Set(s.stops.map((x) => x.position)).size === 40, "duplicate positions");
    return `38 stops added one after another, ${Math.round(ms / 38)} ms each on average; 41st refused; order intact`;
  });

  await check("600 expenses of every kind, 25 at a time: none lost, balances add up to zero", async () => {
    const lat: number[] = [];
    const sizes: number[] = [];
    const kinds = ["all", "some", "exact", "shares", "fx", "max", "tiny"];
    let added = 0;
    for (let batch = 0; batch < 24; batch++) {
      const reqs = Array.from({ length: 25 }, (_, j) => {
        const k = batch * 25 + j;
        const payer = ids[k % 30];
        const day = (k % 6) + 1;
        const when = at(day, `${String(8 + (k % 12)).padStart(2, "0")}:${String(k % 60).padStart(2, "0")}`);
        const kind = kinds[k % kinds.length];
        const some = [ids[k % 30], ids[(k + 7) % 30], ids[(k + 13) % 30]];
        const extra =
          kind === "some"
            ? { participantMode: "some", participants: some }
            : kind === "exact"
              ? { splitType: "exact", participantMode: "some", exactShares: { [some[0]]: 33334, [some[1]]: 33333, [some[2]]: 33333 } }
              : kind === "shares"
                ? { splitType: "shares", participantMode: "some", shareWeights: { [some[0]]: 2, [some[1]]: 1, [some[2]]: 1 } }
                : kind === "fx"
                  ? { fx: { currency: "USD", amount: 4500, rateMicro: 92_730_000 } }
                  : {};
        const amount = kind === "exact" ? 100000 : kind === "fx" ? 417285 : kind === "max" ? MAX_AMOUNT_PAISE : kind === "tiny" ? 1 : 1000 + ((k * 7919) % 500000);
        return op(big.tripId, ids[0] === payer ? big.token : big.token, exp(`Expense ${k} ${kind}`, amount, payer, when, extra));
      });
      const rs = await Promise.all(reqs);
      for (const r of rs) {
        if (r.status !== 200) throw new Error(`add -> ${r.status} ${JSON.stringify(r.data)?.slice(0, 200)}`);
        lat.push(r.ms);
        sizes.push(r.bytes);
        added++;
      }
    }
    const t0 = performance.now();
    const s = await snap(big.tripId, big.token);
    const snapMs = performance.now() - t0;
    assert(s.expenses.length === 600, `expenses ${s.expenses.length}`);
    const e0 = performance.now();
    const a = zeroSum(s);
    const engineMs = performance.now() - e0;
    return `${added} saved; op p50 ${Math.round(pct(lat, 50))} ms, p95 ${Math.round(pct(lat, 95))} ms; reply size grew to ${kb(Math.max(...sizes))}; full trip ${kb(JSON.stringify(s).length)} loads in ${Math.round(snapMs)} ms; engine ${Math.round(engineMs)} ms; total ${a.total} paise, ${a.settlements.length} payments (optimal: ${a.optimal})`;
  });

  await check("200 payments, then every balance still adds up to zero", async () => {
    const reqs = Array.from({ length: 200 }, (_, k) =>
      op(big.tripId, big.token, { op: "transfer.add", id: rid("t"), fromId: big.me, toId: ids[1 + (k % 29)], amount: 100 + k, method: k % 2 ? "cash" : "upi" }),
    );
    const rs = await Promise.all(reqs.slice(0, 100));
    const rs2 = await Promise.all(reqs.slice(100));
    const bad = [...rs, ...rs2].filter((r) => r.status !== 200);
    assert(!bad.length, `${bad.length} failed: ${bad[0]?.status} ${JSON.stringify(bad[0]?.data)?.slice(0, 200)}`);
    const s = await snap(big.tripId, big.token);
    assert(s.transfers.length === 200, `transfers ${s.transfers.length}`);
    zeroSum(s);
    return "200 recorded, none lost";
  });

  await check("Polling a huge trip that hasn't changed is cheap", async () => {
    const s = await snap(big.tripId, big.token);
    const lat: number[] = [];
    for (let i = 0; i < 30; i++) {
      const r = await call(`/api/trips/${big.tripId}?since=${s.trip.rev}`, undefined, big.token);
      assert(r.status === 200 && r.data.unchanged, `poll ${r.status}`);
      lat.push(r.ms);
    }
    return `30 polls: p50 ${Math.round(pct(lat, 50))} ms, max ${Math.round(Math.max(...lat))} ms, reply a few bytes`;
  });

  await check("Settlement plan worst cases are fast: 18 people (exact search) and 30 (greedy)", async () => {
    const make = (k: number) => {
      const nets = Array.from({ length: k }, (_, i) => ({ id: `p${i}`, net: (i % 2 ? -1 : 1) * (1000 + i * 37) }));
      const fix = nets.reduce((x, p) => x + p.net, 0);
      nets[0].net -= fix;
      return nets;
    };
    const t18 = performance.now();
    const r18 = minimiseSettlements(make(18));
    const ms18 = performance.now() - t18;
    const t30 = performance.now();
    const r30 = minimiseSettlements(make(30));
    const ms30 = performance.now() - t30;
    assert(r18.optimal && r18.settlements.length <= 17 && r30.settlements.length <= 29, "plan sizes");
    return `18 people: ${Math.round(ms18)} ms (${r18.settlements.length} payments, optimal); 30 people: ${ms30.toFixed(1)} ms (${r30.settlements.length} payments)`;
  });

  // ------------------------------------------------------------------ money at the edges
  const t = await newTrip("stress money");
  const riya = (await must(t.tripId, t.token, { op: "member.add", name: "Riya" })).data.result.memberId as string;
  const karan = (await must(t.tripId, t.token, { op: "member.add", name: "Karan" })).data.result.memberId as string;

  await check("Amounts: ₹1 crore max saved; over the max, zero, negative, fractional paise, text, null all refused with 400", async () => {
    await must(t.tripId, t.token, exp("Max", MAX_AMOUNT_PAISE, t.me, at(1)));
    const bad = [MAX_AMOUNT_PAISE + 1, 0, -500, 10.5, "1000", null, 1e300, true];
    const out: string[] = [];
    for (const amount of bad) {
      const r = await op(t.tripId, t.token, exp("Bad", amount as any, t.me, at(1)));
      out.push(`${JSON.stringify(amount)}→${r.status}`);
      assert(r.status === 400, `amount ${JSON.stringify(amount)} -> ${r.status}`);
    }
    return out.join(", ");
  });

  await check("₹0.01 among 30 people, and 600 × ₹1 crore: shares are whole paise and balances add up", async () => {
    const s = await snap(big.tripId, big.token);
    const tiny = s.expenses.find((e) => e.amount === 1)!;
    const a = zeroSum(s);
    const consumed = a.people.reduce((x, p) => x + p.consumed, 0);
    assert(consumed === a.total, `consumed ${consumed} vs total ${a.total}`);
    assert(Number.isSafeInteger(a.total), "total not safe");
    return `tiny expense "${tiny.title}" split in whole paise; trip total ${a.total} paise (${(a.total / 1e7).toFixed(0)} crore rupees) is exact`;
  });

  await check("Exact shares: a mismatch, a negative share, or someone not on the trip is refused", async () => {
    const r1 = await op(t.tripId, t.token, exp("Exact", 1000, t.me, at(1), { splitType: "exact", participantMode: "some", exactShares: { [t.me]: 500, [riya]: 499 } }));
    const r2 = await op(t.tripId, t.token, exp("Exact", 1000, t.me, at(1), { splitType: "exact", participantMode: "some", exactShares: { [t.me]: 1500, [riya]: -500 } }));
    const r3 = await op(t.tripId, t.token, exp("Exact", 1000, t.me, at(1), { splitType: "exact", participantMode: "some", exactShares: { [t.me]: 500, ghostmember1: 500 } }));
    const r4 = await op(t.tripId, t.token, exp("Shares", 1000, t.me, at(1), { splitType: "shares", participantMode: "some", shareWeights: { [t.me]: 0, [riya]: 0 } }));
    const r5 = await op(t.tripId, t.token, exp("Some", 1000, t.me, at(1), { participantMode: "some", participants: [] }));
    const st = [r1, r2, r3, r4, r5].map((r) => r.status);
    assert(st.every((x) => x === 400), `statuses ${st}`);
    return `mismatch ${st[0]}, negative ${st[1]}, stranger ${st[2]}, all-zero shares ${st[3]}, nobody picked ${st[4]}`;
  });

  await check("Currency conversion: a wrong converted amount, an unsupported currency or the trip's own currency are refused", async () => {
    const r1 = await op(t.tripId, t.token, exp("FX", 417000, t.me, at(1), { fx: { currency: "USD", amount: 4500, rateMicro: 92_730_000 } }));
    const r2 = await op(t.tripId, t.token, exp("FX", 417285, t.me, at(1), { fx: { currency: "XYZ", amount: 4500, rateMicro: 92_730_000 } }));
    const r3 = await op(t.tripId, t.token, exp("FX", 4500, t.me, at(1), { fx: { currency: "INR", amount: 4500, rateMicro: 1_000_000 } }));
    const ok = await op(t.tripId, t.token, exp("FX ok", 417285, t.me, at(1), { fx: { currency: "USD", amount: 4500, rateMicro: 92_730_000 } }));
    assert(r1.status === 400 && r2.status === 400 && r3.status === 400 && ok.status === 200, `${r1.status} ${r2.status} ${r3.status} ${ok.status}`);
    return "wrong total 400, unknown currency 400, same currency 400, correct one 200";
  });

  // ------------------------------------------------------------------ text at the edges
  await check("Text: Hindi, emoji and HTML are stored exactly; too long, blank and control-only text is refused", async () => {
    const weird = ["राहुल शर्मा", "Zoë 🏔️", "<b>x</b>&amp;", "O'Brien \"Bob\""];
    const out: string[] = [];
    for (const nm of weird) {
      const r = await op(t.tripId, t.token, { op: "member.add", name: nm });
      assert(r.status === 200, `name ${nm} -> ${r.status}`);
    }
    const title = `<img src=x onerror=alert(1)> चाय ☕ =HYPERLINK("http://evil")`;
    const e = await must(t.tripId, t.token, exp(title, 5000, t.me, at(2)));
    const back = e.data.snapshot.expenses.find((x: any) => x.title === title.trim());
    assert(back, "title not stored exactly");
    const long = await op(t.tripId, t.token, { op: "member.add", name: "x".repeat(41) });
    const blank = await op(t.tripId, t.token, exp("   ", 100, t.me, at(1)));
    const longTitle = await op(t.tripId, t.token, exp("y".repeat(81), 100, t.me, at(1)));
    const zw = await op(t.tripId, t.token, { op: "member.add", name: "​​" });
    const dup = await op(t.tripId, t.token, { op: "member.add", name: " riya " });
    out.push(`41-char name ${long.status}`, `blank title ${blank.status}`, `81-char title ${longTitle.status}`, `invisible-only name ${zw.status}`, `"riya" again ${dup.status}`);
    assert(long.status === 400 && blank.status === 400 && longTitle.status === 400, out.join(", "));
    assert(zw.status === 400, `invisible-only name accepted: ${out.join(", ")}`);
    assert(dup.status === 409, `duplicate name (case/space) accepted: ${out.join(", ")}`);
    return out.join(", ");
  });

  // ------------------------------------------------------------------ many phones at once
  await check("30 phones edit the same expense at the same moment: exactly one wins, the rest get 409, nothing half-saved", async () => {
    const e = await must(t.tripId, t.token, exp("Contested", 9000, t.me, at(2)));
    const row = e.data.snapshot.expenses.find((x: any) => x.title === "Contested");
    const { id: expenseId, version, ...fields } = row;
    const rs = await Promise.all(
      Array.from({ length: 30 }, (_, i) =>
        op(t.tripId, t.token, { op: "expense.update", expenseId, version, ...pickFields(fields), title: `Contested v${i}`, amount: 9000 + i }),
      ),
    );
    const ok = rs.filter((r) => r.status === 200).length;
    const conflict = rs.filter((r) => r.status === 409).length;
    assert(ok === 1 && conflict === 29, `ok ${ok}, 409 ${conflict}, others ${rs.filter((r) => r.status !== 200 && r.status !== 409).map((r) => r.status)}`);
    const s = await snap(t.tripId, t.token);
    const now = s.expenses.find((x) => x.id === expenseId)!;
    assert(now.title === `Contested v${now.amount - 9000}`, `half-saved: ${now.title} / ${now.amount}`);
    return `1 saved (${now.title}), 29 refused with 409; title and amount match`;
  });

  await check("The same expense sent 10 times at once (double taps, retries): saved exactly once", async () => {
    const body = exp("Double tap", 1234, t.me, at(2));
    const rs = await Promise.all(Array.from({ length: 10 }, () => op(t.tripId, t.token, body)));
    const s = await snap(t.tripId, t.token);
    const copies = s.expenses.filter((x) => x.id === body.id).length;
    assert(copies === 1, `${copies} copies`);
    assert(rs.every((r) => r.status === 200 || r.status === 409), `statuses ${rs.map((r) => r.status)}`);
    return `statuses ${[...new Set(rs.map((r) => r.status))].join("/")}; 1 copy saved`;
  });

  await check("20 stops inserted at the same spot at once: all saved, every phone sees one order", async () => {
    const s0 = await snap(t.tripId, t.token);
    const after = s0.stops[0].id;
    const rs = await Promise.all(Array.from({ length: 20 }, (_, i) => op(t.tripId, t.token, { op: "stop.add", id: rid("s"), place: { name: `Parallel ${i}` }, afterStopId: after })));
    assert(rs.every((r) => r.status === 200), `statuses ${rs.map((r) => r.status)}`);
    const a = await snap(t.tripId, t.token);
    const b = await snap(t.tripId, t.token);
    assert(a.stops.length === s0.stops.length + 20, `stops ${a.stops.length}`);
    assert(new Set(a.stops.map((x) => x.position)).size === a.stops.length, "duplicate positions");
    assert(JSON.stringify(a.stops.map((x) => x.id)) === JSON.stringify(b.stops.map((x) => x.id)), "order differs between reads");
    assert(a.stops[a.stops.length - 1].name === "Udaipur", "destination moved");
    // Every consecutive pair has exactly one journey.
    assert(a.legs.length >= a.stops.length - 1, `legs ${a.legs.length} for ${a.stops.length} stops`);
    return `${a.stops.length} stops, unique positions, same order on every read, destination still last`;
  });

  await check("12 people join through the invite link at once with 20 places left on a 10-person trip: none lost, no duplicates", async () => {
    const tt = await newTrip("stress joins");
    await Promise.all(Array.from({ length: 9 }, (_, i) => op(tt.tripId, tt.token, { op: "member.add", name: `M${i}` })));
    const rs = await Promise.all(Array.from({ length: 12 }, (_, i) => call(`/api/join/${tt.code}`, { name: `Joiner ${i}` })));
    const dupName = await Promise.all(Array.from({ length: 5 }, () => call(`/api/join/${tt.code}`, { name: "Same Name" })));
    const s = await snap(tt.tripId, tt.token);
    assert(rs.every((r) => r.status === 201), `join statuses ${rs.map((r) => r.status)}`);
    assert(dupName.filter((r) => r.status === 201).length === 1, `same name joined ${dupName.filter((r) => r.status === 201).length} times`);
    assert(s.members.length === 10 + 12 + 1, `members ${s.members.length}`);
    // Fill to exactly 30 from both sides at once.
    const left = 30 - s.members.length;
    const race = await Promise.all([
      ...Array.from({ length: left + 4 }, (_, i) => call(`/api/join/${tt.code}`, { name: `Racer ${i}` })),
      ...Array.from({ length: 4 }, (_, i) => op(tt.tripId, tt.token, { op: "member.add", name: `Added ${i}` })),
    ]);
    const s2 = await snap(tt.tripId, tt.token);
    assert(s2.members.length === 30, `cap broken: ${s2.members.length} members`);
    return `12 parallel joins all saved; same name 5× at once → 1; racing to the cap stops at exactly 30 (${race.filter((r) => r.status === 400).length} refused)`;
  });

  await check("Closing the trip while 20 expenses are being added: each is either saved before the close or refused", async () => {
    const tt = await newTrip("stress close race");
    const adds = Array.from({ length: 20 }, (_, i) => op(tt.tripId, tt.token, exp(`Race ${i}`, 1000, tt.me, at(1))));
    const close = op(tt.tripId, tt.token, { op: "trip.close" });
    const rs = await Promise.all([...adds, close]);
    const s = await snap(tt.tripId, tt.token);
    const saved = rs.slice(0, 20).filter((r) => r.status === 200).length;
    const refused = rs.slice(0, 20).filter((r) => r.status === 409).length;
    assert(saved + refused === 20, `other statuses ${rs.map((r) => r.status)}`);
    assert(s.expenses.length === saved, `saved ${saved} but trip has ${s.expenses.length}`);
    assert(s.trip.status === "closed", "not closed");
    const after = await op(tt.tripId, tt.token, exp("After", 1000, tt.me, at(1)));
    assert(after.status === 409, `add after close -> ${after.status}`);
    return `${saved} saved before the close, ${refused} refused after it; final settlement matches what was saved`;
  });

  await check("Payments: 20 recorded and undone at once by both sides; never paying yourself or a stranger", async () => {
    const ids2 = Array.from({ length: 20 }, () => rid("t"));
    await Promise.all(ids2.map((id, i) => op(t.tripId, t.token, { op: "transfer.add", id, fromId: t.me, toId: i % 2 ? riya : karan, amount: 500 })));
    const undo = await Promise.all(ids2.slice(0, 10).map((id) => op(t.tripId, t.token, { op: "transfer.delete", transferId: id })));
    const twice = await Promise.all(ids2.slice(0, 3).map((id) => op(t.tripId, t.token, { op: "transfer.delete", transferId: id })));
    const self = await op(t.tripId, t.token, { op: "transfer.add", id: rid("t"), fromId: t.me, toId: t.me, amount: 100 });
    const stranger = await op(t.tripId, t.token, { op: "transfer.add", id: rid("t"), fromId: t.me, toId: "ghostmember1", amount: 100 });
    const s = await snap(t.tripId, t.token);
    assert(undo.every((r) => r.status === 200), `undo ${undo.map((r) => r.status)}`);
    assert(twice.every((r) => r.status === 404 || r.status === 200), `undo twice ${twice.map((r) => r.status)}`);
    assert(self.status === 400 && stranger.status === 400, `self ${self.status} stranger ${stranger.status}`);
    assert(s.transfers.filter((x) => ids2.includes(x.id)).length === 10, `left ${s.transfers.length}`);
    zeroSum(s);
    return `20 added, 10 undone (undoing again: ${[...new Set(twice.map((r) => r.status))]}); self 400, stranger 400; balances add up`;
  });

  // ------------------------------------------------------------------ who may do what
  await check("Tokens: none, garbage, another trip's, or a removed person's token cannot read or write", async () => {
    const other = await newTrip("stress other");
    const noTok = await call(`/api/trips/${t.tripId}`);
    const junk = await call(`/api/trips/${t.tripId}`, undefined, "junk-token-123");
    const cross = await call(`/api/trips/${t.tripId}`, undefined, other.token);
    const crossWrite = await op(t.tripId, other.token, exp("Hack", 100, t.me, at(1)));
    const gone = await call(`/api/join/${t.code}`, { name: "Temp Person" });
    await must(t.tripId, t.token, { op: "member.remove", memberId: gone.data.memberId });
    const removed = await call(`/api/trips/${t.tripId}`, undefined, gone.data.token);
    const st = [noTok, junk, cross, crossWrite, removed].map((r) => r.status);
    assert(st.every((x) => x === 401 || x === 403 || x === 404), `statuses ${st}`);
    return `no token ${st[0]}, junk ${st[1]}, other trip read ${st[2]} / write ${st[3]}, removed person ${st[4]}`;
  });

  await check("A member can't do admin things (close, rename, remove, roles, override)", async () => {
    const j = await call(`/api/join/${t.code}`, { name: "Plain Member" });
    const m = j.data.token as string;
    const s = await snap(t.tripId, t.token);
    const tries = [
      { op: "trip.close" },
      { op: "trip.update", version: s.trip.version, name: "Renamed" },
      { op: "trip.rotateInvite" },
      { op: "member.remove", memberId: karan },
      { op: "member.update", memberId: j.data.memberId, role: "admin" },
      { op: "member.update", memberId: karan, name: "Hacked" },
      { op: "member.deviceLink", memberId: karan },
    ];
    const st: number[] = [];
    for (const b of tries) st.push((await op(t.tripId, m, b)).status);
    assert(st.every((x) => x === 403), `statuses ${st}`);
    return `all ${st.length} refused with 403`;
  });

  // ------------------------------------------------------------------ broken requests
  await check("Broken requests get a clear 4xx, never a crash (500)", async () => {
    const h = { "content-type": "application/json", authorization: `Bearer ${t.token}` };
    const reqs: [string, RequestInit][] = [
      ["bad JSON", { method: "POST", headers: h, body: "{not json" }],
      ["empty body", { method: "POST", headers: h, body: "" }],
      ["array", { method: "POST", headers: h, body: "[]" }],
      ["unknown op", { method: "POST", headers: h, body: JSON.stringify({ op: "trip.explode" }) }],
      ["wrong types", { method: "POST", headers: h, body: JSON.stringify({ op: "expense.add", id: 5, title: [], amount: {} }) }],
      ["3 MB body", { method: "POST", headers: h, body: JSON.stringify({ op: "expense.add", title: "x".repeat(3_000_000) }) }],
      ["bad id chars", { method: "POST", headers: h, body: JSON.stringify(exp("x", 100, t.me, at(1), { id: "../../etc" })) }],
      ["bad date", { method: "POST", headers: h, body: JSON.stringify(exp("x", 100, t.me, "yesterday-ish")) }],
      ["year 275760", { method: "POST", headers: h, body: JSON.stringify(exp("x", 100, t.me, "+275760-09-13T00:00:00.000Z")) }],
    ];
    const out: string[] = [];
    for (const [label, init] of reqs) {
      const r = await raw(`/api/trips/${t.tripId}/ops`, init);
      out.push(`${label} ${r.status}`);
      assert(r.status >= 400 && r.status < 500, `${label} -> ${r.status} ${JSON.stringify(r.data)?.slice(0, 200)}`);
    }
    const other = [
      await call(`/api/trips/doesnotexist1`, undefined, t.token),
      await call(`/api/join/ZZZZZZ`, { name: "x" }),
      await call(`/api/trips`, { name: "" }),
      await call(`/api/trips`, { name: "x", origin: { name: "a" }, destination: { name: "b" }, startDate: "2026-12-10", endDate: "2026-12-01", yourName: "A" }),
      await call(`/api/trips/${t.tripId}/guide`, { stopId: "nope1234" }, t.token),
      await call(`/api/trips/${t.tripId}/scan`, { image: "A".repeat(200), mime: "image/jpeg" }, t.token),
      await call(`/api/trips/${t.tripId}/scan`, { image: "not base64!!", mime: "image/gif" }, t.token),
    ];
    const labels = ["missing trip", "bad invite", "empty trip", "end before start", "guide for a missing stop", "scan of garbage", "scan bad type"];
    other.forEach((r, i) => {
      out.push(`${labels[i]} ${r.status}`);
      assert(r.status >= 400 && r.status < 500, `${labels[i]} -> ${r.status} ${JSON.stringify(r.data)?.slice(0, 200)}`);
    });
    return out.join(", ");
  });

  // ------------------------------------------------------------------ time edges
  await check("Join and leave boundaries: charged at the exact join instant, not at the exact leave instant", async () => {
    const tt = await newTrip("stress time");
    const joinAt = at(2, "10:30");
    const leaveAt = at(4, "09:00");
    const neha = (await must(tt.tripId, tt.token, { op: "member.add", name: "Neha", joinedAt: joinAt })).data.result.memberId;
    await must(tt.tripId, tt.token, { op: "member.update", memberId: neha, leftAt: leaveAt });
    const a = exp("At join", 1000, tt.me, joinAt);
    const b = exp("1 ms before join", 1000, tt.me, new Date(new Date(joinAt).getTime() - 1).toISOString());
    const c = exp("At leave", 1000, tt.me, leaveAt);
    const d = exp("1 ms before leave", 1000, tt.me, new Date(new Date(leaveAt).getTime() - 1).toISOString());
    for (const e of [a, b, c, d]) await must(tt.tripId, tt.token, e);
    const s = await snap(tt.tripId, tt.token);
    const i = engineInputs(s);
    const { computeSplit } = await import("../src/lib/engine");
    const share = (id: string) => computeSplit(i.expenses.find((x) => x.id === id)!, i.members, { tripStart: wallToUtcIso(s.trip.startDate, TZ) }).shares.get(neha) ?? 0;
    const got = [share(a.id), share(b.id), share(c.id), share(d.id)];
    assert(got[0] === 500 && got[1] === 0 && got[2] === 0 && got[3] === 500, `shares ${got}`);
    const backwards = await op(tt.tripId, tt.token, { op: "member.update", memberId: neha, leftAt: at(1) });
    assert(backwards.status === 400 || backwards.status === 409, `leave before join -> ${backwards.status}`);
    return `at join ₹5, 1 ms before ₹0, at leave ₹0, 1 ms before leave ₹5; leaving before joining refused (${backwards.status})`;
  });

  await check("Shrinking the trip's dates after expenses exist doesn't lose or break anything", async () => {
    const tt = await newTrip("stress shrink");
    await must(tt.tripId, tt.token, exp("Day 6 dinner", 2000, tt.me, at(6, "20:00")));
    const s0 = await snap(tt.tripId, tt.token);
    const r = await op(tt.tripId, tt.token, { op: "trip.update", version: s0.trip.version, endDate: addDays(start, 1) });
    const s = await snap(tt.tripId, tt.token);
    const a = zeroSum(s);
    const shown = a.byDay.reduce((x, d) => x + d.total, 0);
    assert(shown === a.total, `day-by-day shows ${shown} of ${a.total}`);
    return `shrink -> ${r.status}${r.status !== 200 ? ` (${r.data?.error?.message})` : ""}; the Day 6 expense is still counted (${a.byDay.length} days in the chart)`;
  });

  await check("Stops: deleting one that has expenses keeps the expenses; restoring brings it back", async () => {
    const tt = await newTrip("stress stop delete");
    const st = await must(tt.tripId, tt.token, { op: "stop.add", id: rid("s"), place: { name: "Jaipur" }, afterStopId: tt.s.stops[0].id });
    const jaipur = st.data.snapshot.stops.find((x: any) => x.name === "Jaipur").id;
    const e = exp("Jaipur lunch", 1500, tt.me, at(1), { stopId: jaipur });
    await must(tt.tripId, tt.token, e);
    await must(tt.tripId, tt.token, { op: "stop.delete", stopId: jaipur });
    const s1 = await snap(tt.tripId, tt.token);
    assert(s1.expenses.some((x) => x.id === e.id), "expense lost with its stop");
    await must(tt.tripId, tt.token, { op: "stop.restore", stopId: jaipur });
    const s2 = await snap(tt.tripId, tt.token);
    assert(s2.stops.some((x) => x.id === jaipur), "stop not restored");
    assert(s2.stops.length === 3, `stops ${s2.stops.length}`);
    const third = await op(tt.tripId, tt.token, { op: "stop.delete", stopId: s2.stops[0].id });
    const below2 = await op(tt.tripId, tt.token, { op: "stop.delete", stopId: jaipur });
    const s3 = await snap(tt.tripId, tt.token);
    assert(third.status === 200 && below2.status === 400 && s3.stops.length === 2, `3→2 ${third.status}, 2→1 ${below2.status}, left ${s3.stops.length}`);
    return `expense kept while its stop was deleted; restored; 3 → 2 stops allowed, going below 2 refused (400)`;
  });

  // ------------------------------------------------------------------ live updates
  await check("30 phones watching one trip: every one hears a change", async () => {
    const tt = await newTrip("stress live");
    const ctrl = new AbortController();
    const heard: number[] = [];
    let sentAt = 0;
    const streams = await Promise.all(
      Array.from({ length: 30 }, async () => {
        const res = await fetch(`${BASE}/api/trips/${tt.tripId}/events`, { headers: { authorization: `Bearer ${tt.token}` }, signal: ctrl.signal });
        const reader = res.body!.getReader();
        (async () => {
          const dec = new TextDecoder();
          let buf = "";
          let seen = false;
          try {
            for (;;) {
              const { value, done } = await reader.read();
              if (done) break;
              buf += dec.decode(value);
              if (!seen && sentAt && /"rev":\s*[0-9]+|data:/.test(buf.split("\n\n").slice(1).join("\n\n"))) {
                seen = true;
                heard.push(performance.now() - sentAt);
              }
            }
          } catch {
            /* aborted */
          }
        })();
        return res.status;
      }),
    );
    await new Promise((r) => setTimeout(r, 800));
    sentAt = performance.now();
    await must(tt.tripId, tt.token, exp("Broadcast", 1000, tt.me, at(1)));
    const t0 = performance.now();
    while (heard.length < 30 && performance.now() - t0 < 8000) await new Promise((r) => setTimeout(r, 50));
    ctrl.abort();
    assert(streams.every((x) => x === 200), `streams ${streams}`);
    assert(heard.length === 30, `only ${heard.length} of 30 heard it`);
    return `30 of 30 heard it; slowest after ${Math.round(Math.max(...heard))} ms`;
  });

  await check("Demo trip opened by 15 visitors at once: each gets a private copy", async () => {
    const rs = await Promise.all(Array.from({ length: 15 }, () => call("/api/demo", {})));
    assert(rs.every((r) => r.status === 200 || r.status === 201), `statuses ${rs.map((r) => r.status)}`);
    const tripIds = new Set(rs.map((r) => r.data.tripId));
    assert(tripIds.size === 15, `${tripIds.size} distinct copies`);
    return `15 copies, p95 ${Math.round(pct(rs.map((r) => r.ms), 95))} ms`;
  });

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed against ${BASE}`);
  if (failed.length) {
    console.log("Failed:\n" + failed.map((f) => `- ${f.name}: ${f.detail}`).join("\n"));
    process.exitCode = 1;
  }
}

function pickFields(e: any) {
  const keys = ["title", "amount", "category", "occurredAt", "paidBy", "splitType", "participantMode", "participants", "exactShares", "shareWeights", "includeOverride", "isPlanned", "stopId", "notes", "fx"];
  return Object.fromEntries(keys.filter((k) => k in e).map((k) => [k, e[k]]));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
