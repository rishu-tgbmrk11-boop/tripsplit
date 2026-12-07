import type { Paise } from "./money";
import { computeSplit } from "./split";
import type { Balance, EngineContext, EngineExpense, EngineMember, EngineTransfer, ExpenseSplit, Settlement } from "./types";

const ts = (iso: string) => new Date(iso).getTime();

export interface BalanceResult {
  balances: Map<string, Balance>;
  splits: Map<string, ExpenseSplit>;
}

/**
 * Running balances. Only expenses / transfers dated at or before `asOf` count
 * (omit `asOf` for "now, including everything").
 * Invalid expenses (e.g. nobody to split among) are skipped and reported via `splits`.
 */
export function computeBalances(
  members: EngineMember[],
  expenses: EngineExpense[],
  transfers: EngineTransfer[],
  opts: { asOf?: string; ctx?: EngineContext } = {},
): BalanceResult {
  const cutoff = opts.asOf ? ts(opts.asOf) : Infinity;
  const balances = new Map<string, Balance>();
  const get = (id: string) => {
    let b = balances.get(id);
    if (!b) {
      b = { memberId: id, paid: 0, consumed: 0, sent: 0, received: 0, net: 0 };
      balances.set(id, b);
    }
    return b;
  };
  for (const m of members) get(m.id);

  const splits = new Map<string, ExpenseSplit>();
  for (const e of expenses) {
    const split = computeSplit(e, members, opts.ctx);
    splits.set(e.id, split);
    if (ts(e.occurredAt) > cutoff || split.error) continue;
    get(e.paidBy).paid += e.amount;
    for (const [id, share] of split.shares) get(id).consumed += share;
  }
  for (const t of transfers) {
    if (ts(t.occurredAt) > cutoff) continue;
    get(t.fromId).sent += t.amount;
    get(t.toId).received += t.amount;
  }
  for (const b of balances.values()) b.net = b.paid - b.consumed + b.sent - b.received;
  return { balances, splits };
}

/** Deterministic tie-break order for people. */
function makeCompare(orderOf: Map<string, number>) {
  return (a: string, b: string) => (orderOf.get(a) ?? 0) - (orderOf.get(b) ?? 0) || (a < b ? -1 : a > b ? 1 : 0);
}

/**
 * Greedy settle-up inside one group whose balances add up to zero:
 * the biggest debtor pays the biggest creditor, repeatedly.
 * Each payment clears at least one person, so a group of k people needs at most k - 1 payments.
 */
function greedy(entries: { id: string; net: Paise }[], cmp: (a: string, b: string) => number): Settlement[] {
  const creditors = entries.filter((e) => e.net > 0).map((e) => ({ ...e }));
  const debtors = entries.filter((e) => e.net < 0).map((e) => ({ id: e.id, net: -e.net }));
  const out: Settlement[] = [];
  const pick = (list: { id: string; net: Paise }[]) =>
    list.reduce((best, x) => (x.net > best.net || (x.net === best.net && cmp(x.id, best.id) < 0) ? x : best));
  while (creditors.some((c) => c.net > 0) && debtors.some((d) => d.net > 0)) {
    const c = pick(creditors.filter((x) => x.net > 0));
    const d = pick(debtors.filter((x) => x.net > 0));
    const amt = Math.min(c.net, d.net);
    out.push({ fromId: d.id, toId: c.id, amount: amt });
    c.net -= amt;
    d.net -= amt;
  }
  return out;
}

/** Largest group count for which we search for the provably minimal plan (2^n states). */
export const OPTIMAL_LIMIT = 18;

/**
 * Minimise the number of payments needed to settle everyone.
 *
 * With n people who are owed / owe money, a settlement needs at least n - g payments, where g
 * is the largest number of groups the people can be split into such that each group's balances
 * add up to zero (each group can settle internally with size - 1 payments, and it cannot do
 * better). Finding g is a subset problem; for up to OPTIMAL_LIMIT people we solve it exactly
 * with a bitmask dynamic programme, then settle each group greedily. Above the limit we fall
 * back to plain greedy (at most n - 1 payments).
 *
 * Circular debts (A owes B, B owes C, C owes A) disappear automatically because we work on
 * net balances, not individual debts.
 */
export function minimiseSettlements(
  nets: { id: string; net: Paise }[],
  orderOf: Map<string, number> = new Map(),
): { settlements: Settlement[]; optimal: boolean } {
  const cmp = makeCompare(orderOf);
  const people = nets.filter((x) => x.net !== 0).sort((a, b) => cmp(a.id, b.id));
  const total = people.reduce((s, p) => s + p.net, 0);
  if (total !== 0) throw new Error(`Balances do not add up to zero (off by ${total}).`);
  const n = people.length;
  if (n === 0) return { settlements: [], optimal: true };
  if (n > OPTIMAL_LIMIT) return { settlements: greedy(people, cmp), optimal: false };

  const size = 1 << n;
  const sum = new Float64Array(size);
  const dp = new Int16Array(size);
  const via = new Int8Array(size); // which person was removed last on the best path
  for (let mask = 1; mask < size; mask++) {
    const low = 31 - Math.clz32(mask & -mask);
    sum[mask] = sum[mask & (mask - 1)] + people[low].net;
    let best = -1;
    let bestI = 0;
    for (let i = 0; i < n; i++) {
      if (!(mask & (1 << i))) continue;
      const v = dp[mask ^ (1 << i)];
      if (v > best) {
        best = v;
        bestI = i;
      }
    }
    dp[mask] = best + (sum[mask] === 0 ? 1 : 0);
    via[mask] = bestI;
  }

  // Walk the best path from the full set; every time the remaining set sums to zero we
  // close off a group made of the people removed since the previous zero-sum set.
  const groups: { id: string; net: Paise }[][] = [];
  let mask = size - 1;
  let current: { id: string; net: Paise }[] = [];
  while (mask) {
    const i = via[mask];
    current.push(people[i]);
    mask ^= 1 << i;
    if (sum[mask] === 0) {
      groups.push(current);
      current = [];
    }
  }
  const settlements = groups.flatMap((g) => greedy(g, cmp));
  return { settlements, optimal: true };
}

/** Balances + minimised settlement plan for a trip. */
export function settleTrip(
  members: EngineMember[],
  expenses: EngineExpense[],
  transfers: EngineTransfer[],
  ctx: EngineContext = {},
) {
  const { balances, splits } = computeBalances(members, expenses, transfers, { ctx });
  const orderOf = new Map(members.map((m) => [m.id, m.order]));
  const nets = [...balances.values()].map((b) => ({ id: b.memberId, net: b.net }));
  const { settlements, optimal } = minimiseSettlements(nets, orderOf);
  return { balances, splits, settlements, optimal };
}
