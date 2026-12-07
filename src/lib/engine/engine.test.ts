/* eslint-disable @typescript-eslint/no-explicit-any */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  analyseTrip,
  computeBalances,
  computeSplit,
  minimiseSettlements,
  parseAmountToPaise,
  personLedger,
  settleTrip,
  splitEqual,
  type EngineExpense,
  type EngineMember,
  type EngineTransfer,
} from "./index";
import { tripDayOf, utcToWall, wallToUtcIso } from "../time";

const TZ = "Asia/Kolkata";
const at = (wall: string) => wallToUtcIso(wall, TZ);

function member(id: string, order: number, joined: string, left: string | null = null): EngineMember {
  return { id, name: id, order, joinedAt: at(joined), leftAt: left ? at(left) : null };
}

let seq = 0;
function expense(p: Partial<EngineExpense> & Pick<EngineExpense, "amount" | "paidBy" | "occurredAt">): EngineExpense {
  return {
    id: p.id ?? `e${++seq}`,
    title: p.title ?? "x",
    category: p.category ?? "other",
    splitType: p.splitType ?? "equal",
    participantMode: p.participantMode ?? "all",
    participants: p.participants ?? [],
    includeOverride: p.includeOverride ?? [],
    exactShares: p.exactShares ?? null,
    shareWeights: p.shareWeights ?? null,
    ...p,
  };
}

const nets = (members: EngineMember[], expenses: EngineExpense[], transfers: EngineTransfer[] = []) =>
  Object.fromEntries([...computeBalances(members, expenses, transfers).balances.values()].map((b) => [b.memberId, b.net]));

// ---------------------------------------------------------------------------------------------
// The PS sample scenario (Section 9): Rajasthan trip, Neha joins on Day 4.
// ---------------------------------------------------------------------------------------------
describe("PS sample scenario: Rajasthan trip", () => {
  const members = [
    member("aman", 0, "2026-12-01T08:00"),
    member("riya", 1, "2026-12-01T08:00"),
    member("karan", 2, "2026-12-01T08:00"),
    member("neha", 3, "2026-12-04T10:00"),
  ];
  const hotel = expense({
    id: "hotel",
    title: "Jaipur hotel",
    amount: 900000,
    paidBy: "aman",
    category: "stay",
    occurredAt: at("2026-12-01T12:00"),
    participantMode: "some",
    participants: ["aman", "riya", "karan"],
  });
  const dinner = expense({ id: "dinner", amount: 240000, paidBy: "riya", category: "food", occurredAt: at("2026-12-02T21:00") });
  const scooter = expense({ id: "scooter", amount: 120000, paidBy: "karan", category: "transport", occurredAt: at("2026-12-04T11:00") });
  const expenses = [hotel, dinner, scooter];

  it("charges Neha only for the scooter (not the Day 2 dinner or the Jaipur hotel)", () => {
    const split = computeSplit(dinner, members);
    expect(split.shares.has("neha")).toBe(false);
    expect(split.excluded).toContainEqual({ memberId: "neha", reason: "not_joined_yet" });
    expect(computeSplit(hotel, members).shares.has("neha")).toBe(false);
    expect(computeSplit(scooter, members).shares.get("neha")).toBe(30000);
  });

  it("computes the right balances", () => {
    expect(nets(members, expenses)).toEqual({ aman: 490000, riya: -170000, karan: -290000, neha: -30000 });
  });

  it("settles in 3 payments, all to Aman", () => {
    const { settlements, optimal } = settleTrip(members, expenses, []);
    expect(optimal).toBe(true);
    expect(settlements).toEqual([
      { fromId: "karan", toId: "aman", amount: 290000 },
      { fromId: "riya", toId: "aman", amount: 170000 },
      { fromId: "neha", toId: "aman", amount: 30000 },
    ]);
  });

  it("analysis totals add up", () => {
    const a = analyseTrip({ startDate: "2026-12-01", endDate: "2026-12-06", timezone: TZ }, members, expenses, []);
    expect(a.total).toBe(1260000);
    expect(a.people.find((p) => p.memberId === "neha")!.consumed).toBe(30000);
    expect(a.people.reduce((s, p) => s + p.consumed, 0)).toBe(a.total);
    expect(a.byCategory.map((c) => [c.category, c.total])).toEqual([
      ["stay", 900000],
      ["food", 240000],
      ["transport", 120000],
    ]);
    expect(a.byDay.map((d) => d.total)).toEqual([900000, 240000, 0, 120000, 0, 0]);
  });

  it("the admin can explicitly include Neha in an earlier expense", () => {
    const withOverride = { ...dinner, includeOverride: ["neha"] };
    const split = computeSplit(withOverride, members);
    expect(split.shares.get("neha")).toBe(60000);
    expect(split.overridden).toEqual(["neha"]);
  });

  it("ledger explains why Neha was not charged", () => {
    const lines = personLedger("neha", members, expenses);
    expect(lines.map((l) => [l.expenseId, l.status, l.reason ?? null, l.share])).toEqual([
      ["hotel", "not_involved", null, 0],
      ["dinner", "excluded", "not_joined_yet", 0],
      ["scooter", "charged", null, 30000],
    ]);
  });
});

// ---------------------------------------------------------------------------------------------
// Section 5 edge cases
// ---------------------------------------------------------------------------------------------
describe("Section 5 edge cases", () => {
  const A = member("A", 0, "2026-01-01T00:00");
  const B = member("B", 1, "2026-01-01T00:00");
  const C = member("C", 2, "2026-01-01T00:00");

  it("person joins mid-trip: not charged for earlier expenses, charged for later ones", () => {
    const late = member("D", 3, "2026-01-03T12:00");
    const before = expense({ amount: 30000, paidBy: "A", occurredAt: at("2026-01-03T11:59") });
    const after = expense({ amount: 40000, paidBy: "A", occurredAt: at("2026-01-03T12:00") });
    expect(computeSplit(before, [A, B, C, late]).shares.has("D")).toBe(false);
    expect(computeSplit(after, [A, B, C, late]).shares.get("D")).toBe(10000);
  });

  it("person joins mid-trip: even if hand-picked for an earlier expense, not charged unless explicitly included", () => {
    const late = member("D", 3, "2026-01-03T12:00");
    const e = expense({ amount: 30000, paidBy: "A", occurredAt: at("2026-01-02T10:00"), participantMode: "some", participants: ["A", "D"] });
    expect([...computeSplit(e, [A, late]).shares]).toEqual([["A", 30000]]);
    expect(computeSplit({ ...e, includeOverride: ["D"] }, [A, late]).shares.get("D")).toBe(15000);
  });

  it("person leaves early: not charged for expenses after their exit", () => {
    const leaver = member("B", 1, "2026-01-01T00:00", "2026-01-02T18:00");
    const beforeExit = expense({ amount: 30000, paidBy: "A", occurredAt: at("2026-01-02T17:59") });
    const afterExit = expense({ amount: 30000, paidBy: "A", occurredAt: at("2026-01-02T18:00") });
    expect(computeSplit(beforeExit, [A, leaver, C]).shares.get("B")).toBe(10000);
    expect(computeSplit(afterExit, [A, leaver, C]).shares.has("B")).toBe(false);
    expect(computeSplit(afterExit, [A, leaver, C]).excluded).toContainEqual({ memberId: "B", reason: "already_left" });
    expect(computeSplit(afterExit, [A, leaver, C]).shares.get("A")).toBe(15000);
  });

  it("expense split among only some people: only those people are affected", () => {
    const e = expense({ amount: 50000, paidBy: "A", occurredAt: at("2026-01-01T10:00"), participantMode: "some", participants: ["A", "B"] });
    expect(nets([A, B, C], [e])).toEqual({ A: 25000, B: -25000, C: 0 });
  });

  it("same person pays and is part of the split: own share is not owed to themselves", () => {
    const e = expense({ amount: 90000, paidBy: "A", occurredAt: at("2026-01-01T10:00") });
    const n = nets([A, B, C], [e]);
    expect(n.A).toBe(60000); // paid 900, consumed 300 -> owed 600, not 900
    const { settlements } = settleTrip([A, B, C], [e], []);
    expect(settlements.every((s) => s.fromId !== s.toId)).toBe(true);
    expect(settlements.reduce((s, x) => s + x.amount, 0)).toBe(60000);
  });

  it("amounts that do not divide evenly: totals always match exactly", () => {
    const e = expense({ amount: 10000, paidBy: "B", occurredAt: at("2026-01-01T10:00") }); // ₹100 / 3
    const s = computeSplit(e, [A, B, C]).shares;
    expect([...s.values()].reduce((x, y) => x + y, 0)).toBe(10000);
    expect(s.get("B")).toBe(3334); // the extra paisa stays with the payer
    expect(s.get("A")).toBe(3333);
    expect(s.get("C")).toBe(3333);
    const tiny = computeSplit(expense({ amount: 2, paidBy: "A", occurredAt: at("2026-01-01T10:00") }), [A, B, C]).shares;
    expect([...tiny.values()].reduce((x, y) => x + y, 0)).toBe(2);
  });

  it("circular debts A->B->C->A are simplified away", () => {
    // A pays for B, B pays for C, C pays for A: everyone is even, so no payments are needed.
    const e1 = expense({ amount: 50000, paidBy: "A", occurredAt: at("2026-01-01T10:00"), participantMode: "some", participants: ["B"] });
    const e2 = expense({ amount: 50000, paidBy: "B", occurredAt: at("2026-01-01T11:00"), participantMode: "some", participants: ["C"] });
    const e3 = expense({ amount: 50000, paidBy: "C", occurredAt: at("2026-01-01T12:00"), participantMode: "some", participants: ["A"] });
    expect(settleTrip([A, B, C], [e1, e2, e3], []).settlements).toEqual([]);
    // Uneven cycle collapses to fewer payments than the 3 raw debts.
    const e4 = { ...e3, id: "e4", amount: 20000 };
    const { settlements } = settleTrip([A, B, C], [e1, e2, e4], []);
    // A is owed 300 (paid 500 for B, consumed 200 from C), C owes 300, B is even: one payment.
    expect(settlements).toEqual([{ fromId: "C", toId: "A", amount: 30000 }]);
  });
});

describe("founding members and pre-trip costs", () => {
  const tripStart = at("2026-12-10T00:00");
  const founder: EngineMember = { id: "F", name: "F", order: 0, joinedAt: null, leftAt: null };
  const planner = member("P", 1, "2026-12-05T09:00"); // joined via link during planning
  const late = member("L", 2, "2026-12-12T09:00"); // joined on Day 3

  it("a cost dated before the trip starts is shared by everyone in the group when the trip begins", () => {
    // Hotel booked on 1 Dec, before P even joined the app: P is still charged; L (Day 3) is not.
    const booking = expense({ amount: 90000, paidBy: "F", occurredAt: at("2026-12-01T12:00") });
    const split = computeSplit(booking, [founder, planner, late], { tripStart });
    expect(Object.fromEntries(split.shares)).toEqual({ F: 45000, P: 45000 });
    expect(split.excluded).toContainEqual({ memberId: "L", reason: "not_joined_yet" });
  });

  it("founding members (joinedAt null) are charged for anything from the start", () => {
    const e = expense({ amount: 1000, paidBy: "F", occurredAt: at("2026-11-01T12:00") });
    expect(computeSplit(e, [founder]).shares.get("F")).toBe(1000);
  });
});

// ---------------------------------------------------------------------------------------------
// Split types and money parsing
// ---------------------------------------------------------------------------------------------
describe("split types", () => {
  const ms = [member("A", 0, "2026-01-01T00:00"), member("B", 1, "2026-01-01T00:00"), member("C", 2, "2026-01-01T00:00")];

  it("exact split must add up to the total", () => {
    const ok = expense({ amount: 100000, paidBy: "A", occurredAt: at("2026-01-01T10:00"), splitType: "exact", exactShares: { A: 20000, B: 50000, C: 30000 } });
    expect(computeSplit(ok, ms).error).toBeNull();
    const bad = { ...ok, exactShares: { A: 20000, B: 50000, C: 29999 } };
    expect(computeSplit(bad, ms).error).toMatch(/add up/);
    expect(computeBalances(ms, [bad], []).balances.get("A")!.net).toBe(0); // invalid expense is not counted
  });

  it("shares split uses the largest remainder and adds up", () => {
    const e = expense({ amount: 100000, paidBy: "A", occurredAt: at("2026-01-01T10:00"), splitType: "shares", shareWeights: { A: 2, B: 1, C: 1 } });
    const s = computeSplit(e, ms).shares;
    expect(Object.fromEntries(s)).toEqual({ A: 50000, B: 25000, C: 25000 });
    const odd = computeSplit({ ...e, amount: 100 }, ms).shares; // 100 * 2/4 = 50, 25, 25
    expect([...odd.values()].reduce((x, y) => x + y, 0)).toBe(100);
    const odd2 = computeSplit({ ...e, amount: 101, shareWeights: { A: 1, B: 1, C: 1 } }, ms).shares;
    expect(Object.fromEntries(odd2)).toEqual({ A: 34, B: 34, C: 33 });
  });

  it("refuses an expense nobody can be charged for", () => {
    const late = [member("A", 0, "2026-02-01T00:00")];
    const e = expense({ amount: 1000, paidBy: "A", occurredAt: at("2026-01-01T10:00") });
    expect(computeSplit(e, late).error).toMatch(/No one/);
  });

  it("parses amounts without floating point errors", () => {
    expect(parseAmountToPaise("2400")).toBe(240000);
    expect(parseAmountToPaise("1,200.5")).toBe(120050);
    expect(parseAmountToPaise("₹ 0.10")).toBe(10);
    expect(parseAmountToPaise("19.99")).toBe(1999);
    expect(parseAmountToPaise("0")).toBeNull();
    expect(parseAmountToPaise("-5")).toBeNull();
    expect(parseAmountToPaise("1.234")).toBeNull();
    expect(parseAmountToPaise("abc")).toBeNull();
  });
});

describe("settlement minimisation", () => {
  it("beats plain greedy when the group splits into zero-sum sub-groups", () => {
    // Greedy (biggest pays biggest) needs 4 payments here; the optimum is 3:
    // B<-C settles alone (4,-4) and A,D,E settle together (6,-3,-3).
    const result = minimiseSettlements([
      { id: "A", net: 600 },
      { id: "B", net: 400 },
      { id: "C", net: -400 },
      { id: "D", net: -300 },
      { id: "E", net: -300 },
    ]);
    expect(result.settlements).toHaveLength(3);
    expect(result.settlements).toContainEqual({ fromId: "C", toId: "B", amount: 400 });
  });

  it("rejects balances that do not add up", () => {
    expect(() => minimiseSettlements([{ id: "A", net: 1 }])).toThrow();
  });
});

describe("time zones", () => {
  it("converts trip wall time to UTC and back regardless of the machine time zone", () => {
    expect(wallToUtcIso("2026-12-04T10:00", TZ)).toBe("2026-12-04T04:30:00.000Z");
    expect(utcToWall("2026-12-04T04:30:00.000Z", TZ)).toBe("2026-12-04T10:00");
    expect(tripDayOf("2026-12-03T20:00:00.000Z", "2026-12-01", TZ)).toBe(4); // 01:30 IST on 4 Dec
    expect(wallToUtcIso("2026-07-01T12:00", "Europe/London")).toBe("2026-07-01T11:00:00.000Z");
  });
});

// ---------------------------------------------------------------------------------------------
// Property-based tests: thousands of random trips.
// ---------------------------------------------------------------------------------------------
describe("properties (random trips)", () => {
  const day = (d: number, h: number) => at(`2026-03-${String(d).padStart(2, "0")}T${String(h).padStart(2, "0")}:00`);

  const tripArb = fc
    .integer({ min: 1, max: 9 })
    .chain((n) =>
      fc.record({
        members: fc.tuple(
          ...Array.from({ length: n }, (_, i) =>
            fc.record({ join: fc.integer({ min: 1, max: 5 }), leave: fc.option(fc.integer({ min: 2, max: 9 }), { nil: null }) }).map(
              ({ join, leave }): EngineMember => ({
                id: `m${i}`,
                name: `m${i}`,
                order: i,
                joinedAt: day(join, 9),
                leftAt: leave !== null && leave > join ? day(leave, 9) : null,
              }),
            ),
          ),
        ),
        expenses: fc.array(
          fc.record({
            amount: fc.integer({ min: 1, max: 5_000_000 }),
            payer: fc.integer({ min: 0, max: n - 1 }),
            d: fc.integer({ min: 1, max: 9 }),
            h: fc.integer({ min: 0, max: 23 }),
            type: fc.constantFrom("all", "some", "shares", "exact"),
            picks: fc.array(fc.integer({ min: 0, max: n - 1 }), { minLength: 1, maxLength: n }),
            weights: fc.array(fc.integer({ min: 1, max: 5 }), { minLength: n, maxLength: n }),
          }),
          { maxLength: 25 },
        ),
        transfers: fc.array(
          fc.record({ from: fc.integer({ min: 0, max: n - 1 }), to: fc.integer({ min: 0, max: n - 1 }), amount: fc.integer({ min: 1, max: 100000 }) }),
          { maxLength: 4 },
        ),
      }),
    );

  function build(t: any) {
    const members: EngineMember[] = t.members;
    const expenses: EngineExpense[] = t.expenses.map((x: any, i: number) => {
      const occurredAt = day(x.d, x.h);
      const picks = [...new Set<number>(x.picks)].map((p) => `m${p}`);
      if (x.type === "exact") {
        // Spread the amount across the picks exactly.
        const shares: Record<string, number> = {};
        let left = x.amount;
        picks.forEach((id, j) => {
          const v = j === picks.length - 1 ? left : Math.floor(x.amount / picks.length);
          shares[id] = v;
          left -= v;
        });
        return expense({ id: `x${i}`, amount: x.amount, paidBy: `m${x.payer}`, occurredAt, splitType: "exact", exactShares: shares });
      }
      if (x.type === "shares") {
        const w = Object.fromEntries(picks.map((id, j) => [id, x.weights[j]]));
        return expense({ id: `x${i}`, amount: x.amount, paidBy: `m${x.payer}`, occurredAt, splitType: "shares", shareWeights: w });
      }
      return expense({ id: `x${i}`, amount: x.amount, paidBy: `m${x.payer}`, occurredAt, participantMode: x.type, participants: picks });
    });
    const transfers: EngineTransfer[] = t.transfers
      .filter((x: any) => x.from !== x.to)
      .map((x: any, i: number) => ({ id: `t${i}`, fromId: `m${x.from}`, toId: `m${x.to}`, amount: x.amount, occurredAt: day(5, 12) }));
    return { members, expenses, transfers };
  }

  it("every valid split adds up exactly and charges only people on the trip (or overridden)", () => {
    fc.assert(
      fc.property(tripArb, (t) => {
        const { members, expenses } = build(t);
        for (const e of expenses) {
          const s = computeSplit(e, members);
          if (s.error) continue;
          expect([...s.shares.values()].reduce((a, b) => a + b, 0)).toBe(e.amount);
          if (e.splitType !== "exact") {
            for (const id of s.shares.keys()) {
              const m = members.find((x) => x.id === id)!;
              const t0 = new Date(e.occurredAt).getTime();
              if (m.joinedAt) expect(new Date(m.joinedAt).getTime()).toBeLessThanOrEqual(t0);
              if (m.leftAt) expect(new Date(m.leftAt).getTime()).toBeGreaterThan(t0);
            }
          }
        }
      }),
      { numRuns: 400 },
    );
  });

  it("balances always sum to zero and the settlement plan zeroes everyone out in at most n-1 payments", () => {
    fc.assert(
      fc.property(tripArb, (t) => {
        const { members, expenses, transfers } = build(t);
        const { balances, settlements } = settleTrip(members, expenses, transfers);
        const net = new Map([...balances.values()].map((b) => [b.memberId, b.net]));
        expect([...net.values()].reduce((a, b) => a + b, 0)).toBe(0);
        for (const s of settlements) {
          expect(s.amount).toBeGreaterThan(0);
          expect(s.fromId).not.toBe(s.toId);
          net.set(s.fromId, net.get(s.fromId)! + s.amount);
          net.set(s.toId, net.get(s.toId)! - s.amount);
        }
        expect([...net.values()].every((v) => v === 0)).toBe(true);
        const nonZero = [...balances.values()].filter((b) => b.net !== 0).length;
        expect(settlements.length).toBeLessThanOrEqual(Math.max(0, nonZero - 1));
      }),
      { numRuns: 400 },
    );
  });

  it("splitEqual never differs by more than one paisa between people", () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 10_000_000 }), fc.integer({ min: 1, max: 20 }), (amount, n) => {
        const ids = Array.from({ length: n }, (_, i) => `p${i}`);
        const s = [...splitEqual(amount, ids, "p0", new Map(ids.map((id, i) => [id, i]))).values()];
        expect(s.reduce((a, b) => a + b, 0)).toBe(amount);
        expect(Math.max(...s) - Math.min(...s)).toBeLessThanOrEqual(1);
      }),
    );
  });
});
