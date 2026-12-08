import type { Paise } from "./money";
import type { EngineContext, EngineExpense, EngineMember, ExclusionReason, ExpenseSplit } from "./types";

/**
 * ISO timestamp -> epoch ms, remembered: a big trip asks about the same few hundred instants
 * tens of thousands of times (every person on every expense), and parsing dominated the work.
 */
const tsCache = new Map<string, number>();
export const ts = (iso: string): number => {
  let v = tsCache.get(iso);
  if (v === undefined) {
    if (tsCache.size > 50_000) tsCache.clear();
    v = new Date(iso).getTime();
    tsCache.set(iso, v);
  }
  return v;
};

/**
 * The instant used to decide who was on the trip for an expense.
 * Costs dated before the trip starts (advance bookings) count as start-of-trip costs, so they
 * are shared by everyone who is in the group when the trip begins.
 */
export function eligibilityTime(occurredAt: string, ctx: EngineContext = {}): string {
  if (ctx.tripStart && ts(occurredAt) < ts(ctx.tripStart)) return ctx.tripStart;
  return occurredAt;
}

/**
 * Is `member` on the trip at instant `at`?
 * On the trip means joinedAt <= at < leftAt. joinedAt null = on the trip from the start;
 * leftAt null = still on the trip. leftAt is exclusive.
 */
export function isActiveAt(member: EngineMember, at: string): boolean {
  return inactiveReason(member, at) === null;
}

export function inactiveReason(member: EngineMember, at: string): ExclusionReason | null {
  const t = ts(at);
  if (member.joinedAt && ts(member.joinedAt) > t) return "not_joined_yet";
  if (member.leftAt && ts(member.leftAt) <= t) return "already_left";
  return null;
}

/** Members on the trip at `at`, in stable order. */
export function activeMembersAt(members: EngineMember[], at: string, ctx: EngineContext = {}): EngineMember[] {
  const when = eligibilityTime(at, ctx);
  return sortMembers(members).filter((m) => isActiveAt(m, when));
}

export function sortMembers<T extends { order: number; id: string }>(members: T[]): T[] {
  return [...members].sort((a, b) => a.order - b.order || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/**
 * Order used to hand out leftover paise: the payer first (so nobody owes the payer an
 * extra paisa caused by rounding), then everyone else in join order.
 */
function remainderOrder(ids: string[], payerId: string, orderOf: Map<string, number>): string[] {
  return [...ids].sort((a, b) => {
    if (a === payerId) return -1;
    if (b === payerId) return 1;
    return (orderOf.get(a) ?? 0) - (orderOf.get(b) ?? 0) || (a < b ? -1 : 1);
  });
}

/**
 * Split `amount` equally. Every share is floor(amount / n) and the leftover paise
 * (always fewer than n) go one each to the first people in `remainderOrder`.
 * The shares always add up to `amount` exactly.
 */
export function splitEqual(amount: Paise, ids: string[], payerId: string, orderOf: Map<string, number>): Map<string, Paise> {
  const shares = new Map<string, Paise>();
  if (ids.length === 0) return shares;
  const base = Math.floor(amount / ids.length);
  let left = amount - base * ids.length;
  for (const id of remainderOrder(ids, payerId, orderOf)) {
    shares.set(id, base + (left > 0 ? 1 : 0));
    if (left > 0) left--;
  }
  return shares;
}

/**
 * Split by integer weights using the largest-remainder method, done in integer maths.
 * Each person first gets floor(amount * w / W); leftover paise go to the largest
 * fractional remainders (ties: payer first, then join order).
 */
export function splitByWeights(
  amount: Paise,
  weights: Map<string, number>,
  payerId: string,
  orderOf: Map<string, number>,
): Map<string, Paise> {
  const shares = new Map<string, Paise>();
  const entries = [...weights.entries()].filter(([, w]) => w > 0);
  const total = entries.reduce((s, [, w]) => s + w, 0);
  if (total === 0) return shares;
  let assigned = 0;
  const rems: { id: string; rem: number }[] = [];
  for (const [id, w] of entries) {
    const q = Math.floor((amount * w) / total);
    const rem = (amount * w) % total;
    shares.set(id, q);
    assigned += q;
    rems.push({ id, rem });
  }
  let left = amount - assigned;
  const tieOrder = remainderOrder(rems.map((r) => r.id), payerId, orderOf);
  const tieIndex = new Map(tieOrder.map((id, i) => [id, i]));
  rems.sort((a, b) => b.rem - a.rem || tieIndex.get(a.id)! - tieIndex.get(b.id)!);
  for (const r of rems) {
    if (left <= 0) break;
    shares.set(r.id, shares.get(r.id)! + 1);
    left--;
  }
  return shares;
}

/**
 * Work out who is charged what for one expense.
 *
 * Late-joiner / early-leaver rule: a person is only charged for an expense if they were
 * on the trip at the expense's date-time (joinedAt <= occurredAt < leftAt), unless an
 * admin explicitly included them (includeOverride). This applies to "everyone" splits,
 * to hand-picked equal splits and to shares splits. Exact splits are amounts a person
 * typed in on purpose, so they are charged as entered; the API refuses exact shares for
 * people who were not on the trip unless an admin overrides it.
 */
export function computeSplit(expense: EngineExpense, members: EngineMember[], ctx: EngineContext = {}): ExpenseSplit {
  const when = eligibilityTime(expense.occurredAt, ctx);
  const byId = new Map(members.map((m) => [m.id, m]));
  const orderOf = new Map(members.map((m) => [m.id, m.order]));
  const override = new Set(expense.includeOverride ?? []);
  const excluded: ExpenseSplit["excluded"] = [];
  const overridden: string[] = [];

  const eligible = (id: string): boolean => {
    const m = byId.get(id);
    if (!m) {
      excluded.push({ memberId: id, reason: "unknown_member" });
      return false;
    }
    const reason = inactiveReason(m, when);
    if (!reason) return true;
    if (override.has(id)) {
      overridden.push(id);
      return true;
    }
    excluded.push({ memberId: id, reason });
    return false;
  };

  if (expense.splitType === "exact") {
    const shares = new Map<string, Paise>();
    let sum = 0;
    for (const [id, v] of Object.entries(expense.exactShares ?? {})) {
      if (!Number.isInteger(v) || v < 0) return { shares: new Map(), excluded, overridden, error: "Exact amounts must be positive." };
      if (v === 0) continue;
      if (!byId.has(id)) {
        excluded.push({ memberId: id, reason: "unknown_member" });
        continue;
      }
      const reason = inactiveReason(byId.get(id)!, when);
      if (reason) overridden.push(id);
      shares.set(id, v);
      sum += v;
    }
    if (shares.size === 0) return { shares, excluded, overridden, error: "No one to split among." };
    if (sum !== expense.amount) {
      return { shares, excluded, overridden, error: `The amounts add up to ${(sum / 100).toFixed(2)}, but the expense is ${(expense.amount / 100).toFixed(2)}.` };
    }
    return { shares, excluded, overridden, error: null };
  }

  if (expense.splitType === "shares") {
    const weights = new Map<string, number>();
    for (const [id, w] of Object.entries(expense.shareWeights ?? {})) {
      if (!Number.isInteger(w) || w <= 0) continue;
      if (eligible(id)) weights.set(id, w);
    }
    if (weights.size === 0) return { shares: new Map(), excluded, overridden, error: "No one to split among." };
    return { shares: splitByWeights(expense.amount, weights, expense.paidBy, orderOf), excluded, overridden, error: null };
  }

  // Equal split.
  let candidates: string[];
  if (expense.participantMode === "all") {
    // Everyone who was a member; inactive ones are filtered (and reported) below,
    // plus anyone an admin explicitly included.
    candidates = members.map((m) => m.id);
  } else {
    candidates = [...new Set(expense.participants)];
  }
  const ids = candidates.filter((id) => eligible(id));
  if (ids.length === 0) return { shares: new Map(), excluded, overridden, error: "No one to split among." };
  return { shares: splitEqual(expense.amount, ids, expense.paidBy, orderOf), excluded, overridden, error: null };
}
