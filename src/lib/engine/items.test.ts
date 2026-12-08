import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { splitByItems } from "./items";

const ORDER = ["aman", "riya", "karan", "neha"];

describe("split a bill by item", () => {
  it("charges each item to the people who had it, and shares tax in proportion", () => {
    // Paneer ₹400 (all three), beer ₹600 (Aman, Karan), juice ₹200 (Riya). Items ₹1,200, bill ₹1,320.
    const r = splitByItems(132000, [
      { name: "Paneer", amount: 40000, people: ["aman", "riya", "karan"] },
      { name: "Beer", amount: 60000, people: ["aman", "karan"] },
      { name: "Juice", amount: 20000, people: ["riya"] },
    ], ORDER);
    expect(r.error).toBeUndefined();
    expect(r.itemsTotal).toBe(120000);
    // Ordered: Aman 133.34 + 300 = 433.34, Riya 133.33 + 200 = 333.33, Karan 133.33 + 300 = 433.33
    expect(r.ordered).toEqual({ aman: 43334, riya: 33333, karan: 43333 });
    // Each × 1.1: 476.674, 366.663, 476.663. Rounded down that is 1 paisa short; it goes to the
    // largest remainder (Aman).
    expect(r.shares).toEqual({ aman: 47668, riya: 36666, karan: 47666 });
    expect(Object.values(r.shares).reduce((a, b) => a + b, 0)).toBe(132000);
  });

  it("someone who had nothing pays nothing", () => {
    const r = splitByItems(50000, [{ name: "Thali", amount: 50000, people: ["riya"] }], ORDER);
    expect(r.shares).toEqual({ riya: 50000 });
  });

  it("a discount lowers everyone's share in proportion", () => {
    const r = splitByItems(90000, [
      { name: "A", amount: 50000, people: ["aman"] },
      { name: "B", amount: 50000, people: ["riya"] },
    ], ORDER);
    expect(r.shares).toEqual({ aman: 45000, riya: 45000 });
  });

  it("works when the items are in another currency than the total", () => {
    // $30 + $10 bill converted to ₹3,709.20 in total: 3:1.
    const r = splitByItems(370920, [
      { name: "Museum", amount: 3000, people: ["aman"] },
      { name: "Coffee", amount: 1000, people: ["neha"] },
    ], ORDER);
    expect(r.shares).toEqual({ aman: 278190, neha: 92730 });
  });

  it("refuses an item nobody had, a missing price, or no total", () => {
    expect(splitByItems(1000, [{ name: "Beer", amount: 1000, people: [] }], ORDER).error).toMatch(/who had “Beer”/);
    expect(splitByItems(1000, [{ name: "Beer", amount: 0, people: ["aman"] }], ORDER).error).toMatch(/price/);
    expect(splitByItems(0, [{ name: "Beer", amount: 1000, people: ["aman"] }], ORDER).error).toMatch(/total/);
    expect(splitByItems(1000, [], ORDER).error).toMatch(/at least one item/);
  });

  it("always adds up to the bill total exactly", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 10_000_000 }),
        fc.array(fc.record({ amount: fc.integer({ min: 1, max: 1_000_000 }), people: fc.subarray(ORDER, { minLength: 1 }) }), { minLength: 1, maxLength: 12 }),
        (total, items) => {
          const r = splitByItems(total, items.map((x, i) => ({ name: `i${i}`, ...x })), ORDER);
          expect(r.error).toBeUndefined();
          expect(Object.values(r.shares).reduce((a, b) => a + b, 0)).toBe(total);
          expect(Object.values(r.shares).every((v) => Number.isInteger(v) && v > 0)).toBe(true);
          // Nobody who had nothing is charged.
          const had = new Set(items.flatMap((x) => x.people));
          expect(Object.keys(r.shares).every((p) => had.has(p))).toBe(true);
        },
      ),
    );
  });
});
