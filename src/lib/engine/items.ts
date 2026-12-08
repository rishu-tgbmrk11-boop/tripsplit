import type { Paise } from "./money";

/**
 * Split a bill by item ("Riya didn't have the beer").
 *
 * 1. Each item is split equally among the people who had it, in whole paise; a leftover paisa
 *    goes to the first of them in trip order.
 * 2. Tax, service charge or a discount (the bill total minus the items) is shared in proportion
 *    to what each person ordered: each share is total × theirs / items, rounded down, and the
 *    paise left over go to the largest remainders (ties in trip order).
 *
 * Pure integer maths (BigInt for the products), so the shares always add up to the bill total
 * exactly. Item amounts may be in another currency than the total (a bill in USD, a total
 * converted to INR): only their proportions are used.
 */
export interface BillItem {
  name: string;
  amount: Paise;
  people: string[];
}

export interface ItemSplit {
  /** memberId -> share of the total, in paise. Adds up to `total`. */
  shares: Record<string, Paise>;
  /** What each person ordered, before tax/service (in the items' own currency). */
  ordered: Record<string, Paise>;
  itemsTotal: Paise;
  error?: string;
}

export function splitByItems(total: Paise, items: BillItem[], order: string[]): ItemSplit {
  const rank = new Map(order.map((id, i) => [id, i]));
  const byOrder = (a: string, b: string) => (rank.get(a) ?? 1e9) - (rank.get(b) ?? 1e9) || a.localeCompare(b);
  const ordered: Record<string, Paise> = {};
  let itemsTotal = 0;
  const fail = (error: string): ItemSplit => ({ shares: {}, ordered, itemsTotal, error });

  if (!Number.isSafeInteger(total) || total <= 0) return fail("Enter the bill total.");
  if (items.length === 0) return fail("Add at least one item.");
  for (const item of items) {
    if (!Number.isSafeInteger(item.amount) || item.amount <= 0) return fail(`Enter a price for “${item.name || "an item"}”.`);
    const people = [...new Set(item.people)].sort(byOrder);
    if (people.length === 0) return fail(`Pick who had “${item.name || "an item"}”.`);
    const each = Math.floor(item.amount / people.length);
    let left = item.amount - each * people.length;
    for (const p of people) {
      ordered[p] = (ordered[p] ?? 0) + each + (left > 0 ? 1 : 0);
      if (left > 0) left--;
    }
    itemsTotal += item.amount;
  }

  const people = Object.keys(ordered).sort(byOrder);
  const T = BigInt(total);
  const S = BigInt(itemsTotal);
  const rows = people.map((p) => {
    const num = T * BigInt(ordered[p]);
    return { p, share: num / S, rem: num % S };
  });
  let leftover = T - rows.reduce((a, r) => a + r.share, BigInt(0));
  const byRem = [...rows].sort((a, b) => (b.rem > a.rem ? 1 : b.rem < a.rem ? -1 : byOrder(a.p, b.p)));
  for (const r of byRem) {
    if (leftover <= BigInt(0)) break;
    r.share += BigInt(1);
    leftover -= BigInt(1);
  }
  const shares: Record<string, Paise> = {};
  for (const r of rows) if (r.share > BigInt(0)) shares[r.p] = Number(r.share);
  return { shares, ordered, itemsTotal };
}
