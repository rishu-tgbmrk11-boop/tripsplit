import type { Snapshot } from "./dto";
import { analyseTrip, computeSplit, rateToInput, tripContext } from "./engine";
import { CATEGORY_LABEL } from "./labels";
import { tripDayOf, utcToWall } from "./time";
import { engineInputs } from "./to-engine";

/**
 * The whole trip as a spreadsheet (CSV) that opens in Excel, Google Sheets or Numbers: one row
 * per expense with each person's share, then totals, each person's balance, the payments made
 * and the settlement plan. Every number comes from the same engine as the screens.
 */
export function tripCsv(s: Snapshot): string {
  const { meta, members, expenses, transfers } = engineInputs(s);
  const ctx = tripContext(meta);
  const a = analyseTrip(meta, members, expenses, transfers);
  const people = [...s.members].sort((x, y) => x.order - y.order);
  const name = new Map(people.map((m) => [m.id, m.name]));
  const stop = new Map(s.stops.map((x) => [x.id, x.name]));
  const amt = (p: number) => (p / 100).toFixed(2);
  const rows: (string | number)[][] = [];
  const cur = s.trip.currency;

  rows.push([`${s.trip.name}`, `${s.trip.startDate} to ${s.trip.endDate}`, `Currency: ${cur}`, s.trip.status === "closed" ? "Closed (final)" : "Open (balances so far)"]);
  rows.push([]);
  rows.push(["Date & time", "Trip day", "Title", "Category", "Stop", "Fixed cost", `Amount (${cur})`, "Paid in", "Paid by", "Split", ...people.map((m) => `${m.name}'s share`), "Notes"]);
  for (const e of [...s.expenses].sort((x, y) => x.occurredAt.localeCompare(y.occurredAt))) {
    const eng = expenses.find((x) => x.id === e.id)!;
    const split = computeSplit(eng, members, ctx);
    const day = tripDayOf(e.occurredAt, s.trip.startDate, s.trip.timezone);
    rows.push([
      utcToWall(e.occurredAt, s.trip.timezone).replace("T", " "),
      day >= 1 ? day : "Before",
      e.title,
      CATEGORY_LABEL[e.category],
      e.stopId ? (stop.get(e.stopId) ?? "") : "",
      e.isPlanned ? "Yes" : "",
      amt(e.amount),
      e.fx ? `${e.fx.currency} ${amt(e.fx.amount)} at ${rateToInput(e.fx.rateMicro)}` : cur,
      name.get(e.paidBy) ?? "",
      split.error ? `Not counted: ${split.error}` : e.splitType === "equal" ? "Equally" : e.splitType === "exact" ? "Exact amounts" : "By shares",
      ...people.map((m) => (split.shares.has(m.id) ? amt(split.shares.get(m.id)!) : "")),
      e.notes ?? "",
    ]);
  }
  rows.push(["Total", "", "", "", "", "", amt(a.total), "", "", "", ...people.map((m) => amt(a.people.find((p) => p.memberId === m.id)?.consumed ?? 0)), ""]);

  rows.push([]);
  rows.push(["Person", `Paid (${cur})`, `Share (${cur})`, `Sent (${cur})`, `Received (${cur})`, `Balance (${cur})`, "Status"]);
  for (const m of people) {
    const p = a.people.find((x) => x.memberId === m.id)!;
    rows.push([m.name, amt(p.paid), amt(p.consumed), amt(p.sent), amt(p.received), amt(p.net), p.net > 0 ? "gets back" : p.net < 0 ? "owes" : "settled"]);
  }

  if (s.transfers.length) {
    rows.push([]);
    rows.push(["Payment made", "From", "To", `Amount (${cur})`, "Method"]);
    for (const t of s.transfers) rows.push([utcToWall(t.occurredAt, s.trip.timezone).replace("T", " "), name.get(t.fromId) ?? "", name.get(t.toId) ?? "", amt(t.amount), t.method.toUpperCase()]);
  }

  rows.push([]);
  rows.push(["Settlement plan", "From", "To", `Amount (${cur})`]);
  if (!a.settlements.length) rows.push(["Everyone is settled up"]);
  a.settlements.forEach((x, i) => rows.push([`Payment ${i + 1}`, name.get(x.fromId) ?? "", name.get(x.toId) ?? "", amt(x.amount)]));

  // Byte-order mark so Excel reads names in any script (and ₹) as UTF-8.
  return "﻿" + rows.map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";
}

/** CSV-quote a cell, and stop a typed title like "=HYPERLINK(...)" running as a formula. */
function cell(v: string | number): string {
  if (typeof v === "number") return String(v);
  let t = v;
  if (/^[=+\-@\t\r]/.test(t) && !/^-?\d+(\.\d+)?$/.test(t)) t = `'${t}`;
  return /[",\r\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
}

export function csvFileName(s: Snapshot): string {
  const slug = s.trip.name.replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "").slice(0, 40) || "trip";
  return `${slug}-tripsplit.csv`;
}
