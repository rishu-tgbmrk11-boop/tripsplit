import { describe, expect, it } from "vitest";
import type { ExpenseDTO, MemberDTO, Snapshot } from "./dto";
import { csvFileName, tripCsv } from "./export";

const member = (id: string, name: string, order: number, joinedAt: string | null = null) =>
  ({ id, name, order, joinedAt, leftAt: null, role: order === 0 ? "admin" : "member" }) as MemberDTO;
const expense = (id: string, title: string, amount: number, paidBy: string, occurredAt: string, extra: Partial<ExpenseDTO> = {}) =>
  ({
    id,
    title,
    amount,
    paidBy,
    occurredAt,
    category: "food",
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
  }) as ExpenseDTO;

// The PS Section 9 sample (times in IST).
const s = {
  trip: { id: "t", name: "Rajasthan Trip", startDate: "2026-12-01", endDate: "2026-12-06", timezone: "Asia/Kolkata", currency: "INR", status: "closed" },
  members: [member("a", "Aman", 0), member("r", "Riya", 1), member("k", "Karan", 2), member("n", "Neha", 3, "2026-12-04T04:30:00.000Z")],
  stops: [{ id: "jp", name: "Jaipur" }],
  expenses: [
    expense("h", "Jaipur hotel", 900000, "a", "2026-12-01T08:30:00.000Z", { category: "stay", isPlanned: true, stopId: "jp", participantMode: "some", participants: ["a", "r", "k"] }),
    expense("d", 'Dinner, "Chokhi Dhani"', 240000, "r", "2026-12-02T15:00:00.000Z", { stopId: "jp" }),
    expense("s", "=Scooter rental", 120000, "k", "2026-12-04T06:30:00.000Z", { category: "transport" }),
  ],
  transfers: [],
} as unknown as Snapshot;

describe("spreadsheet export", () => {
  const csv = tripCsv(s);
  const lines = csv.replace(/^﻿/, "").trim().split("\r\n");

  it("has one row per expense with each person's share, adding up to the total", () => {
    expect(lines[2]).toBe("Date & time,Trip day,Title,Category,Stop,Fixed cost,Amount (INR),Paid in,Paid by,Split,Aman's share,Riya's share,Karan's share,Neha's share,Notes");
    expect(lines[3]).toBe("2026-12-01 14:00,1,Jaipur hotel,Stay,Jaipur,Yes,9000.00,INR,Aman,Equally,3000.00,3000.00,3000.00,,");
    // Quotes and commas are escaped; Neha (joined Day 4) has no share of the Day 2 dinner.
    expect(lines[4]).toBe('2026-12-02 20:30,2,"Dinner, ""Chokhi Dhani""",Food,Jaipur,,2400.00,INR,Riya,Equally,800.00,800.00,800.00,,');
    // A title that looks like a formula is neutralised.
    expect(lines[5]).toContain(",'=Scooter rental,Transport,");
    expect(lines[5]).toContain(",300.00,300.00,300.00,300.00,");
    expect(lines[6]).toBe("Total,,,,,,12600.00,,,,4100.00,4100.00,4100.00,300.00,");
  });

  it("ends with balances and the minimised settlement", () => {
    expect(csv).toContain("Aman,9000.00,4100.00,0.00,0.00,4900.00,gets back");
    expect(csv).toContain("Neha,0.00,300.00,0.00,0.00,-300.00,owes");
    expect(csv).toContain("Payment 1,Karan,Aman,2900.00");
    expect(csv).toContain("Payment 2,Riya,Aman,1700.00");
    expect(csv).toContain("Payment 3,Neha,Aman,300.00");
    expect(csv.startsWith("﻿")).toBe(true);
    expect(csvFileName(s)).toBe("Rajasthan-Trip-tripsplit.csv");
  });
});
